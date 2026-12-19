import { existsSync } from 'node:fs'
import { join } from 'node:path'
import express, { type ErrorRequestHandler } from 'express'
import cors from 'cors'
import { ZodError } from 'zod'
import { ApiError } from './protocol.js'
import { loadConfig, root, type Config } from './config.js'
import { Desk } from './desk.js'
import { authRoutes } from './routes/auth.js'
import { roomRoutes } from './routes/rooms.js'
import { analyticsRoutes } from './routes/analytics.js'
import { benchmarkRoutes } from './routes/benchmarks.js'

export function createApp(options: { config?: Config, statePath?: string, webDist?: string } = {}) {
  const config = options.config ?? loadConfig()
  const desk = new Desk(config, options.statePath ?? config.statePath)
  const app = express()
  const { mode, environment, contractVersion, wasmCompiled, wasmSha256 } = config
  app.disable('x-powered-by')
  app.set('query parser', 'simple')
  app.use('/api', cors({ origin: new URL(config.publicBaseUrl).origin }), (_req, res, next) => {
    res.set('Cache-Control', 'no-store')
    next()
  }, express.json({ limit: '64kb', strict: true }))
  app.get('/api/health', (_req, res) => res.json({
    status: 'ok', mode, environment,
    contractName: mode === 'simulator' ? 'z:simulator:blinddeal' : config.contractName,
    contractVersion, wasmCompiled, wasmSha256
  }))
  const current = authRoutes(app, desk)
  roomRoutes(app, desk, current)
  benchmarkRoutes(app, desk, current)
  analyticsRoutes(app, desk)
  app.use('/api', (_req, res) => { res.status(404).json({ mode, error: 'Unknown endpoint' }) })
  const dist = options.webDist ?? join(root, 'web', 'dist')
  const index = join(dist, 'index.html')
  if (existsSync(index)) {
    app.use(express.static(dist))
    app.get('*', (_req, res) => res.sendFile(index))
  }
  app.use((_req, res) => { res.status(404).json({ mode, error: 'Not found' }) })
  const errors: ErrorRequestHandler = (err, _req, res, _next) => {
    if (err instanceof ApiError) return res.status(err.status).json({ mode, error: err.message })
    if (err instanceof ZodError || err instanceof URIError || err?.status === 400)
      return res.status(400).json({ mode, error: 'Invalid request' })
    if (err?.status === 413 || err?.status === 415)
      return res.status(err.status).json({ mode, error: 'Unsupported request body' })
    if (/InsufficientCredit/i.test(String(err?.message ?? '')))
      return res.status(402).json({
        mode,
        error: 'This DID needs T3N Testnet credits. Sign in with a funded T3N Developer Key (Manage identity) or try a 30-sec Solo House Challenge.'
      })
    res.status(mode === 'live' ? 502 : 500).json({ mode, error: 'Request failed' })
  }
  app.use(errors)
  return app
}
