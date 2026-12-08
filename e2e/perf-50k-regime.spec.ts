import { expect, test } from '@playwright/test'

/**
 * Interactive smoke on 50k bars: regime panel must paint rules/mtf without
 * waiting for the full causal k-means pass.
 */
test('50k bars: regime panel stays interactive', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Barras').selectOption('50000')
  await page.getByLabel('Tempo').selectOption('5m')

  // Wait until pill shows 50 000 bars loaded
  await expect(page.locator('.pill').filter({ hasText: /50/ })).toBeVisible({
    timeout: 60_000,
  })

  const t0 = await page.evaluate(() => performance.now())
  await page.getByRole('button', { name: 'Identificar regime' }).click()
  await expect(page.getByRole('region', { name: 'Identificar regime' })).toBeVisible()

  // Rules card should appear quickly (async progressive; not blocked on full stat).
  await expect(page.locator('.regime-method-card').first()).toBeVisible({
    timeout: 5_000,
  })
  const tRules = await page.evaluate(() => performance.now())

  // Crosshair legend / chart still respond while panel open
  const chart = page.locator('.chart-pane')
  await chart.hover({ position: { x: 200, y: 120 } })
  await chart.hover({ position: { x: 400, y: 140 } })

  const openMs = tRules - t0
  console.log('regime panel first card ms', Math.round(openMs))
  expect(openMs).toBeLessThan(4000)
})
