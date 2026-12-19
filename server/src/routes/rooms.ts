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
  function callRoom<K extends 'get-room-status' | 'seal-mandate' | 'negotiate-room' | 'burn-mandate'>(
    user: Parameters<Desk['call']>[0], fn: K, room_id: string, input: Record<string, unknown>
  ) {
    if (desk.isArenaRoom(room_id)) {
      const result = desk.arena.execute(fn, input, fn === 'negotiate-room'
        ? { did: user.did, actor: desk.agentDid, grants: ['negotiate-room', 'get-room-status'] } : { did: user.did })
      user.executions++
      return Promise.resolve(result)
    }
    return desk.call(user, fn, input)
  }
  function extra(r: Receipt) {
    const text = 'BlindDeal ' + (mode === 'live' ? 'Testnet' : 'simulator') + ' · ' + r.outcome +
      ' · Receipt ' + r.claims_digest_sha256 + ' @terminal3io'
    return { commentary: commentary(r), shareCard: { text, url: 'https://twitter.com/intent/tweet?text=' + encodeURIComponent(text) } }
  }
  app.get('/api/templates', (_req, res) => {
    res.json({ mode, templates, soloChallenges: challenges.map(c => ({ ...c, currency: 'USD', role: 'seller', available: true })) })
  })
  app.post('/api/rooms', route(async (req, res) => {
    const user = current(req)
    const data = create.parse(req.body)
    const room_id = randomUUID()
    let room
    if ('soloChallengeId' in data) {
      const arena = simulation ?? desk.arena
      const before = arena.activity(user.did)
      room = arena.createChallenge(data.soloChallengeId, room_id, user.did)
      user.credits += arena.activity(user.did).credits - before.credits
      user.executions++
    } else room = await desk.call(user, 'create-room', { ...data, room_id })
    res.status(201).json({ mode, room, inviteUrl: publicBaseUrl + '/rooms/' + room_id })
  }))
  app.get('/api/rooms', route(async (req, res) => {
    const did = current(req).did
    const primary = desk.ledger.list(did)
    if (mode !== 'live') return res.json({ mode, ...primary })
    const extraArena = desk.arena.list(did)
    const seen = new Set(primary.rooms.map(r => r.room_id))
    const mergedRooms = [...primary.rooms, ...extraArena.rooms.filter(r => !seen.has(r.room_id))]
    res.json({ mode, rooms: mergedRooms, showcase: primary.showcase.length ? primary.showcase : extraArena.showcase })
  }))
  const path = '/api/rooms/:roomId'
  app.get(path, route(async (req, res) => {
    const id = roomId.parse(req.params.roomId)
    const view = await callRoom(current(req), 'get-room-status', id, { room_id: id })
    res.json({ mode, ...view, ...(view.receipt ? extra(view.receipt) : {}) })
  }))
  app.post(path + '/seal', route(async (req, res) => {
    const user = current(req)
    const id = roomId.parse(req.params.roomId)
    const body = seal.parse(req.body)
    const room = await callRoom(user, 'seal-mandate', id, {
      room_id: id,
      mandate: 'mandate' in body ? body.mandate : body
    })
    res.json({ mode, room })
  }))
  app.post(path + '/negotiate', route(async (req, res) => {
    const user = current(req)
    const id = roomId.parse(req.params.roomId)
    empty.parse(req.body ?? {})
    const receipt = await callRoom(user, 'negotiate-room', id, { room_id: id })
    res.json({ mode, receipt, ...extra(receipt) })
  }))
  app.delete(path + '/mandate', route(async (req, res) => {
    const user = current(req)
    const id = roomId.parse(req.params.roomId)
    empty.parse(req.body ?? {})
    const room = await callRoom(user, 'burn-mandate', id, { room_id: id })
    res.json({ mode, room })
  }))
}
