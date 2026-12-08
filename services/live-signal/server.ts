/**
 * Internal signal bridge: evaluate builder / rci_dca desired side from OHLCV bars.
 * Not exposed on the LAN — only reachable from live-api on the Docker network.
 */

import { createServer } from 'node:http'
import { evaluateDesiredSide } from '../../src/strategy/liveDesiredSide.ts'
import type { Bar, BuiltinEngine, Timeframe } from '../../src/types.ts'

const PORT = Number(process.env.PORT || 8082)
const HOST = process.env.HOST || '0.0.0.0'
const INTERNAL_KEY = (process.env.LIVE_SIGNAL_INTERNAL_KEY || '').trim()

interface EvalBody {
  bars?: Bar[]
  engine?: BuiltinEngine
  builtinParams?: Record<string, unknown>
  chartTimeframe?: Timeframe
  initialCapital?: number
}

function readJson(req: import('node:http').IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8')
        resolve(raw ? JSON.parse(raw) : {})
      } catch (err) {
        reject(err)
      }
    })
    req.on('error', reject)
  })
}

function send(
  res: import('node:http').ServerResponse,
  status: number,
  body: unknown,
) {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
  })
  res.end(payload)
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)

  if (req.method === 'GET' && url.pathname === '/health') {
    send(res, 200, { status: 'ok', service: 'live-signal' })
    return
  }

  if (req.method === 'POST' && url.pathname === '/evaluate') {
    if (INTERNAL_KEY) {
      const key = String(req.headers['x-internal-key'] || '')
      if (key !== INTERNAL_KEY) {
        send(res, 401, { error: 'unauthorized' })
        return
      }
    }
    try {
      const body = (await readJson(req)) as EvalBody
      if (!Array.isArray(body.bars) || !body.bars.length) {
        send(res, 400, { error: 'bars required' })
        return
      }
      if (body.engine !== 'builder' && body.engine !== 'rci_dca') {
        send(res, 400, { error: 'engine must be builder or rci_dca' })
        return
      }
      const desired = evaluateDesiredSide({
        bars: body.bars,
        engine: body.engine,
        builtinParams: body.builtinParams,
        chartTimeframe: body.chartTimeframe,
        initialCapital: body.initialCapital,
      })
      send(res, 200, { desired })
    } catch (err) {
      send(res, 500, {
        error: err instanceof Error ? err.message : String(err),
      })
    }
    return
  }

  send(res, 404, { error: 'not found' })
})

server.listen(PORT, HOST, () => {
  console.log(`veloz-live-signal listening on ${HOST}:${PORT}`)
})
