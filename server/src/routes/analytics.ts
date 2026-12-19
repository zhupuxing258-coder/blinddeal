import type { Express } from 'express'
import { z } from 'zod'
import type { Desk } from '../desk.js'
import { route } from './auth.js'

export function analyticsRoutes(app: Express, desk: Desk) {
  app.get('/api/analytics/traction', route(async (_req, res) => res.json(await desk.analytics())))
  app.get('/api/analytics/export', route(async (req, res) => {
    const { format } = z.object({ format: z.enum(['json', 'md']).default('json') }).strict().parse(req.query)
    const data = await desk.analytics()
    const generatedAt = new Date().toISOString()
    const title = 'BlindDeal — DoraHacks Traction Proof'
    const notes = 'Counts include successful app calls only. Demo receipts and seeded observations are excluded. ' +
      'Each visitor DID represents an identity. One person can create several. USD volume sums agreed USD prices.'
    res.attachment('blinddeal-traction.' + format)
    if (format === 'json') return res.json({ title, generatedAt, notes, ...data })
    const rows = [
      '# ' + title, '', generatedAt + ' · ' + data.mode + ' · ' + data.contractName, '',
      '| Metric | Value |', '| --- | ---: |', '| Visitor DIDs | ' + data.uniqueDids + ' |',
      '| Executions | ' + data.totalExecutions + ' |', '| Credits | ' + (data.totalCreditsConsumed ?? 'unavailable') + ' |',
      '| Rooms | ' + data.roomsCreated + ' |', '| Matches | ' + data.dealsMatched + ' |',
      '| Match rate | ' + data.matchRate + '% |', '| Matched USD | ' + data.totalSealedVolumeUsd + ' |',
      '| Benchmark entries | ' + data.benchmarkEntries + ' |', '| Excluded demo records | ' + data.seedDemoCount + ' |',
      '', notes, '', data.creditSource, '', '## Recent receipts', '',
      '~~~json', JSON.stringify(data.recentReceipts, null, 2), '~~~', '', '## Daily activity', '',
      '~~~json', JSON.stringify(data.dailySeries, null, 2), '~~~',
    ]
    res.type('text/markdown').send(rows.join('\n'))
  }))
}
