import { expect, test, type Page, type Route } from '@playwright/test'

const API = 'http://192.168.1.216:8080'
const API_KEY = 'e2e-test-key'

async function mockCandlesApi(page: Page) {
  const coverage = [
    {
      symbol: 'BTCUSDT',
      market: 'futures',
      minTs: '2024-01-01T00:00:00.000Z',
      maxTs: '2024-06-01T00:00:00.000Z',
      minTime: 1_704_067_200,
      maxTime: 1_717_200_000,
      barCount: 200_000,
    },
  ]

  await page.route(`${API}/**`, async (route: Route) => {
    const url = new URL(route.request().url())
    const path = url.pathname
    const method = route.request().method()
    const key = route.request().headers()['x-api-key']

    if (path === '/health') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          status: 'ok',
          database: 'ok',
          symbols: ['BTCUSDT'],
          dbSymbols: coverage.map((row) => row.symbol),
          market: 'spot',
          downloadMarket: 'futures',
        }),
      })
      return
    }

    if (key !== API_KEY) {
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ detail: 'invalid or missing X-API-Key' }),
      })
      return
    }

    if (path === '/symbols' && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ symbols: coverage }),
      })
      return
    }

    if (path === '/exchange-symbols') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          market: 'futures',
          symbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDC'],
        }),
      })
      return
    }

    if (path === '/sync-status') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          kind: 'daily',
          ok: true,
          startedAt: '2024-06-01T01:00:00.000Z',
          finishedAt: '2024-06-01T01:01:00.000Z',
          results: { _total_bars: 1440, _symbol_count: 1, BTCUSDT: 1440 },
          error: null,
          message: null,
        }),
      })
      return
    }

    if (path === '/symbols/BTCUSDT' && method === 'DELETE') {
      expect(url.searchParams.get('market')).toBe('futures')
      coverage.splice(0, coverage.length)
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          symbol: 'BTCUSDT',
          market: 'futures',
          deletedBars: 200_000,
        }),
      })
      return
    }

    if (path === '/candles') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          symbol: 'BTCUSDT',
          timeframe: '1h',
          bars: [],
          nextBefore: null,
          hasMore: false,
        }),
      })
      return
    }

    await route.fulfill({ status: 404, body: 'not mocked' })
  })
}

test.describe('Dados BD futures select + delete', () => {
  test('lists futures symbols and deletes a stored coin after confirm', async ({
    page,
  }) => {
    await mockCandlesApi(page)
    await page.addInitScript((key) => {
      sessionStorage.setItem('veloz.candlesApiKey', key)
    }, API_KEY)

    await page.goto('/')
    await page
      .getByRole('navigation', { name: 'Secções' })
      .getByRole('button', { name: 'Dados BD' })
      .click()

    await expect(page.getByRole('heading', { name: /Dados Binance/i })).toBeVisible()
    await expect(page.getByLabel('Moeda futures disponível')).toBeVisible({
      timeout: 10_000,
    })
    await expect(page.getByLabel('Moeda futures disponível')).toContainText('SOLUSDC')
    await expect(page.getByPlaceholder('Outro (ex. MATICUSDT)')).toHaveCount(0)

    await page.getByLabel('Filtrar moedas futures').fill('SOL')
    await page.getByLabel('Moeda futures disponível').selectOption('SOLUSDC')
    await page.getByRole('button', { name: 'Adicionar' }).click()
    await expect(page.locator('.chip-toggle').filter({ hasText: 'SOLUSDC' })).toBeVisible()

    page.once('dialog', (dialog) => {
      expect(dialog.message()).toMatch(/Apagar BTCUSDT \(futures\)/)
      void dialog.accept()
    })
    await page.getByRole('button', { name: 'Apagar' }).click()
    await expect(page.getByText(/BTCUSDT \(futures\) apagado/i)).toBeVisible({
      timeout: 10_000,
    })
    await expect(page.getByText('Ainda sem símbolos na BD.')).toBeVisible()
  })
})
