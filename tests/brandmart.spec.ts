import { test, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { apiUrl, fixture, login, newPassword, ownerEmail, ownerPassword } from './helpers'

test('complete database-backed customer and admin purchase workflow', async ({ page, request }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const record = await fixture(request, 'Workflow Washer')
  const email = `buyer-${randomUUID()}@brandmart.test`,
    password = newPassword()
  await page.goto('/register')
  await page.getByLabel('Full name', { exact: true }).fill('Workflow Customer')
  await page.getByLabel('Email address', { exact: true }).fill(email)
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Create account', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible()
  await page.goto('/shop')
  await page.getByLabel('Search products', { exact: true }).fill('Workflow Washer')
  await expect(page.locator('.product-card')).toHaveCount(1)
  await page.getByLabel('Sort products').selectOption('price-low')
  await page.getByRole('button', { name: 'Save Workflow Washer to wishlist', exact: true }).click()
  await page.getByRole('button', { name: 'Compare', exact: true }).click()
  await page.getByRole('button', { name: 'Add Workflow Washer to bag', exact: true }).click()
  await page.goto('/wishlist')
  await expect(page.locator('.product-title')).toHaveText(['Workflow Washer'])
  await page.goto('/compare')
  await expect(page.getByRole('columnheader', { name: /Workflow Washer/ })).toBeVisible()
  await page.goto('/cart')
  await page
    .getByRole('button', { name: 'Increase quantity of Workflow Washer', exact: true })
    .click()
  await expect(page.locator('.cart-item')).toContainText('2')
  await page.reload()
  await expect(page.locator('.cart-item')).toContainText('2')
  await page.getByRole('link', { name: 'Continue to checkout', exact: true }).click()
  await page.getByLabel('Phone number', { exact: true }).fill('9876543210')
  await page.getByLabel('Street address', { exact: true }).fill('12 Test Road')
  await page.getByLabel('City', { exact: true }).fill('Bengaluru')
  await page.getByLabel('State / region', { exact: true }).fill('Karnataka')
  await page.getByLabel('Postal code', { exact: true }).fill('560001')
  await page.getByRole('button', { name: 'Save delivery address', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Place order', exact: true })).toBeEnabled()
  const created = page.waitForResponse(
    (r) => r.url().endsWith('/api/v1/orders') && r.request().method() === 'POST',
  )
  await page.getByRole('button', { name: 'Place order', exact: true }).click()
  const order = (await (await created).json()).data.order
  await expect(page).toHaveURL(/orders\?placed=/)
  await expect(page.locator('.order-card')).toContainText('AWAITING PAYMENT')
  await page.getByRole('button', { name: 'View order details', exact: true }).click()
  await page.getByRole('button', { name: 'Arrange payment with store', exact: true }).click()
  await expect(page.locator('.order-card')).toContainText('MANUAL · PENDING')
  // Browser localStorage never becomes the catalog, cart, wishlist or order database.
  expect(await page.evaluate(() => localStorage.getItem('brandmart-products'))).toBeNull()
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await login(page, ownerEmail, ownerPassword)
  await page.goto('/admin/orders')
  await page.getByLabel('Search products', { exact: true }).fill(order.number)
  await page.getByRole('button', { name: 'View order details', exact: true }).click()
  await page
    .getByLabel('Actual payment reference', { exact: true })
    .fill(`RECEIVED-${randomUUID()}`)
  await page.getByRole('button', { name: 'Confirm received payment', exact: true }).click()
  await expect(page.locator('.order-card')).toContainText('PAID')
  for (const status of ['processing', 'shipped', 'delivered']) {
    await page.getByRole('button', { name: `Mark ${status}`, exact: true }).click()
    await expect(page.locator('.order-header')).toContainText(status.toUpperCase())
  }
  const stock = await request.get(`${apiUrl}/inventory?variantId=${record.variantId}`, {
    headers: record.headers,
  })
  expect((await stock.json()).data[0].onHand).toBe(18)
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await login(page, email, password)
  await page.goto('/orders')
  await expect(page.locator('.order-card')).toContainText('DELIVERED')
  await page.getByRole('button', { name: 'View order details', exact: true }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: /Download invoice/ }).click()
  expect((await download).suggestedFilename()).toMatch(/\.json$/)
  await page.goto(`/products/${record.variantId}`)
  await page.getByLabel('Review title').fill('Verified purchase')
  await page.getByLabel('Rating (1–5)').fill('5')
  await page.getByLabel('Your review', { exact: true }).fill('A test review stored in PostgreSQL.')
  await page.getByRole('button', { name: 'Submit review', exact: true }).click()
  await expect(page.getByText('Verified purchase · 5/5')).toBeVisible()
  await page.goto('/admin/products')
  await expect(page.getByRole('heading', { name: 'Access restricted', exact: true })).toBeVisible()
  expect(errors).toEqual([])
})

test('admin suppliers, customers, billing and support use actual API records', async ({
  page,
  request,
}) => {
  const record = await fixture(request, 'Counter Sale Product')
  await login(page)
  await page.goto('/admin/suppliers')
  await page.getByRole('button', { name: 'Add supplier', exact: true }).click()
  await page.getByLabel('Supplier name', { exact: true }).fill('Workflow Supplier')
  await page.getByLabel('Email address', { exact: true }).fill('supply@brandmart.test')
  await page.getByLabel('Lead time (days)').fill('4')
  await page.getByRole('button', { name: 'Save supplier', exact: true }).click()
  await page.reload()
  await expect(page.getByRole('row').filter({ hasText: 'Workflow Supplier' })).toContainText(
    '4 days',
  )
  await page.getByRole('button', { name: 'Edit Workflow Supplier', exact: true }).click()
  await page.getByLabel('Lead time (days)').fill('7')
  await page.getByRole('button', { name: 'Save supplier', exact: true }).click()
  await expect(page.getByRole('row').filter({ hasText: 'Workflow Supplier' })).toContainText(
    '7 days',
  )
  await page.goto('/admin/customers')
  await page.getByRole('button', { name: 'Add customer', exact: true }).click()
  await page.getByLabel('Customer name', { exact: true }).fill('Counter Customer')
  await page.getByLabel('Customer email').fill('counter@brandmart.test')
  await page.getByLabel('Internal notes').fill('Private staff note')
  await page.getByRole('button', { name: 'Save customer', exact: true }).click()
  await page.reload()
  await expect(page.getByRole('row').filter({ hasText: 'Counter Customer' })).toBeVisible()
  await page.goto('/admin/billing')
  await page.getByLabel('Product to bill', { exact: true }).selectOption(record.variantId)
  await page.getByRole('button', { name: 'Add to bill', exact: true }).click()
  await page
    .getByLabel('Sale customer', { exact: true })
    .selectOption({ label: 'Counter Customer' })
  await page.getByLabel('Actual payment reference', { exact: true }).fill(`COUNTER-${randomUUID()}`)
  await page.getByLabel('I confirm that this payment has been received.').check()
  await page.getByRole('button', { name: 'Record sale and issue invoice', exact: true }).click()
  await expect(page.getByText(/Sale recorded:/)).toBeVisible()
  const stock = await request.get(`${apiUrl}/inventory?variantId=${record.variantId}`, {
    headers: record.headers,
  })
  expect((await stock.json()).data[0].onHand).toBe(19)
  await page.goto('/contact')
  await page.getByLabel('Topic', { exact: true }).fill('Billing question')
  await page.getByLabel('Message', { exact: true }).fill('Please check my operational invoice.')
  await page.getByRole('button', { name: 'Send support request', exact: true }).click()
  await page.reload()
  await expect(page.getByText('Please check my operational invoice.')).toBeVisible()
})

test('permission changes and account isolation are enforced by frontend and server', async ({
  page,
  request,
  browser,
}) => {
  const record = await fixture(request, 'Access Test Product')
  const password = newPassword(),
    email = `limited-${randomUUID()}@brandmart.test`
  const registered = await request.post(`${apiUrl}/auth/register`, {
    data: { email, password, name: 'Inventory User' },
  })
  const account = (await registered.json()).data
  const customerToken = account.accessToken
  const denied = await request.post(`${apiUrl}/inventory/adjustments`, {
    headers: { Authorization: `Bearer ${customerToken}`, 'Idempotency-Key': randomUUID() },
    data: {
      variantId: record.variantId,
      locationId: randomUUID(),
      quantity: 100,
      reason: 'Unauthorized',
    },
  })
  expect(denied.status()).toBe(403)
  await request.put(`${apiUrl}/users/${account.user.id}/roles`, {
    headers: record.headers,
    data: { roles: ['INVENTORY'] },
  })
  await login(page, email, password)
  await page.goto('/admin/inventory')
  await expect(
    page.getByRole('heading', { name: 'Inventory, in balance.', exact: true }),
  ).toBeVisible()
  await expect(
    page
      .getByRole('navigation', { name: 'Admin navigation' })
      .getByRole('link', { name: 'Billing', exact: true }),
  ).toHaveCount(0)
  await page.goto('/admin/billing')
  await expect(page.getByRole('heading', { name: 'Access restricted', exact: true })).toBeVisible()
  const context = await browser.newContext()
  const stranger = await context.request.post(`${apiUrl}/auth/register`, {
    data: {
      email: `stranger-${randomUUID()}@brandmart.test`,
      password: newPassword(),
      name: 'Stranger',
    },
  })
  const strangerToken = (await stranger.json()).data.accessToken
  const orders = await context.request.get(`${apiUrl}/orders`, {
    headers: { Authorization: `Bearer ${strangerToken}` },
  })
  expect((await orders.json()).data).toEqual([])
  const arbitrary = await context.request.get(`${apiUrl}/orders/${randomUUID()}`, {
    headers: { Authorization: `Bearer ${strangerToken}` },
  })
  expect(arbitrary.status()).toBe(404)
  await context.close()
})

test('API failures and empty filters are visible and recoverable on mobile', async ({
  page,
  request,
}) => {
  await fixture(request, 'Mobile Product')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/shop')
  await page.getByLabel('Search products', { exact: true }).fill('no-such-product-982173')
  await expect(page.getByRole('heading', { name: 'No products found.', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Clear filters', exact: true }).click()
  await expect(page.locator('.product-card').first()).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  )
  await page.route('**/api/v1/products?**', (route) => route.abort())
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('Cannot reach BrandMart')
  await page.unroute('**/api/v1/products?**')
  await page.getByRole('button', { name: 'Try again', exact: true }).click()
  await expect(page.locator('.product-card').first()).toBeVisible()
  await page.goto('/admin')
  await expect(page).toHaveURL(/login\?returnTo=/)
})

test('account preferences, password revocation and owner role controls persist', async ({
  page,
  request,
}) => {
  const email = `profile-${randomUUID()}@brandmart.test`,
    password = newPassword(),
    nextPassword = newPassword()
  const registered = await request.post(`${apiUrl}/auth/register`, {
    data: { name: 'Profile Customer', email, password },
  })
  expect(registered.ok()).toBe(true)
  await login(page, email, password)
  await page.goto('/account')
  await page.getByLabel('Display name', { exact: true }).fill('Updated Profile')
  await page.getByRole('button', { name: 'Save profile', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Save profile', exact: true })).toBeEnabled()
  await expect(page.getByLabel('Display name', { exact: true })).toHaveValue('Updated Profile')
  await page.getByLabel('Phone number', { exact: true }).fill('9876543210')
  await page.getByLabel('I consent to marketing updates', { exact: true }).check()
  await page.getByRole('button', { name: 'Save preferences', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Save preferences', exact: true })).toBeEnabled()
  await expect(page.getByText('Saved successfully').first()).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('Phone number', { exact: true })).toHaveValue('9876543210')
  await expect(page.getByLabel('I consent to marketing updates', { exact: true })).toBeChecked()
  await page.getByLabel('Current password', { exact: true }).fill(password)
  await page.getByLabel('New password', { exact: true }).fill(nextPassword)
  await page.getByRole('button', { name: 'Change password', exact: true }).click()
  await expect(page).toHaveURL(/login\?returnTo=/)
  await login(page, email, nextPassword)
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await login(page)
  await page.goto('/admin/users')
  const account = page.locator('div.border-b').filter({ hasText: email })
  await account.getByLabel('CUSTOMER', { exact: true }).uncheck()
  await account.getByLabel('INVENTORY', { exact: true }).check()
  await account.getByRole('button', { name: 'Update roles', exact: true }).click()
  await expect(account.getByRole('button', { name: 'Update roles', exact: true })).toBeEnabled()
  await expect(account).toContainText('INVENTORY')
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await login(page, email, nextPassword)
  await page.goto('/admin/inventory')
  await expect(
    page.getByRole('heading', { name: 'Inventory, in balance.', exact: true }),
  ).toBeVisible()
})

test('session restoration and cross-tab sign-out keep account state consistent', async ({
  page,
}) => {
  await login(page)
  const second = await page.context().newPage()
  try {
    await second.goto('/account')
    await expect(second.getByRole('heading', { name: 'Your account', exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Sign out', exact: true }).click()
    await expect(second).toHaveURL(/login\?returnTo=/)
    await login(page)
    await expect(second).toHaveURL(/\/account$/)
    await expect(second.getByRole('heading', { name: 'Your account', exact: true })).toBeVisible()
    await page.reload()
    await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible()
    await page.goto('/account')
    await expect(page.getByRole('heading', { name: 'Your account', exact: true })).toBeVisible()
  } finally {
    await second.close()
  }
})
