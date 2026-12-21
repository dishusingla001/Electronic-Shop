import { expect, type APIRequestContext, type Page } from '@playwright/test'
import { randomBytes, randomUUID } from 'node:crypto'
if (
  process.env.E2E_MANAGED_DATABASE !== 'true' ||
  !process.env.E2E_API_URL ||
  !process.env.SEED_ADMIN_PASSWORD
)
  throw Error(
    'Run npm test to provision an isolated full-stack environment. These tests never use your application database.',
  )
export const apiUrl = process.env.E2E_API_URL
export const ownerEmail = process.env.SEED_ADMIN_EMAIL!
export const ownerPassword = process.env.SEED_ADMIN_PASSWORD!
export const newPassword = () => `Aa1-${randomBytes(20).toString('base64url')}`
export async function login(page: Page, email = ownerEmail, password = ownerPassword) {
  await page.goto('/login')
  await page.getByLabel('Email address', { exact: true }).fill(email)
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible()
}
export async function ownerToken(request: APIRequestContext) {
  const result = await request.post(`${apiUrl}/auth/login`, {
    data: { email: ownerEmail, password: ownerPassword },
  })
  expect(result.ok()).toBe(true)
  return (await result.json()).data.accessToken as string
}
export async function fixture(request: APIRequestContext, label = 'Fixture washer') {
  const token = await ownerToken(request),
    headers = { Authorization: `Bearer ${token}` }
  const category = await request.post(`${apiUrl}/categories`, {
    headers,
    data: { name: `Test category ${randomUUID().slice(0, 8)}`, slug: `test-${randomUUID()}` },
  })
  expect(category.ok()).toBe(true)
  const categoryId = (await category.json()).data.id
  const sku = `TEST-${randomUUID()}`
  const product = await request.post(`${apiUrl}/admin/catalog-items`, {
    headers: { ...headers, 'Idempotency-Key': randomUUID() },
    data: {
      name: label,
      brandName: 'Test appliances',
      categoryId,
      description: 'A test record in the isolated PostgreSQL database.',
      sku,
      variantName: 'Standard',
      priceMinor: 100000,
      costMinor: 50000,
      taxRateBps: 1800,
      active: true,
      attributes: { Specifications: 'Test product', Colour: 'White', Warranty: 'Test warranty' },
    },
  })
  expect(product.ok()).toBe(true)
  const variant = (await product.json()).data.variant
  const locations = await request.get(`${apiUrl}/locations`, { headers })
  const location = (await locations.json()).data.find((l: { isDefault: boolean }) => l.isDefault)
  const stock = await request.post(`${apiUrl}/inventory/adjustments`, {
    headers: { ...headers, 'Idempotency-Key': randomUUID() },
    data: {
      variantId: variant.id,
      locationId: location.id,
      quantity: 20,
      reason: 'Isolated browser test opening stock',
    },
  })
  expect(stock.ok()).toBe(true)
  return { token, headers, categoryId, variantId: variant.id, productId: variant.productId, sku }
}
