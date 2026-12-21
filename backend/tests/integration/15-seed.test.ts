import { describe, it, expect } from 'vitest'
import { db, register, testPassword } from '../helpers.js'
import { seedDatabase } from '../../prisma/seed.js'
import { changeStock } from '../../src/modules/inventory/service.js'
const base = () => ({
  ...process.env,
  NODE_ENV: 'test',
  SEED_DEMO_DATA: 'false',
  SEED_ADMIN_EMAIL: undefined,
  SEED_ADMIN_PASSWORD: undefined,
})
describe('safe repeatable database bootstrap', () => {
  it('creates no default login and refuses demo data in production', async () => {
    const result = await seedDatabase(base())
    expect(result.ownerCreated).toBe(false)
    expect(await db.user.count()).toBe(0)
    expect(await db.variant.count()).toBe(0)
    expect(await db.location.count({ where: { isDefault: true } })).toBe(1)
    await expect(
      seedDatabase({ ...base(), NODE_ENV: 'production', SEED_DEMO_DATA: 'true' }),
    ).rejects.toMatchObject({ code: 'DEMO_SEED_FORBIDDEN' })
  })
  it('seeds opt-in examples once without resetting inventory changes', async () => {
    expect((await seedDatabase({ ...base(), SEED_DEMO_DATA: 'true' })).demoVariantsCreated).toBe(3)
    const variant = await db.variant.findUniqueOrThrow({ where: { sku: 'DEMO-AUDIO-001' } })
    const balance = await db.inventoryBalance.findFirstOrThrow({ where: { variantId: variant.id } })
    await db.$transaction((tx) =>
      changeStock(tx, {
        variantId: variant.id,
        locationId: balance.locationId,
        kind: 'ADJUSTMENT',
        deltaOnHand: -2,
        deltaReserved: 0,
        reason: 'Test a stock change after seeding',
        referenceType: 'TEST',
        referenceId: crypto.randomUUID(),
      }),
    )
    expect((await seedDatabase({ ...base(), SEED_DEMO_DATA: 'true' })).demoVariantsCreated).toBe(0)
    expect(
      (await db.inventoryBalance.findUniqueOrThrow({ where: { id: balance.id } })).onHand,
    ).toBe(18)
    expect(await db.stockMovement.count({ where: { referenceType: 'SEED' } })).toBe(3)
  })
  it('requires explicit owner credentials and never promotes an existing customer', async () => {
    const email = `owner-${crypto.randomUUID()}@example.com`
    const password = testPassword()
    expect(
      (await seedDatabase({ ...base(), SEED_ADMIN_EMAIL: email, SEED_ADMIN_PASSWORD: password }))
        .ownerCreated,
    ).toBe(true)
    const owner = await db.user.findUniqueOrThrow({ where: { email } })
    expect(
      (
        await seedDatabase({
          ...base(),
          SEED_ADMIN_EMAIL: email,
          SEED_ADMIN_PASSWORD: testPassword(),
        })
      ).ownerCreated,
    ).toBe(false)
    expect((await db.user.findUniqueOrThrow({ where: { email } })).passwordHash).toBe(
      owner.passwordHash,
    )
    const customer = await register()
    await expect(
      seedDatabase({
        ...base(),
        SEED_ADMIN_EMAIL: customer.user.email,
        SEED_ADMIN_PASSWORD: customer.password,
      }),
    ).rejects.toMatchObject({ code: 'EXISTING_ACCOUNT_NOT_OWNER' })
  })
})
