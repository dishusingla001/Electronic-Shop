import { Router } from 'express'
import { PostgresRateLimitStore } from './rate-store.js'
import { rateLimit } from 'express-rate-limit'
import { z } from 'zod'
import { db, transaction } from '../../lib/db.js'
import { AppError } from '../../lib/errors.js'
import { actor, audit, send, text } from '../../lib/common.js'
import { endpoint } from '../../lib/api.js'
import { config } from '../../config.js'
import {
  accessToken,
  cookieName,
  cookieOptions,
  cookieOrigin,
  hashRefresh,
  newRefresh,
  passwordHash,
  passwordMatches,
} from './security.js'
const password = z
  .string()
  .min(12)
  .max(128)
  .refine(
    (v) => /[a-z]/.test(v) && /[A-Z]/.test(v) && /\d/.test(v),
    'Use upper and lower case letters and a number.',
  )
const credentials = z
  .object({
    email: z
      .string()
      .trim()
      .email()
      .max(254)
      .transform((v) => v.toLowerCase()),
    password: z.string().min(1).max(128),
  })
  .strict()
const userSelect = {
  id: true,
  email: true,
  name: true,
  status: true,
  createdAt: true,
  roles: { select: { role: { select: { key: true } } } },
} as const
export const authRouter = Router()
const limiter = rateLimit({
  store: new PostgresRateLimitStore('auth'),
  windowMs: 15 * 60000,
  limit: config.AUTH_RATE_LIMIT,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (req, res) =>
    res.status(429).json({
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many authentication attempts. Try again later.',
        requestId: req.requestId,
      },
    }),
})
authRouter.use(['/auth/register', '/auth/login', '/auth/refresh', '/auth/change-password'], limiter)
endpoint(
  authRouter,
  {
    method: 'post',
    path: '/auth/register',
    tag: 'Authentication',
    summary: 'Register a customer; roles cannot be supplied',
    body: credentials.extend({ password, name: text(100) }).strict(),
    status: 201,
  },
  async (req, res) => {
    const input = req.body as z.infer<typeof credentials> & { name: string }
    const hash = await passwordHash(input.password)
    const refresh = newRefresh()
    const expiresAt = new Date(Date.now() + config.REFRESH_TOKEN_TTL_DAYS * 86400000)
    const { user, session } = await transaction(async (tx) => {
      const customerRole = await tx.role.findUniqueOrThrow({ where: { key: 'CUSTOMER' } })
      const user = await tx.user.create({
        data: {
          email: input.email,
          name: input.name,
          passwordHash: hash,
          roles: { create: { roleId: customerRole.id } },
          customer: { create: { name: input.name, email: input.email } },
        },
        select: userSelect,
      })
      const session = await tx.session.create({
        data: {
          userId: user.id,
          expiresAt,
          tokens: { create: { tokenHash: refresh.hash, expiresAt } },
        },
      })
      await tx.auditLog.create({
        data: {
          actorId: user.id,
          action: 'auth.register',
          entityType: 'User',
          entityId: user.id,
          requestId: req.requestId,
        },
      })
      return { user, session }
    })
    res.cookie(cookieName, refresh.raw, cookieOptions)
    res.set('Cache-Control', 'no-store')
    send(
      res,
      {
        user,
        accessToken: await accessToken(user.id, session.id),
        expiresIn: config.ACCESS_TOKEN_TTL_SECONDS,
      },
      201,
    )
  },
)
endpoint(
  authRouter,
  {
    method: 'post',
    path: '/auth/login',
    tag: 'Authentication',
    summary: 'Authenticate and start a refresh-token session',
    body: credentials,
  },
  async (req, res) => {
    const input = req.body as z.infer<typeof credentials>
    const user = await db.user.findUnique({ where: { email: input.email } })
    const valid = user
      ? await passwordMatches(user.passwordHash, input.password)
      : await passwordMatches(await dummyHash, input.password)
    if (!user || !valid || user.status !== 'ACTIVE')
      throw new AppError(401, 'INVALID_CREDENTIALS', 'The email or password is incorrect.')
    const refresh = newRefresh()
    const expiresAt = new Date(Date.now() + config.REFRESH_TOKEN_TTL_DAYS * 86400000)
    const session = await transaction(async (tx) => {
      const session = await tx.session.create({
        data: {
          userId: user.id,
          expiresAt,
          tokens: { create: { tokenHash: refresh.hash, expiresAt } },
        },
      })
      await tx.auditLog.create({
        data: {
          actorId: user.id,
          action: 'auth.login',
          entityType: 'Session',
          entityId: session.id,
          requestId: req.requestId,
        },
      })
      return session
    })
    res.cookie(cookieName, refresh.raw, cookieOptions)
    res.set('Cache-Control', 'no-store')
    send(res, {
      user: await db.user.findUnique({ where: { id: user.id }, select: userSelect }),
      accessToken: await accessToken(user.id, session.id),
      expiresIn: config.ACCESS_TOKEN_TTL_SECONDS,
    })
  },
)
// The random, process-local dummy hash avoids a fast failure for unknown email addresses.
const dummyHash = passwordHash(newRefresh().raw)
authRouter.post('/auth/refresh', cookieOrigin)
endpoint(
  authRouter,
  {
    method: 'post',
    path: '/auth/refresh',
    tag: 'Authentication',
    summary: 'Rotate the HttpOnly refresh cookie; allowlisted Origin required',
  },
  async (req, res) => {
    const raw = req.cookies[cookieName] as unknown
    if (typeof raw !== 'string' || raw.length < 40 || raw.length > 200)
      throw new AppError(
        401,
        'INVALID_REFRESH_TOKEN',
        'The refresh session is no longer valid. Sign in again.',
      )
    const replacement = newRefresh()
    const result = await transaction(async (tx) => {
      const token = await tx.refreshToken.findUnique({
        where: { tokenHash: hashRefresh(raw) },
        include: { session: { include: { user: true } } },
      })
      if (!token) return { kind: 'invalid' as const }
      if (token.usedAt) {
        await tx.session.update({ where: { id: token.sessionId }, data: { revokedAt: new Date() } })
        await tx.auditLog.create({
          data: {
            actorId: token.session.userId,
            action: 'auth.refresh_replay',
            entityType: 'Session',
            entityId: token.sessionId,
            requestId: req.requestId,
          },
        })
        return { kind: 'replay' as const }
      }
      if (
        token.expiresAt <= new Date() ||
        token.session.revokedAt ||
        token.session.expiresAt <= new Date() ||
        token.session.user.status !== 'ACTIVE'
      )
        return { kind: 'invalid' as const }
      await tx.refreshToken.update({ where: { id: token.id }, data: { usedAt: new Date() } })
      await tx.refreshToken.create({
        data: {
          sessionId: token.sessionId,
          tokenHash: replacement.hash,
          expiresAt: token.session.expiresAt,
        },
      })
      return {
        kind: 'ok' as const,
        userId: token.session.userId,
        sessionId: token.sessionId,
        expiresAt: token.session.expiresAt,
      }
    })
    res.set('Cache-Control', 'no-store')
    if (result.kind !== 'ok') {
      res.clearCookie(cookieName, cookieOptions)
      throw new AppError(
        401,
        result.kind === 'replay' ? 'REFRESH_REPLAY' : 'INVALID_REFRESH_TOKEN',
        'The refresh session is no longer valid. Sign in again.',
      )
    }
    res.cookie(cookieName, replacement.raw, {
      ...cookieOptions,
      maxAge: result.expiresAt.getTime() - Date.now(),
    })
    send(res, {
      accessToken: await accessToken(result.userId, result.sessionId),
      expiresIn: config.ACCESS_TOKEN_TTL_SECONDS,
    })
  },
)
authRouter.post('/auth/logout', cookieOrigin)
endpoint(
  authRouter,
  {
    method: 'post',
    path: '/auth/logout',
    tag: 'Authentication',
    summary: 'Revoke the cookie session; allowlisted Origin required',
    status: 204,
  },
  async (req, res) => {
    const raw = req.cookies[cookieName]
    if (typeof raw === 'string' && raw.length <= 200) {
      await transaction(async (tx) => {
        const token = await tx.refreshToken.findUnique({ where: { tokenHash: hashRefresh(raw) } })
        if (token) {
          await tx.session.update({
            where: { id: token.sessionId },
            data: { revokedAt: new Date() },
          })
          await audit(tx, req, 'auth.logout', 'Session', token.sessionId)
        }
      })
    }
    res.clearCookie(cookieName, cookieOptions)
    res.status(204).end()
  },
)
endpoint(
  authRouter,
  {
    method: 'get',
    path: '/auth/me',
    tag: 'Authentication',
    summary: 'Get the authenticated account and current permissions',
    auth: true,
  },
  async (req, res) =>
    send(res, {
      ...(await db.user.findUnique({ where: { id: actor(req).id }, select: userSelect })),
      permissions: [...actor(req).permissions],
    }),
)
endpoint(
  authRouter,
  {
    method: 'post',
    path: '/auth/change-password',
    tag: 'Authentication',
    summary: 'Change password and revoke all sessions',
    auth: true,
    body: z.object({ currentPassword: z.string().min(1).max(128), newPassword: password }).strict(),
    status: 204,
  },
  async (req, res) => {
    const user = await db.user.findUniqueOrThrow({ where: { id: actor(req).id } })
    if (!(await passwordMatches(user.passwordHash, req.body.currentPassword)))
      throw new AppError(401, 'INVALID_CREDENTIALS', 'The current password is incorrect.')
    const hash = await passwordHash(req.body.newPassword)
    await transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { passwordHash: hash } })
      await tx.session.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date() },
      })
      await audit(tx, req, 'auth.password_changed', 'User', user.id)
    })
    res.clearCookie(cookieName, cookieOptions)
    res.status(204).end()
  },
)
