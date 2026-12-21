import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { z } from 'zod'
import { db, transaction } from '../src/lib/db.js'
import { AppError } from '../src/lib/errors.js'
import { seedRoles } from '../src/modules/auth/roles.js'
import { passwordHash } from '../src/modules/auth/security.js'
import { changeStock } from '../src/modules/inventory/service.js'
export async function seedDatabase(env: NodeJS.ProcessEnv = process.env) {
  const demo = env.SEED_DEMO_DATA === 'true'
  if (demo && env.NODE_ENV === 'production')
    throw new AppError(
      409,
      'DEMO_SEED_FORBIDDEN',
      'Demo catalog seeding is not allowed in production.',
    )
  if (!!env.SEED_ADMIN_EMAIL !== !!env.SEED_ADMIN_PASSWORD)
    throw new AppError(
      422,
      'INCOMPLETE_OWNER_CONFIGURATION',
      'Supply both bootstrap owner email and password, or neither.',
    )
  const email = env.SEED_ADMIN_EMAIL
    ? z.string().email().max(254).parse(env.SEED_ADMIN_EMAIL.trim().toLowerCase())
    : undefined
  const password = env.SEED_ADMIN_PASSWORD
    ? z
        .string()
        .min(12)
        .max(128)
        .refine((v) => /[A-Z]/.test(v) && /[a-z]/.test(v) && /\d/.test(v))
        .parse(env.SEED_ADMIN_PASSWORD)
    : undefined
  await seedRoles()
  const hash = password ? await passwordHash(password) : undefined
  return transaction(async (tx) => {
    let ownerCreated = false,
      demoVariantsCreated = 0
    let location = await tx.location.findFirst({ where: { isDefault: true } })
    if (!location)
      location = await tx.location.upsert({
        where: { name: 'Main warehouse' },
        create: { name: 'Main warehouse', isDefault: true },
        update: {},
      })
    if (email && hash) {
      const existing = await tx.user.findUnique({
        where: { email },
        include: { roles: { include: { role: true } } },
      })
      if (existing && !existing.roles.some((r) => r.role.key === 'OWNER'))
        throw new AppError(
          409,
          'EXISTING_ACCOUNT_NOT_OWNER',
          'Refusing to promote an existing non-owner account through seeding.',
        )
      if (!existing) {
        const ownerRole = await tx.role.findUniqueOrThrow({ where: { key: 'OWNER' } })
        const owner = await tx.user.create({
          data: {
            name: 'BrandMart Owner',
            email,
            passwordHash: hash,
            roles: { create: { roleId: ownerRole.id } },
            customer: { create: { name: 'BrandMart Owner', email } },
          },
        })
        await tx.auditLog.create({
          data: {
            actorId: owner.id,
            action: 'seed.owner_created',
            entityType: 'User',
            entityId: owner.id,
            requestId: `seed:${randomUUID()}`,
          },
        })
        ownerCreated = true
      }
    }
    if (demo) {
      const brand = await tx.brand.upsert({
        where: { slug: 'brandmart-demo' },
        create: { name: 'BrandMart Demo', slug: 'brandmart-demo' },
        update: {},
      })
      const examples = [
        {
          category: 'audio',
          categoryName: 'Audio',
          slug: 'demo-headphones',
          name: 'Demo Wireless Headphones',
          sku: 'DEMO-AUDIO-001',
          priceMinor: 249900n,
          costMinor: 150000n,
          stock: 20,
          image: '/images/headphones.jpg',
        },
        {
          category: 'laptops',
          categoryName: 'Laptops',
          slug: 'demo-laptop',
          name: 'Demo Everyday Laptop',
          sku: 'DEMO-LAPTOP-001',
          priceMinor: 5999000n,
          costMinor: 4500000n,
          stock: 12,
          image: '/images/laptop.jpg',
        },
        {
          category: 'wearables',
          categoryName: 'Wearables',
          slug: 'demo-watch',
          name: 'Demo Fitness Watch',
          sku: 'DEMO-WATCH-001',
          priceMinor: 999900n,
          costMinor: 650000n,
          stock: 25,
          image: '/images/watch.jpg',
        },
      ]
      for (const example of examples) {
        const category = await tx.category.upsert({
          where: { slug: example.category },
          create: { slug: example.category, name: example.categoryName },
          update: {},
        })
        const product = await tx.product.upsert({
          where: { slug: example.slug },
          create: {
            slug: example.slug,
            name: example.name,
            description: 'Development sample only. This is not a live product offer.',
            categoryId: category.id,
            brandId: brand.id,
            media: {
              create: {
                url: example.image,
                alt: `${example.name} — illustrative photography`,
                position: 0,
              },
            },
          },
          update: {},
        })
        const variant = await tx.variant.upsert({
          where: { sku: example.sku },
          create: {
            productId: product.id,
            sku: example.sku,
            name: 'Demo standard',
            priceMinor: example.priceMinor,
            costMinor: example.costMinor,
            currency: env.STORE_CURRENCY || 'INR',
            taxRateBps: 0,
            attributes: { create: [{ key: 'Data source', value: 'Development sample' }] },
          },
          update: {},
        })
        const existing = await tx.inventoryBalance.findUnique({
          where: { variantId_locationId: { variantId: variant.id, locationId: location.id } },
        })
        if (!existing) {
          await changeStock(tx, {
            variantId: variant.id,
            locationId: location.id,
            kind: 'RECEIPT',
            deltaOnHand: example.stock,
            deltaReserved: 0,
            reason: 'Opt-in development sample opening stock',
            referenceType: 'SEED',
            referenceId: example.sku,
          })
          demoVariantsCreated++
        }
      }
      if (!(await tx.supplier.findFirst({ where: { email: 'demo-supplier@example.com' } })))
        await tx.supplier.create({
          data: {
            name: 'Fictional Demo Supplier',
            email: 'demo-supplier@example.com',
            leadDays: 3,
          },
        })
      if (demoVariantsCreated)
        await tx.auditLog.create({
          data: {
            action: 'seed.demo_catalog_created',
            entityType: 'Seed',
            entityId: 'demo-catalog-v1',
            requestId: `seed:${randomUUID()}`,
            metadata: { variantCount: demoVariantsCreated },
          },
        })
    }
    return { ownerCreated, demoVariantsCreated, defaultLocationId: location.id }
  })
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = await seedDatabase()
    console.log('BrandMart seed completed:', JSON.stringify(result))
  } catch (error) {
    console.error(
      'BrandMart seed failed:',
      error instanceof AppError
        ? error.code
        : error instanceof Error
          ? error.constructor.name
          : 'Unknown error',
    )
    process.exitCode = 1
  } finally {
    await db.$disconnect()
  }
}
