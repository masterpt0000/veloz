import { expect, test } from '@playwright/test'

test.describe('app page navigation', () => {
  test('top nav switches pages without horizontal overflow', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.removeItem('veloz.strategies.v1')
      localStorage.removeItem('veloz.runHistory.v1')
    })
    await page.goto('/')

    const nav = page.getByRole('navigation', { name: 'Secções' })
    await expect(nav.getByRole('button', { name: 'Gráfico & Backtest' })).toBeVisible()

    await nav.getByRole('button', { name: 'Live trade' }).click()
    await expect(page.getByRole('heading', { name: 'Live trade' })).toBeVisible()

    await nav.getByRole('button', { name: 'Otimização & Scan' }).click()
    await expect(page.getByText(/Scan multi|Otimizar parâmetros|estratégia/i).first()).toBeVisible()

    await nav.getByRole('button', { name: 'Estratégias' }).click()
    await expect(page.getByText(/Estratégias|Sem estratégias/i).first()).toBeVisible()

    await nav.getByRole('button', { name: 'Dados BD' }).click()
    await expect(page.getByRole('heading', { name: /Dados Binance/i })).toBeVisible()

    await nav.getByRole('button', { name: 'Gráfico & Backtest' }).click()
    await expect(page.getByRole('heading', { name: 'Resultados' })).toBeVisible()

    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth)
    const clientWidth = await page.evaluate(() => document.documentElement.clientWidth)
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth + 1)
  })
})
