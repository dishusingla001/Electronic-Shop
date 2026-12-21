import { test, expect } from '@playwright/test'
import { fixture, login } from './helpers'

test('shared typography stays readable and forms fit desktop, tablet and mobile layouts', async ({
  page,
  request,
}) => {
  test.setTimeout(120000)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await fixture(request, 'Typography Washer')
  await login(page)
  await page.goto('/account')
  await expect(page.getByRole('heading', { name: 'Your account', exact: true })).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  const fonts = await page.evaluate(() => {
    const heading = getComputedStyle(document.querySelector('#profile-heading')!)
    const label = getComputedStyle(document.querySelector('.account-panel .field > span')!)
    const input = getComputedStyle(document.querySelector('.account-panel input')!)
    const canvas = document.createElement('canvas').getContext('2d')!
    canvas.font = '400 22px Manrope'
    const regular = canvas.measureText('Change password').width
    canvas.font = '700 22px Manrope'
    return {
      heading: heading.fontFamily,
      weight: Number(heading.fontWeight),
      tracking: parseFloat(heading.letterSpacing),
      label: parseFloat(label.fontSize),
      input: parseFloat(input.fontSize),
      loaded:
        document.fonts.check('700 22px Manrope') && document.fonts.check('400 16px "DM Sans"'),
      distinctWeights: Math.abs(canvas.measureText('Change password').width - regular) > 0.5,
    }
  })
  expect(fonts.heading).toContain('Manrope')
  expect(fonts.weight).toBeGreaterThanOrEqual(650)
  expect(fonts.tracking).toBeGreaterThan(-0.7)
  expect(fonts.label).toBeGreaterThanOrEqual(14)
  expect(fonts.input).toBeGreaterThanOrEqual(16)
  expect(fonts.loaded).toBe(true)
  expect(fonts.distinctWeights).toBe(true)
  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 })
    for (const path of [
      '/account',
      '/shop',
      '/admin/products',
      '/admin/customers',
      '/admin/billing',
    ]) {
      await page.goto(path)
      await expect(page.locator('h1')).toBeVisible()
      await page.evaluate(() => document.fonts.ready)
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        `${path} fits at ${width}px`,
      ).toBe(true)
      if (path === '/account') {
        expect(
          await page
            .getByLabel('Display name', { exact: true })
            .evaluate((el) => el.getBoundingClientRect().width),
        ).toBeGreaterThan(200)
        await page
          .getByLabel('Display name', { exact: true })
          .fill('A longer customer display name')
        await page.getByLabel('Current password', { exact: true }).fill('ExampleOnly123')
        await page.getByLabel('New password', { exact: true }).fill('ExampleOnly456')
        const buttonsFit = await page
          .locator('.account-panel button')
          .evaluateAll((elements) => elements.every((el) => el.scrollWidth <= el.clientWidth + 1))
        expect(buttonsFit).toBe(true)
        // Screenshots use fictional data from a managed test database and never submit account edits.
        await page.evaluate(() => {
          ;(document.activeElement as HTMLElement)?.blur()
          window.scrollTo({ top: 0, behavior: 'instant' })
        })
        await page.screenshot({
          path: `test-results/brandmart-account-type-${width}.png`,
          fullPage: true,
        })
        if (width <= 1000) {
          await page.getByRole('button', { name: 'Open navigation', exact: true }).click()
          const menu = page.getByRole('dialog')
          await expect(menu.getByRole('link', { name: 'Your account', exact: true })).toBeVisible()
          await expect(menu.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible()
          await menu.getByRole('button', { name: 'Close dialog', exact: true }).click()
        }
      }
    }
  }
})
