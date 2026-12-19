import { afterEach, beforeEach, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import type { Server } from 'node:http'
import { createApp } from '../app.js'
import { loadConfig } from '../config.js'
import { claimsDigest } from '../engine/negotiate.js'
import { didHash } from '../protocol.js'

let dir: string, path: string, base: string, server: Server
async function start(mode = 'simulator', webDist?: string) {
  server = createApp({ config: loadConfig({ T3N_MODE: mode }), statePath: path, webDist }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const addr = server.address()
  if (!addr || typeof addr === 'string') throw new Error('No test port')
  base = 'http://127.0.0.1:' + addr.port + '/api'
}
async function stop() {
  server.close()
  await once(server, 'close')
}
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'blinddeal-'))
  path = join(dir, 'state.json')
  await start()
})
afterEach(async () => {
  if (server?.listening) await stop()
  rmSync(dir, { recursive: true, force: true })
})

async function api(route: string, token = '', body?: unknown, status = 200, method = body === undefined ? 'GET' : 'POST') {
  const response = await fetch(base + route, {
    method, headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: 'Bearer ' + token } : {})
    }, body: JSON.stringify(body)
  })
  const text = await response.text()
  expect(text).not.toMatch(/103719\.25|138631\.75|155811\.5|93421\.25|94448\.75|30217\.13|super-private|reserve_value|target_value|secret_terms|must_haves|hard_nos|proof_hash|sealed_bids|annual_usd|privateKey/i)
  expect(response.status, route + ' ' + text.slice(0, 100)).toBe(status)
  return route.endsWith('=md') ? text : JSON.parse(text)
}
const login = () => api('/auth/ephemeral', '', {})
const seller = {
  role: 'seller', reserve_value: 103719.25, target_value: 155811.5, flexibility_weight: .5,
  secret_terms: 'super-private', proof_hash: 'super-private', must_haves: ['super-private']
}
const buyer = { role: 'buyer', reserve_value: 138631.75, target_value: 93421.25, flexibility_weight: .5 }
const create = { title: 'Engineer', template: 'salary', currency: 'USD', unit: 'year' }

it('authenticates, enforces membership and seals through delegated settlement and burn', async () => {
  const a = await login(), b = await login(), stranger = await login()
  expect(a.did).toMatch(/^did:t3n:[a-f0-9]{40}$/)
  expect(a.did).not.toEqual(b.did)
  await api('/rooms', '', create, 401)
  await api('/auth/me', a.token + 'x', undefined, 401)
  const { room } = await api('/rooms', a.token, create, 201)
  expect(room.party_a_did_hash).toBe(didHash(a.did))
  const url = '/rooms/' + room.room_id
  await api(url, b.token, undefined, 404)
  await api(url + '/seal', a.token, { ...seller, actor: 'super-private' }, 400)
  await api(url + '/seal', a.token, seller)
  await api(url + '/negotiate', a.token, {}, 409)
  expect((await api(url + '/seal', b.token, { mandate: buyer })).room.status).toBe('READY')
  await api(url + '/seal', stranger.token, buyer, 404)
  await api(url + '/negotiate', stranger.token, {}, 404)
  const { receipt } = await api(url + '/negotiate', a.token, {})
  expect(receipt).toMatchObject({ outcome: 'MATCHED', agreed_value: 121200, is_delegated: true })
  expect(receipt.claims_digest_sha256).toBe(claimsDigest(receipt))
  expect((await api(url, b.token)).receipt).toEqual(receipt)
  await api(url + '/seal', a.token, seller, 409)
  await api(url + '/mandate', b.token, undefined, 200, 'DELETE')
  expect((await api(url, a.token)).receipt).toEqual(receipt)
  expect((await api('/rooms', stranger.token)).rooms).toEqual([])
  expect((await api('/rooms', a.token)).rooms).toHaveLength(1)
  expect((await api('/auth/me', a.token)).creditsConsumed).toBeGreaterThan(0)
  const metrics = await api('/analytics/traction')
  expect(metrics).toMatchObject({
    uniqueDids: 3, liveSessionDids: 3, roomsCreated: 1, dealsMatched: 1,
    matchRate: 100, totalSealedVolumeUsd: 121200, mode: 'simulator'
  })
  expect(metrics.recentReceipts[0]).toEqual(receipt)
  expect(JSON.stringify(metrics)).not.toContain(a.did)
  expect(readFileSync(path, 'utf8')).not.toMatch(/super-private|103719|138631/)
  await stop()
  await start()
  expect((await api('/analytics/traction')).recentReceipts[0]).toEqual(receipt)
  expect((await api(url, a.token)).receipt).toEqual(receipt)
})

it('prebinds an invitee, consumes both consents after a miss and invalidates old receipts', async () => {
  const a = await login(), b = await login(), c = await login()
  const { room } = await api('/rooms', a.token, { ...create, party_b_did: b.did }, 201)
  const url = '/rooms/' + room.room_id
  await api(url + '/seal', c.token, buyer, 404)
  await api(url + '/seal', a.token, seller)
  await api(url + '/seal', b.token, { ...buyer, reserve_value: 94448.75 })
  const first = (await api(url + '/negotiate', b.token, {})).receipt
  expect(first).toMatchObject({ outcome: 'NO_DEAL', gap_band: 'moderate', round_transcript: [] })
  expect(first).not.toHaveProperty('agreed_value')
  await api(url + '/seal', b.token, buyer)
  expect(await api(url, a.token)).toMatchObject({ room: { party_a_sealed: false, status: 'OPEN' }, receipt: null })
  expect((await api('/analytics/traction')).recentReceipts).toEqual([])
  await api(url + '/negotiate', a.token, {}, 409)
  await api(url + '/seal', a.token, seller)
  await api(url + '/mandate', b.token, undefined, 200, 'DELETE')
  await api(url + '/negotiate', a.token, {}, 409)
  await api(url + '/seal', b.token, buyer)
  const second = (await api(url + '/negotiate', b.token, {})).receipt
  expect(second.seq_no).toBeGreaterThan(first.seq_no)
  expect(second.outcome).toBe('MATCHED')
})

it.each(['senior-ai-offer', 'audit-quote', 'seed-valuation'])('runs %s as a separate house participant', async soloChallengeId => {
  const { token } = await login()
  const { room } = await api('/rooms', token, { soloChallengeId }, 201)
  expect(room.party_b_sealed).toBe(true)
  const url = '/rooms/' + room.room_id
  await api(url + '/seal', token, { ...seller, reserve_value: 1 })
  const result = await api(url + '/negotiate', token, {})
  expect(result.receipt.outcome).toBe('MATCHED')
  expect(result.shareCard.text).toContain('@terminal3io')
  expect((await api('/analytics/traction')).uniqueDids).toBe(1)
})

it('separates demo cohorts and receipts from counted activity and exports both formats', async () => {
  expect(await api('/health')).toMatchObject({ status: 'ok', mode: 'simulator', environment: 'testnet' })
  expect((await api('/templates')).soloChallenges).toHaveLength(3)
  const proof = await api('/analytics/export?format=json')
  expect(proof).toMatchObject({ uniqueDids: 0, seedDemoCount: 21, totalExecutions: 0, benchmarkEntries: 0 })
  expect(proof.showcaseReceipts).toHaveLength(3)
  expect((await api('/benchmarks/summary')).cohorts).toHaveLength(3)
  const sample = { category: 'rate', role: 'Designer', region: ' eu ', annual_usd: 30217.13 }
  const users = await Promise.all(Array.from({ length: 5 }, login))
  for (const user of users.slice(0, 4))
    expect((await api('/benchmarks/submit', user.token, sample)).status).toBe('collecting')
  await api('/benchmarks/submit', users[0].token, { ...sample, annual_usd: 100 }, 409)
  expect((await api('/benchmarks/summary')).cohorts).toHaveLength(3)
  expect(await api('/benchmarks/submit', users[4].token, { ...sample, region: 'EU' }))
    .toMatchObject({ status: 'ready', band: '25000-50000', percentile: 50 })
  await api('/benchmarks/submit', users[0].token, sample)
  expect((await api('/analytics/traction')).benchmarkEntries).toBe(5)
  expect((await api('/benchmarks/summary')).cohorts).toHaveLength(4)
  expect(await api('/analytics/export?format=md')).toMatch(/DoraHacks.*Traction Proof/i)
  await api('/analytics/export?format=xml', '', undefined, 400)
})

it('verifies demo OTP once and accepts the session header', async () => {
  const email = 'test@example.org'
  const challenge = await api('/auth/email/start', '', { email })
  expect(challenge.mode).toBe('simulator')
  const verify = { email, code: challenge.demoCode, challengeId: challenge.challengeId }
  await api('/auth/email/verify', '', { ...verify, code: '111111' }, 401)
  const user = await api('/auth/email/verify', '', verify)
  await api('/auth/email/verify', '', verify, 401)
  const me = await fetch(base + '/auth/me', { headers: { 'x-session-token': user.token } })
  expect(await me.json()).toMatchObject({ did: user.did })
})

it('serves production assets and SPA routes without swallowing API errors', async () => {
  await stop()
  const dist = join(dir, 'public')
  mkdirSync(dist)
  writeFileSync(join(dist, 'index.html'), '<main>Desk</main>')
  writeFileSync(join(dist, 'asset.js'), 'export {}')
  await start('simulator', dist)
  const root = base.slice(0, -4)
  expect(await (await fetch(root + '/rooms/example')).text()).toBe('<main>Desk</main>')
  expect(await (await fetch(root + '/asset.js')).text()).toBe('export {}')
  await api('/missing', '', undefined, 404)
  const broken = await fetch(base + '/rooms', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: '{"secret_terms":"super-private"'
  })
  expect(broken.status).toBe(400)
  expect(await broken.text()).not.toContain('super-private')
})

it('fails closed when live mode has no tenant configuration', async () => {
  await stop()
  path = join(dir, 'live.json')
  await start('live')
  expect((await api('/health')).mode).toBe('live')
  await api('/auth/ephemeral', '', {}, 503)
  expect(await api('/analytics/traction')).toMatchObject({ mode: 'live', seedDemoCount: 0, totalCreditsConsumed: null })
})

it('only permits one concurrent settlement and serves a fresh house consent after a miss', async () => {
  const { token } = await login()
  const { room } = await api('/rooms', token, { soloChallengeId: 'audit-quote' }, 201)
  const url = '/rooms/' + room.room_id
  await api(url + '/seal', token, seller)
  expect((await api(url + '/negotiate', token, {})).receipt.outcome).toBe('NO_DEAL')
  await api(url + '/seal', token, { ...seller, reserve_value: 15000 })
  expect((await api(url, token)).room.status).toBe('READY')
  const responses = await Promise.all([1, 2].map(() => fetch(base + url + '/negotiate', {
    method: 'POST', headers: { authorization: 'Bearer ' + token }
  })))
  expect(responses.map(r => r.status).sort()).toEqual([200, 409])
  expect((await api('/analytics/traction')).dealsMatched).toBe(1)
})
