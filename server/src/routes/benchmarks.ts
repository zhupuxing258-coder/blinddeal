import type { Express } from 'express'
import type { Desk } from '../desk.js'
import { inputs } from '../protocol.js'
import { route, type Current } from './auth.js'

export function benchmarkRoutes(app: Express, desk: Desk, current: Current) {
  const { mode } = desk.config
  app.get('/api/benchmarks/summary', (_req, res) => {
    res.json({ mode, k: 5, cohorts: desk.ledger.summary() })
  })
  app.post('/api/benchmarks/submit', route(async (req, res) => {
    const result = await desk.call(current(req), 'submit-benchmark', inputs['submit-benchmark'].parse(req.body))
    if (result.status === 'collecting') return res.json({ mode, ...result })
    const tip = result.percentile < 50 ? 'Use the market band to discuss pay for comparable responsibilities.'
      : 'Document your impact and compare the full package before making a counteroffer.'
    res.json({ mode, ...result, tip })
  }))
}
