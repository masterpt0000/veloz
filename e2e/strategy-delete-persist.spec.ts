import { expect, test, type Page } from '@playwright/test'

const STORAGE_KEY = 'veloz.strategies.v1'
const SEEDED_FLAG_KEY = 'veloz.strategies.seeded.v1'

/** Legacy-shaped library (pre–empty-state) with many presets + duplicates. */
function legacyFatLibrary() {
  const now = Date.now()
  const names = [
    'SMA Cross 20/50',
    'RSI Mean Reversion',
    'Breakout Bollinger',
    'EMA Cross (builder)',
    'RCI Reversal 10/30',
    'SuperTrend + Stoch',
    'SMA + RSI (amostra)',
    'RCI + DCA (Python)',
    'teste live',
    'extreme rsi',
    'rsi teste',
    'rci',
    '2bb',
    'Cópia de SMA Cross 20/50',
    'Cópia de RCI + DCA (Python)',
  ]
  const strategies = names.map((name, i) => ({
    id: `s_legacy_${i}`,
    name,
    code: 'export function strategy(bars){return {signals:[],indicators:[]}}',
    updatedAt: now - i * 1000,
    mode: 'advanced',
    simpleConfig: {
      indicators: [],
      long: null,
      short: null,
      exitLong: null,
      exitShort: null,
    },
    engine: name.includes('RCI + DCA') ? 'rci_dca' : 'builder',
    tags: i < 8 ? ['modelo'] : [],
    favorite: false,
  }))
  return { activeId: strategies[0].id, strategies }
}

async function seedLegacyLibrary(page: Page) {
  const payload = legacyFatLibrary()
  await page.addInitScript(
    ({ key, flagKey, value }) => {
      // Only seed when absent — never overwrite an intentional empty library on reload.
      if (localStorage.getItem(key) == null) {
        localStorage.setItem(key, value)
        localStorage.setItem(flagKey, '2')
      }
      sessionStorage.removeItem('veloz.liveApiKey')
    },
    {
      key: STORAGE_KEY,
      flagKey: SEEDED_FLAG_KEY,
      value: JSON.stringify(payload),
    },
  )
  return payload
}

async function readLibrary(page: Page) {
  return page.evaluate((key) => {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : null
  }, STORAGE_KEY)
}

test.describe('strategy delete persistence (production preview)', () => {
  test('Eliminar todas stays empty after 3s and reload (legacy localStorage)', async ({
    page,
  }) => {
    page.on('dialog', (d) => d.accept())
    const seeded = await seedLegacyLibrary(page)
    await page.goto('/')

    const select = page.getByLabel('Escolher estratégia')
    await expect(select).toBeVisible()
    await expect(select.locator('option')).toHaveCount(seeded.strategies.length)

    await page.getByRole('button', { name: 'Eliminar todas' }).click()
    await expect(select).toBeDisabled()
    await expect(select).toContainText('Nenhuma estratégia')
    expect((await readLibrary(page))?.strategies).toEqual([])

    // Must stay empty through debounce windows and any delayed rehydrate.
    await page.waitForTimeout(3000)
    expect((await readLibrary(page))?.strategies).toEqual([])
    await expect(select).toContainText('Nenhuma estratégia')

    await page.reload()
    const selectAfter = page.getByLabel('Escolher estratégia')
    await expect(selectAfter).toBeDisabled()
    await expect(selectAfter).toContainText('Nenhuma estratégia')
    expect((await readLibrary(page))?.strategies).toEqual([])
  })

  test('single Eliminar keeps that id gone after 3s + reload', async ({
    page,
  }) => {
    page.on('dialog', (d) => d.accept())
    await seedLegacyLibrary(page)
    await page.goto('/')

    const select = page.getByLabel('Escolher estratégia')
    const deletedId = await select.inputValue()
    const before = await select.locator('option').count()

    await page.getByRole('button', { name: 'Eliminar', exact: true }).click()
    await expect(select.locator('option')).toHaveCount(before - 1)

    await page.waitForTimeout(3000)
    let lib = await readLibrary(page)
    expect(lib?.strategies?.some((s: { id: string }) => s.id === deletedId)).toBe(
      false,
    )
    expect(lib?.strategies?.length).toBe(before - 1)

    await page.reload()
    lib = await readLibrary(page)
    expect(lib?.strategies?.some((s: { id: string }) => s.id === deletedId)).toBe(
      false,
    )
    expect(lib?.strategies?.length).toBe(before - 1)
  })
})
