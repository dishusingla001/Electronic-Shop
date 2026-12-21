import { Router } from 'express'
import { Prisma, RoleKey, UserStatus } from '@prisma/client'
import { z } from 'zod'
import { db, transaction } from '../../lib/db.js'
import {
  actor,
  audit,
  idParam,
  pageQuery,
  paged,
  pagination,
  send,
  text,
  uuid,
} from '../../lib/common.js'
import { endpoint } from '../../lib/api.js'
import { AppError } from '../../lib/errors.js'
const userSelect = {
  id: true,
  email: true,
  name: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  roles: { select: { role: { select: { key: true } } } },
} as const
const email = z
  .string()
  .trim()
  .email()
  .max(254)
  .transform((v) => v.toLowerCase())
const customerInput = z
  .object({
    name: text(100),
    email: email.optional(),
    phone: text(30).optional(),
    notes: z.string().trim().max(2000).optional(),
    marketingConsent: z.boolean().default(false),
  })
  .strict()
const addressInput = z
  .object({
    name: text(100),
    line1: text(150),
    line2: z.string().trim().max(150).optional(),
    city: text(80),
    region: text(80),
    postalCode: text(20),
    country: z.string().regex(/^[A-Z]{2}$/),
    phone: text(30),
  })
  .strict()
const userQuery = pageQuery
  .extend({ role: z.nativeEnum(RoleKey).optional(), status: z.nativeEnum(UserStatus).optional() })
  .strict()
export const accountsRouter = Router()
endpoint(
  accountsRouter,
  {
    method: 'patch',
    path: '/users/me',
    tag: 'Users',
    summary: 'Update your display name',
    auth: true,
    body: z.object({ name: text(100) }).strict(),
  },
  async (req, res) => {
    const result = await transaction(async (tx) => {
      const user = await tx.user.update({
        where: { id: actor(req).id },
        data: { name: req.body.name },
        select: userSelect,
      })
      await tx.customer.updateMany({ where: { userId: user.id }, data: { name: req.body.name } })
      await audit(tx, req, 'user.profile_updated', 'User', user.id)
      return user
    })
    send(res, result)
  },
)
endpoint(
  accountsRouter,
  {
    method: 'get',
    path: '/users',
    tag: 'Users',
    summary: 'List accounts with pagination and role/status filters',
    permission: 'users:read',
    query: userQuery,
  },
  async (req, res) => {
    const q = userQuery.parse(req.query)
    const where: Prisma.UserWhereInput = {
      ...(q.q
        ? {
            OR: [
              { name: { contains: q.q, mode: 'insensitive' } },
              { email: { contains: q.q, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(q.role ? { roles: { some: { role: { key: q.role } } } } : {}),
      ...(q.status ? { status: q.status } : {}),
    }
    const [data, total] = await db.$transaction([
      db.user.findMany({
        where,
        ...pagination(q),
        select: userSelect,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      db.user.count({ where }),
    ])
    paged(res, data, total, q)
  },
)
endpoint(
  accountsRouter,
  {
    method: 'patch',
    path: '/users/:id',
    tag: 'Users',
    summary: 'Manage account status; owners are protected',
    permission: 'users:manage',
    body: z
      .object({ name: text(100).optional(), status: z.nativeEnum(UserStatus).optional() })
      .strict()
      .refine((v) => Object.keys(v).length > 0, 'Supply at least one change.'),
  },
  async (req, res) => {
    const id = idParam(req)
    const user = await transaction(async (tx) => {
      const target = await tx.user.findUnique({
        where: { id },
        include: { roles: { include: { role: true } } },
      })
      if (!target) throw new AppError(404, 'NOT_FOUND', 'The account was not found.')
      if (target.roles.some((r) => r.role.key === 'OWNER') && !actor(req).roles.includes('OWNER'))
        throw new AppError(403, 'OWNER_PROTECTED', 'Only an owner can manage an owner account.')
      if (req.body.status === 'DISABLED') {
        if (id === actor(req).id)
          throw new AppError(409, 'SELF_DISABLE', 'You cannot disable your own account.')
        if (target.roles.some((r) => r.role.key === 'OWNER')) {
          const owners = await tx.user.count({
            where: { status: 'ACTIVE', roles: { some: { role: { key: 'OWNER' } } } },
          })
          if (owners <= 1)
            throw new AppError(409, 'LAST_OWNER', 'The last active owner cannot be disabled.')
        }
        await tx.session.updateMany({
          where: { userId: id, revokedAt: null },
          data: { revokedAt: new Date() },
        })
      }
      const user = await tx.user.update({ where: { id }, data: req.body, select: userSelect })
      if (req.body.name)
        await tx.customer.updateMany({ where: { userId: id }, data: { name: req.body.name } })
      await audit(tx, req, 'user.account_updated', 'User', id, { status: user.status })
      return user
    })
    send(res, user)
  },
)
endpoint(
  accountsRouter,
  {
    method: 'put',
    path: '/users/:id/roles',
    tag: 'Users',
    summary: 'Replace role grants; owner-only and last-owner protection',
    permission: 'users:roles',
    body: z
      .object({
        roles: z
          .array(z.nativeEnum(RoleKey))
          .min(1)
          .max(7)
          .refine((v) => new Set(v).size === v.length, 'Roles must be unique.'),
      })
      .strict(),
  },
  async (req, res) => {
    const id = idParam(req)
    const result = await transaction(async (tx) => {
      const target = await tx.user.findUnique({
        where: { id },
        include: { roles: { include: { role: true } } },
      })
      if (!target) throw new AppError(404, 'NOT_FOUND', 'The account was not found.')
      const roles = req.body.roles as RoleKey[]
      if (
        target.status === 'ACTIVE' &&
        target.roles.some((r) => r.role.key === 'OWNER') &&
        !roles.includes('OWNER')
      ) {
        const count = await tx.user.count({
          where: { status: 'ACTIVE', roles: { some: { role: { key: 'OWNER' } } } },
        })
        if (count <= 1)
          throw new AppError(409, 'LAST_OWNER', 'The last active owner role cannot be removed.')
      }
      const records = await tx.role.findMany({ where: { key: { in: roles } } })
      await tx.userRole.deleteMany({ where: { userId: id } })
      await tx.userRole.createMany({ data: records.map((r) => ({ userId: id, roleId: r.id })) })
      await audit(tx, req, 'user.roles_replaced', 'User', id, { roles })
      return tx.user.findUnique({ where: { id }, select: userSelect })
    })
    send(res, result)
  },
)
endpoint(
  accountsRouter,
  {
    method: 'get',
    path: '/customers/me',
    tag: 'Customers',
    summary: 'Get your profile without internal staff notes',
    auth: true,
  },
  async (req, res) =>
    send(
      res,
      await db.customer.findUnique({
        where: { userId: actor(req).id },
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          marketingConsent: true,
          createdAt: true,
        },
      }),
    ),
)
endpoint(
  accountsRouter,
  {
    method: 'patch',
    path: '/customers/me',
    tag: 'Customers',
    summary: 'Update your phone and marketing preference',
    auth: true,
    body: z
      .object({ phone: text(30).nullable().optional(), marketingConsent: z.boolean().optional() })
      .strict()
      .refine((v) => Object.keys(v).length > 0),
  },
  async (req, res) => {
    send(
      res,
      await transaction(async (tx) => {
        const customer = await tx.customer.update({
          where: { userId: actor(req).id },
          data: req.body,
          select: { id: true, name: true, email: true, phone: true, marketingConsent: true },
        })
        await audit(tx, req, 'customer.preferences_updated', 'Customer', customer.id)
        return customer
      }),
    )
  },
)
endpoint(
  accountsRouter,
  {
    method: 'get',
    path: '/customers',
    tag: 'Customers',
    summary: 'List customers for staff',
    permission: 'customers:read',
    query: pageQuery,
  },
  async (req, res) => {
    const q = pageQuery.parse(req.query)
    const where: Prisma.CustomerWhereInput = q.q
      ? {
          OR: [
            { name: { contains: q.q, mode: 'insensitive' } },
            { email: { contains: q.q, mode: 'insensitive' } },
          ],
        }
      : {}
    const [data, total] = await db.$transaction([
      db.customer.findMany({
        where,
        ...pagination(q),
        include: { _count: { select: { orders: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      db.customer.count({ where }),
    ])
    paged(res, data, total, q)
  },
)
endpoint(
  accountsRouter,
  {
    method: 'post',
    path: '/customers',
    tag: 'Customers',
    summary: 'Create a staff-managed customer without granting account access',
    permission: 'customers:manage',
    body: customerInput,
    status: 201,
  },
  async (req, res) => {
    send(
      res,
      await transaction(async (tx) => {
        const customer = await tx.customer.create({ data: req.body })
        await audit(tx, req, 'customer.created', 'Customer', customer.id)
        return customer
      }),
      201,
    )
  },
)
endpoint(
  accountsRouter,
  {
    method: 'get',
    path: '/customers/:id',
    tag: 'Customers',
    summary: 'Read a customer record for staff',
    permission: 'customers:read',
  },
  async (req, res) => {
    const customer = await db.customer.findUnique({
      where: { id: idParam(req) },
      include: { addresses: true, _count: { select: { orders: true } } },
    })
    if (!customer) throw new AppError(404, 'NOT_FOUND', 'The customer was not found.')
    send(res, customer)
  },
)
endpoint(
  accountsRouter,
  {
    method: 'patch',
    path: '/customers/:id',
    tag: 'Customers',
    summary: 'Update a staff-managed customer record',
    permission: 'customers:manage',
    body: customerInput.partial().refine((v) => Object.keys(v).length > 0),
  },
  async (req, res) => {
    const id = idParam(req)
    send(
      res,
      await transaction(async (tx) => {
        const existing = await tx.customer.findUniqueOrThrow({ where: { id } })
        if (existing.userId && req.body.email && req.body.email !== existing.email)
          throw new AppError(
            409,
            'ACCOUNT_EMAIL_PROTECTED',
            'A linked account email cannot be changed through customer management.',
          )
        const customer = await tx.customer.update({ where: { id }, data: req.body })
        if (existing.userId && req.body.name)
          await tx.user.update({ where: { id: existing.userId }, data: { name: req.body.name } })
        await audit(tx, req, 'customer.updated', 'Customer', id)
        return customer
      }),
    )
  },
)
endpoint(
  accountsRouter,
  {
    method: 'get',
    path: '/addresses',
    tag: 'Customers',
    summary: 'List only your own addresses',
    auth: true,
  },
  async (req, res) =>
    send(
      res,
      await db.address.findMany({
        where: { customer: { userId: actor(req).id } },
        orderBy: { id: 'asc' },
      }),
    ),
)
endpoint(
  accountsRouter,
  {
    method: 'post',
    path: '/addresses',
    tag: 'Customers',
    summary: 'Save an address for your own profile',
    auth: true,
    body: addressInput,
    status: 201,
  },
  async (req, res) => {
    send(
      res,
      await transaction(async (tx) => {
        const customer = await tx.customer.findUniqueOrThrow({ where: { userId: actor(req).id } })
        if ((await tx.address.count({ where: { customerId: customer.id } })) >= 20)
          throw new AppError(409, 'ADDRESS_LIMIT', 'You can save up to 20 addresses.')
        const address = await tx.address.create({ data: { ...req.body, customerId: customer.id } })
        await audit(tx, req, 'address.created', 'Address', address.id)
        return address
      }),
      201,
    )
  },
)
endpoint(
  accountsRouter,
  {
    method: 'patch',
    path: '/addresses/:id',
    tag: 'Customers',
    summary: 'Update an address you own',
    auth: true,
    body: addressInput.partial().refine((v) => Object.keys(v).length > 0),
  },
  async (req, res) => {
    const id = idParam(req)
    send(
      res,
      await transaction(async (tx) => {
        const address = await tx.address.findFirst({
          where: { id, customer: { userId: actor(req).id } },
        })
        if (!address) throw new AppError(404, 'NOT_FOUND', 'The address was not found.')
        const updated = await tx.address.update({ where: { id }, data: req.body })
        await audit(tx, req, 'address.updated', 'Address', id)
        return updated
      }),
    )
  },
)
endpoint(
  accountsRouter,
  {
    method: 'delete',
    path: '/addresses/:id',
    tag: 'Customers',
    summary: 'Remove your address; order snapshots are retained',
    auth: true,
    status: 204,
  },
  async (req, res) => {
    const id = idParam(req)
    await transaction(async (tx) => {
      const address = await tx.address.findFirst({
        where: { id, customer: { userId: actor(req).id } },
      })
      if (!address) throw new AppError(404, 'NOT_FOUND', 'The address was not found.')
      await tx.address.delete({ where: { id } })
      await audit(tx, req, 'address.deleted', 'Address', id)
    })
    res.status(204).end()
  },
)
const auditQuery = pageQuery
  .extend({ actorId: uuid.optional(), entityType: text(60).optional() })
  .strict()
endpoint(
  accountsRouter,
  {
    method: 'get',
    path: '/audit-logs',
    tag: 'Audit',
    summary: 'Read append-only audit records',
    permission: 'audit:read',
    query: auditQuery,
  },
  async (req, res) => {
    const q = auditQuery.parse(req.query)
    const where: Prisma.AuditLogWhereInput = {
      ...(q.actorId ? { actorId: q.actorId } : {}),
      ...(q.entityType ? { entityType: q.entityType } : {}),
    }
    const [data, total] = await db.$transaction([
      db.auditLog.findMany({
        where,
        ...pagination(q),
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      db.auditLog.count({ where }),
    ])
    paged(res, data, total, q)
  },
)
