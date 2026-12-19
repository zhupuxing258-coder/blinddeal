import { randomUUID } from 'node:crypto'
import type { Express } from 'express'
import { z } from 'zod'
import { ApiError, inputs, mandateSchema, roomId, type Receipt } from '../protocol.js'
import { commentary } from '../engine/negotiate.js'
import { challenges, templates } from '../t3n/catalog.js'
import { EnclaveSimulator } from '../t3n/simulator.js'
import type { Desk } from '../desk.js'
import { route, type Current } from './auth.js'

const empty = z.object({}).strict()
const create = z.union([
  inputs['create-room'].omit({ room_id: true }),
  z.object({ soloChallengeId: z.enum(['senior-ai-offer', 'audit-quote', 'seed-valuation']) }).strict(),
])
const seal = z.union([mandateSchema, z.object({ mandate: mandateSchema }).strict()])
export function roomRoutes(app: Express, desk: Desk, current: Current) {
  const { mode, publicBaseUrl } = desk.config
  const simulation = desk.ledger instanceof EnclaveSimulator ? desk.ledger : undefined
  function extra(r: Receipt) {
    const text = 'BlindDeal ' + (mode === 'live' ? 'Testnet' : 'simulator') + ' · ' + r.outcome +
      ' · Receipt ' + r.claims_digest_sha256 + ' @terminal3io'
    return { commentary: commentary(r), shareCard: { text, url: 'https://twitter.com/intent/tweet?text=' + encodeURIComponent(text) } }
  }
  app.get('/api/templates', (_req, res) => {
    res.json({ mode, templates, soloChallenges: challenges.map(c => ({ ...c, currency: 'USD', role: 'seller', available: !!simulation })) })
  })
  app.post('/api/rooms', route(async (req, res) => {
    const user = current(req)
    const data = create.parse(req.body)
    const room_id = randomUUID()
    let room
    if ('soloChallengeId' in data) {
      if (!simulation) throw new ApiError(409, 'House challenges require simulator mode')
      const before = simulation.activity(user.did)
      room = simulation.createChallenge(data.soloChallengeId, room_id, user.did)
      user.credits += simulation.activity(user.did).credits - before.credits
      user.executions++
    } else room = await desk.call(user, 'create-room', { ...data, room_id })
    res.status(201).json({ mode, room, inviteUrl: publicBaseUrl + '/rooms/' + room_id })
  }))
  app.get('/api/rooms', route(async (req, res) => {
    res.json({ mode, ...desk.ledger.list(current(req).did) })
  }))
  const path = '/api/rooms/:roomId'
  app.get(path, route(async (req, res) => {
    const view = await desk.call(current(req), 'get-room-status', { room_id: roomId.parse(req.params.roomId) })
    res.json({ mode, ...view, ...(view.receipt ? extra(view.receipt) : {}) })
  }))
  app.post(path + '/seal', route(async (req, res) => {
    const user = current(req)
    const body = seal.parse(req.body)
    const room = await desk.call(user, 'seal-mandate', {
      room_id: roomId.parse(req.params.roomId),
      mandate: 'mandate' in body ? body.mandate : body
    })
    res.json({ mode, room })
  }))
  app.post(path + '/negotiate', route(async (req, res) => {
    const user = current(req)
    empty.parse(req.body ?? {})
    const receipt = await desk.call(user, 'negotiate-room', { room_id: roomId.parse(req.params.roomId) })
    res.json({ mode, receipt, ...extra(receipt) })
  }))
  app.delete(path + '/mandate', route(async (req, res) => {
    const user = current(req)
    empty.parse(req.body ?? {})
    const room = await desk.call(user, 'burn-mandate', { room_id: roomId.parse(req.params.roomId) })
    res.json({ mode, room })
  }))
}
