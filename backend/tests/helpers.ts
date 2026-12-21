import request from 'supertest'
import { beforeAll, afterAll } from 'vitest'
import { createApp } from '../src/app.js'
import { db } from '../src/lib/db.js'
import { seedRoles } from '../src/modules/auth/roles.js'
import { Prisma, type RoleKey } from '@prisma/client'
export { db }
export async function paidOrderFixture(quantity = 1, stock = 20) {
  const f = await checkoutFixture(quantity, stock)
  const sales = await register('SALES')
  const intent = await request(app)
    .post('/api/v1/payments/intents')
    .auth(f.customer.token, { type: 'bearer' })
    .set('Idempotency-Key', crypto.randomUUID())
    .send({ orderId: f.order.id, provider: 'MANUAL' })
  if (intent.status !== 201) throw Error(JSON.stringify(intent.body))
  const payment = intent.body.data.payment
  const confirmed = await request(app)
    .post(`/api/v1/payments/${payment.id}/confirm`)
    .auth(sales.token, { type: 'bearer' })
    .send({ reference: `test-${payment.id}` })
  if (confirmed.status !== 200) throw Error(JSON.stringify(confirmed.body))
  return { ...f, sales, payment }
}
export async function addressFixture(userId: string) {
  const customer = await db.customer.findUniqueOrThrow({ where: { userId } })
  return db.address.create({
    data: {
      customerId: customer.id,
      name: 'Test Customer',
      line1: '123 Test Lane',
      city: 'Bengaluru',
      region: 'KA',
      postalCode: '560001',
      country: 'IN',
      phone: '9876543210',
    },
  })
}
export async function checkoutFixture(quantity = 1, stock = 20) {
  const f = await catalogFixture(stock)
  const customer = await register()
  const address = await addressFixture(customer.user.id)
  await request(app)
    .put(`/api/v1/cart/items/${f.variant.id}`)
    .auth(customer.token, { type: 'bearer' })
    .send({ quantity })
  const response = await request(app)
    .post('/api/v1/orders')
    .auth(customer.token, { type: 'bearer' })
    .set('Idempotency-Key', crypto.randomUUID())
    .send({ addressId: address.id })
  if (response.status !== 201) throw Error(JSON.stringify(response.body))
  return { ...f, customer, address, order: response.body.data.order }
}
export async function catalogFixture(stock = 20) {
  const tag = crypto.randomUUID()
  return db.$transaction(async (tx) => {
    const category = await tx.category.create({
      data: { name: `Category ${tag}`, slug: `category-${tag}` },
    })
    const brand = await tx.brand.create({ data: { name: `Brand ${tag}`, slug: `brand-${tag}` } })
    const product = await tx.product.create({
      data: {
        name: `Product ${tag}`,
        slug: `product-${tag}`,
        description: 'Integration test product',
        categoryId: category.id,
        brandId: brand.id,
      },
    })
    const variant = await tx.variant.create({
      data: {
        productId: product.id,
        sku: `SKU-${tag}`,
        name: 'Standard',
        priceMinor: 10000n,
        costMinor: 6000n,
        currency: 'INR',
        taxRateBps: 1800,
      },
    })
    const location =
      (await tx.location.findFirst({ where: { isDefault: true } })) ||
      (await tx.location.create({ data: { name: 'Main warehouse', isDefault: true } }))
    const balance = await tx.inventoryBalance.create({
      data: { variantId: variant.id, locationId: location.id, onHand: stock },
    })
    if (stock)
      await tx.stockMovement.create({
        data: {
          variantId: variant.id,
          locationId: location.id,
          kind: 'RECEIPT',
          deltaOnHand: stock,
          deltaReserved: 0,
          reason: 'Test opening stock',
          referenceType: 'TEST',
          referenceId: tag,
        },
      })
    return { category, brand, product, variant, location, balance }
  })
}
export const app = createApp()
beforeAll(async () => {
  if (
    process.env.TEST_DATABASE_MANAGED !== 'true' ||
    !new URL(process.env.DATABASE_URL!).pathname.endsWith('/brandmart_integration_test')
  )
    throw Error('Integration tests require an isolated, managed test database')
  await resetTestDatabase()
  await seedRoles()
})
afterAll(async () => {
  await db.$disconnect()
})
export const testPassword = () => `Test-${crypto.randomUUID()}-Aa9`
export async function register(role?: RoleKey) {
  const password = testPassword()
  const response = await request(app)
    .post('/api/v1/auth/register')
    .send({ name: 'Test Customer', email: `${crypto.randomUUID()}@example.com`, password })
  if (response.status !== 201) throw Error(JSON.stringify(response.body))
  const user = response.body.data.user
  const token = response.body.data.accessToken as string
  if (role) {
    const record = await db.role.findUniqueOrThrow({ where: { key: role } })
    await db.userRole.create({ data: { userId: user.id, roleId: record.id } })
  }
  const cookies = response.headers['set-cookie'] as unknown as string[]
  return { user, token, password, cookie: cookies[0].split(';')[0] }
}

async function resetTestDatabase() {
  const tables = Prisma.dmmf.datamodel.models.map(
    (model) => '"' + (model.dbName || model.name).replaceAll('"', '""') + '"',
  )
  await db.$executeRawUnsafe('TRUNCATE TABLE ' + tables.join(',') + ' RESTART IDENTITY CASCADE')
}
