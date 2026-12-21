import { RoleKey } from '@prisma/client'
import { db } from '../../lib/db.js'
export const permissionCodes = [
  'users:read',
  'users:manage',
  'users:roles',
  'customers:read',
  'customers:manage',
  'catalog:manage',
  'inventory:read',
  'inventory:manage',
  'suppliers:manage',
  'purchases:manage',
  'orders:read',
  'orders:manage',
  'payments:manage',
  'invoices:read',
  'reviews:moderate',
  'analytics:read',
  'recommendations:read',
  'market:read',
  'market:manage',
  'alerts:manage',
  'audit:read',
  'jobs:manage',
] as const
const grants: Record<RoleKey, readonly string[]> = {
  OWNER: permissionCodes,
  ADMIN: permissionCodes.filter((p) => p !== 'users:roles'),
  INVENTORY: [
    'inventory:read',
    'inventory:manage',
    'suppliers:manage',
    'purchases:manage',
    'alerts:manage',
  ],
  SALES: [
    'customers:read',
    'customers:manage',
    'orders:read',
    'orders:manage',
    'payments:manage',
    'invoices:read',
  ],
  SUPPORT: ['customers:read', 'orders:read', 'invoices:read', 'reviews:moderate'],
  ANALYST: [
    'analytics:read',
    'recommendations:read',
    'market:read',
    'market:manage',
    'alerts:manage',
  ],
  CUSTOMER: [],
}
export async function seedRoles() {
  for (const code of permissionCodes)
    await db.permission.upsert({ where: { code }, create: { code }, update: {} })
  for (const key of Object.values(RoleKey)) {
    const role = await db.role.upsert({ where: { key }, create: { key }, update: {} })
    await db.rolePermission.deleteMany({ where: { roleId: role.id } })
    const permissions = await db.permission.findMany({ where: { code: { in: [...grants[key]] } } })
    await db.rolePermission.createMany({
      data: permissions.map((p) => ({ roleId: role.id, permissionId: p.id })),
      skipDuplicates: true,
    })
  }
}
