import { expect, test } from '@playwright/test'

/**
 * Regression: with the pointer held still over the chart, crosshair-driven
 * panels must not thrash between the hovered bar and the last bar
 * (unstable `?? []` + crosshair effect re-subscribe calling fallbackLast).
 */
test('crosshair panels stay stable while mouse is idle', async ({ page }) => {
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  await page.locator('.chart-pane').waitFor({ state: 'visible' })

  const regimeBtn = page.getByRole('button', { name: /Identificar regime/i })
  if (await regimeBtn.isVisible()) {
    await regimeBtn.click()
    await page.locator('.regime-panel').waitFor({ state: 'visible' })
    // Async/chunked stat must finish before idle thrash sampling.
    await expect(page.locator('.regime-panel')).not.toContainText(
      /a calcular/i,
      { timeout: 60_000 },
    )
  }

  const chart = page.locator('.chart-pane')
  const box = await chart.boundingBox()
  expect(box).toBeTruthy()
  await page.mouse.move(box!.x + box!.width * 0.55, box!.y + box!.height * 0.45)
  // Let the first hover settle (regime compute + condition debug).
  await page.waitForTimeout(800)

  const baseline = await page.evaluate(() => {
    const regime = document.querySelector('.regime-panel')?.textContent ?? ''
    const cond = document.querySelector('.condition-debug-panel')?.textContent ?? ''
    const hud = document.querySelector('.chart-crosshair-hud')?.textContent ?? ''
    return { regime, cond, hud }
  })
  expect(baseline.hud.length).toBeGreaterThan(0)

  const thrash = await page.evaluate(async () => {
    const changes: string[] = []
    const watch = (sel: string, label: string) => {
      const el = document.querySelector(sel)
      if (!el) return
      let last = el.textContent ?? ''
      const mo = new MutationObserver(() => {
        const next = el.textContent ?? ''
        if (next !== last) {
          changes.push(label)
          last = next
        }
      })
      mo.observe(el, { characterData: true, childList: true, subtree: true })
      return mo
    }
    const observers = [
      watch('.regime-panel', 'regime'),
      watch('.condition-debug-panel', 'cond'),
      watch('.chart-crosshair-hud', 'hud'),
      watch('.regime-crosshair-legend', 'legend'),
    ].filter(Boolean)

    await new Promise((r) => setTimeout(r, 2500))
    for (const mo of observers) mo?.disconnect()
    return changes
  })

  // A healthy idle hover should not keep rewriting panels.
  expect(
    thrash.length,
    `unexpected idle thrash (${thrash.length}): ${thrash.slice(0, 20).join(',')}`,
  ).toBeLessThan(4)

  const after = await page.evaluate(() => {
    const regime = document.querySelector('.regime-panel')?.textContent ?? ''
    const hud = document.querySelector('.chart-crosshair-hud')?.textContent ?? ''
    return { regime, hud }
  })
  expect(after.hud).toBe(baseline.hud)
  if (baseline.regime.includes('barra')) {
    const barOf = (t: string) => t.match(/barra\s+(\d+)\//)?.[1] ?? ''
    expect(barOf(after.regime)).toBe(barOf(baseline.regime))
    expect(barOf(after.regime)).not.toBe('')
  }
})
