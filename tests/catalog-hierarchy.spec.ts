import { test, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { login, ownerToken, apiUrl } from './helpers'
test('custom category hierarchy, product editor and inventory persist in PostgreSQL', async ({
  page,
  request,
}) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await login(page)
  await page.goto('/admin/products')
  const categoryName = `Washing machines ${randomUUID().slice(0, 6)}`
  await page.getByRole('button', { name: 'Add category', exact: true }).first().click()
  await page.getByLabel('Category name', { exact: true }).fill(categoryName)
  await page.getByRole('button', { name: 'Save category', exact: true }).click()
  for (const name of ['Semi', 'Top load', 'Front load']) {
    await page.getByRole('button', { name: 'Add subcategory', exact: true }).first().click()
    await page.getByLabel('Subcategory name', { exact: true }).fill(name)
    await page.getByRole('button', { name: 'Save subcategory', exact: true }).click()
    await expect(page.getByRole('button', { name: `Open ${name}`, exact: true })).toBeVisible()
  }
  await page.getByRole('button', { name: 'Open Front load', exact: true }).click()
  await page.getByRole('button', { name: 'Add product', exact: true }).first().click()
  await page.getByLabel('Product name', { exact: true }).fill('Custom Washer 8kg')
  await page.getByLabel('Brand', { exact: true }).fill('Custom Appliances')
  await page.getByLabel('Selling price (₹)', { exact: true }).fill('32000')
  await page.getByLabel('Unit cost (₹)', { exact: true }).fill('22000')
  await page.getByLabel('Tax rate (%)', { exact: true }).fill('18')
  const sku = `CUSTOM-${randomUUID().slice(0, 8)}`
  await page.getByLabel('SKU', { exact: true }).fill(sku)
  await page.getByLabel('Key specifications', { exact: true }).fill('8 kg · Front load')
  await page.getByLabel('Description', { exact: true }).fill('Created from the live admin form.')
  await page.getByRole('button', { name: 'Save product', exact: true }).click()
  await expect(page.getByRole('row').filter({ hasText: 'Custom Washer 8kg' })).toContainText(
    'Front load',
  )
  await page.reload()
  await page.getByRole('button', { name: `Open ${categoryName}`, exact: true }).click()
  await page.getByRole('button', { name: 'Rename Front load', exact: true }).click()
  await page.getByLabel('Subcategory name', { exact: true }).fill('Front loading')
  await page.getByRole('button', { name: 'Save subcategory', exact: true }).click()
  await page.getByRole('button', { name: 'Delete Front loading', exact: true }).click()
  await page.getByRole('button', { name: 'Delete group', exact: true }).click()
  await expect(
    page.getByText('Move the products to another group before deleting this one.'),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.getByRole('button', { name: 'Open Front loading', exact: true }).click()
  await page.getByRole('button', { name: 'Edit Custom Washer 8kg', exact: true }).click()
  await page.getByLabel('Subcategory', { exact: true }).selectOption({ label: 'Top load' })
  await page.getByRole('button', { name: 'Save product', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Top load', exact: true })).toBeVisible()
  await page.goto('/admin/inventory')
  await page.getByRole('button', { name: 'Adjust stock', exact: true }).click()
  await page
    .getByLabel('Product variant', { exact: true })
    .selectOption({ label: `Custom Washer 8kg · ${sku}` })
  await page.getByLabel('Quantity change (negative to remove)', { exact: true }).fill('10')
  await page.getByLabel('Reason', { exact: true }).fill('Opening inventory')
  await page.getByRole('button', { name: 'Save stock adjustment', exact: true }).click()
  await expect(page.getByRole('row').filter({ hasText: sku })).toContainText('10 units')
  await page.reload()
  await expect(page.getByRole('row').filter({ hasText: sku })).toContainText('10 units')
  const token = await ownerToken(request)
  const products = await request.get(`${apiUrl}/admin/products?q=Custom%20Washer`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  const product = (await products.json()).data[0]
  expect(product.variants[0].priceMinor).toBe('3200000')
  expect(product.variants[0].costMinor).toBe('2200000')
  expect(product.variants[0].taxRateBps).toBe(1800)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/admin/products')
  await page.getByRole('button', { name: `Open ${categoryName}`, exact: true }).click()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  )
  await page.screenshot({
    path: 'test-results/brandmart-live-categories-mobile.png',
    fullPage: true,
  })
  expect(errors).toEqual([])
})

test('market and analytics display database data and truthful provider errors', async ({
  page,
}) => {
  await login(page)
  for (const section of [
    '',
    '/launches',
    '/upcoming',
    '/trends',
    '/competitors',
    '/insights',
    '/reports',
  ]) {
    await page.goto(`/admin/market${section}`)
    await expect(page.locator('h1')).toContainText('Market Intelligence')
    await expect(page.locator('body')).not.toContainText('Sample data')
  }
  await page.goto('/admin/market')
  await page.getByRole('button', { name: 'New research', exact: true }).click()
  await page.getByLabel('Research query', { exact: true }).fill('Electronics launches in India')
  await page.getByRole('button', { name: 'Queue research', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('BRAVE_SEARCH_API_KEY')
  await page.getByRole('button', { name: 'Close dialog', exact: true }).click()
  await page.goto('/admin/analytics')
  await expect(
    page.getByRole('heading', { name: 'A clear view of your business.', exact: true }),
  ).toBeVisible()
  await expect(page.getByText('Database · INR').first()).toBeVisible()
})
