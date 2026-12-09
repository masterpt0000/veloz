import { expect, test, type Page } from '@playwright/test'

const STORAGE_KEY = 'veloz.strategies.v1'

/** Legacy-shaped library (pre–empty-state / with seed names users already have). */
function legacyLibraryPayload() {
  const now = Date.now()
  const strategies = [
    {
      id: 's_legacy_sma',
      name: 'SMA Cross 20/50',
      code: 'export function strategy(bars){return {signals:[],indicators:[]}}',
      updatedAt: now,
      mode: 'advanced',
      simpleConfig: { indicators: [], long: null, short: null, exitLong: null, exitShort: null },
      engine: 'builder',
      tags: ['modelo'],
      favorite: false,
    },
    {
      id: 's_legacy_rsi',
      name: 'RSI Mean Reversion',
      code: 'export function strategy(bars){return {signals:[],indicators:[]}}',
      updatedAt: now - 1000,
      mode: 'advanced',
      simpleConfig: { indicators: [], long: null, short: null, exitLong: null, exitShort: null },
      engine: 'builder',
      tags: ['modelo'],
      favorite: false,
    },
    {
      id: 's_legacy_rci',
      name: 'RCI + DCA (Python)',
      code: '// rci',
      updatedAt: now - 2000,
      mode: 'advanced',
      simpleConfig: { indicators: [], long: null, short: null, exitLong: null, exitShort: null },
      engine: 'rci_dca',
      tags: ['rci'],
      favorite: false,
    },
  ]
  return { activeId: strategies[0].id, strategies }
}

async function seedLegacyLibrary(page: Page) {
  const payload = legacyLibraryPayload()
  // Seed only when the key is absent — never overwrite an intentional empty library
  // on reload (addInitScript runs again before every navigation).
  await page.addInitScript(
    ({ key, value }) => {
      if (localStorage.getItem(key) == null) {
        localStorage.setItem(key, value)
      }
    },
    { key: STORAGE_KEY, value: JSON.stringify(payload) },
  )
  return payload
}

async function readLibrary(page: Page) {
  return page.evaluate((key) => {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : null
  }, STORAGE_KEY)
}

test.describe('strategy delete persistence', () => {
  test('Eliminar todas survives immediate reload (legacy localStorage)', async ({
    page,
  }) => {
    page.on('dialog', (d) => d.accept())
    await seedLegacyLibrary(page)
    await page.goto('/')

    const select = page.getByLabel('Escolher estratégia')
    await expect(select).toBeVisible()
    await expect(select.locator('option')).toHaveCount(3)

    // Delete all — UI goes empty; must hit localStorage immediately (not after 400ms)
    await page.getByRole('button', { name: 'Eliminar todas' }).click()
    await expect(select).toBeDisabled()
    await expect(select).toContainText('Nenhuma estratégia')

    await page.waitForTimeout(50)
    const mid = await readLibrary(page)
    expect(mid?.strategies, 'localStorage must be empty before debounce window').toEqual(
      [],
    )

    await page.reload()
    const selectAfter = page.getByLabel('Escolher estratégia')
    await expect(selectAfter).toBeDisabled()
    await expect(selectAfter).toContainText('Nenhuma estratégia')
    const after = await readLibrary(page)
    expect(after?.strategies ?? 'missing').toEqual([])
  })

  test('single Eliminar of last strategy stays empty after reload', async ({
    page,
  }) => {
    page.on('dialog', (d) => d.accept())
    const one = {
      activeId: 's_only',
      strategies: [
        {
          id: 's_only',
          name: 'única',
          code: 'export function strategy(bars){return {signals:[],indicators:[]}}',
          updatedAt: Date.now(),
          mode: 'advanced',
          simpleConfig: {
            indicators: [],
            long: null,
            short: null,
            exitLong: null,
            exitShort: null,
          },
          tags: [],
          favorite: false,
        },
      ],
    }
    await page.addInitScript(
      ({ key, value }) => {
        if (localStorage.getItem(key) == null) {
          localStorage.setItem(key, value)
        }
      },
      { key: STORAGE_KEY, value: JSON.stringify(one) },
    )
    await page.goto('/')
    const select = page.getByLabel('Escolher estratégia')
    await page.getByRole('button', { name: 'Eliminar', exact: true }).click()
    await expect(select).toBeDisabled()
    await expect(select).toContainText('Nenhuma estratégia')
    await page.waitForTimeout(50)
    expect((await readLibrary(page))?.strategies).toEqual([])
    await page.reload()
    const selectAfter = page.getByLabel('Escolher estratégia')
    await expect(selectAfter).toBeDisabled()
    await expect(selectAfter).toContainText('Nenhuma estratégia')
    const after = await readLibrary(page)
    expect(after?.strategies).toEqual([])
  })
})
