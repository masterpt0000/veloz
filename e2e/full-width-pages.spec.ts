import { expect, test, type Page } from '@playwright/test'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const shotDir = path.join(__dirname, '..', 'test-results', 'full-width-pages')

const PAGES = [
  { label: 'Otimização & Scan', file: 'optimize' },
  { label: 'Estratégias', file: 'strategies' },
  { label: 'Live trade', file: 'live' },
  { label: 'Dados BD', file: 'dados' },
] as const

const WIDTHS = [1280, 1920, 2560] as const

async function measureMain(page: Page) {
  return page.evaluate(() => {
    const main = document.querySelector('main.workspace-page') as HTMLElement | null
    if (!main) return null
    const rect = main.getBoundingClientRect()
    const panel =
      (main.querySelector('.page-panel, .candle-download') as HTMLElement | null) ??
      main
    const panelRect = panel.getBoundingClientRect()
    return {
      vw: window.innerWidth,
      mainWidth: rect.width,
      panelWidth: panelRect.width,
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }
  })
}

test.describe('full-width non-chart pages', () => {
  for (const width of WIDTHS) {
    test(`pages fill width at ${width}px`, async ({ page }) => {
      await page.addInitScript(() => {
        localStorage.removeItem('veloz.strategies.v1')
        localStorage.removeItem('veloz.runHistory.v1')
      })
      await page.setViewportSize({ width, height: 900 })
      await page.goto('/')

      const nav = page.getByRole('navigation', { name: 'Secções' })
      await expect(nav).toBeVisible()

      for (const p of PAGES) {
        await nav.getByRole('button', { name: p.label }).click()
        await expect(page.locator('main.workspace-page')).toBeVisible()

        const metrics = await measureMain(page)
        expect(metrics).not.toBeNull()
        if (!metrics) return

        // No horizontal scroll
        expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1)

        // Main / panel should use most of the viewport (not a ~440px left column)
        expect(metrics.mainWidth).toBeGreaterThan(width * 0.85)
        expect(metrics.panelWidth).toBeGreaterThan(width * 0.8)

        await page.screenshot({
          path: path.join(shotDir, `${p.file}-${width}.png`),
          fullPage: true,
        })
      }
    })
  }
})
