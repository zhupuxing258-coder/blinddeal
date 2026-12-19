import { expect, it } from 'vitest'
import { claimsDigest, negotiate, recordBenchmark, settlement, type BenchmarkEntry } from '../engine/negotiate.js'
import { inputs, type Room } from '../protocol.js'

const room: Room = {
  room_id: 'case-1', title: 'Offer', template: 'salary', currency: 'USD', unit: 'year',
  party_a_did_hash: 'a', party_b_did_hash: 'b', party_a_sealed: true, party_b_sealed: true,
  status: 'READY', round_count: 0, created_at: 100, expires_at: null,
}
const execution = {
  cluster_timestamp: 123, seq_no: 9, contract_id: 7,
  executor_did_hash: 'agent', is_delegated: true
}
function bid(role: 'buyer' | 'seller', value: number, target = value) {
  return {
    role, reserve_value: value, target_value: target, flexibility_weight: 0.5,
    equity_or_bonus_min: 3417.25, timeline_days: 312, must_haves: ['PRIVATE REQUIREMENT'],
    hard_nos: ['PRIVATE EXCLUSION'], proof_hash: 'private-proof', secret_terms: 'sealed notes'
  }
}

it.each([
  [12000, 'a807f88121c90860e4d82411b998e96bcb84f826d3a8a690149c3d7ba036c048'],
  [9700, '720776671859bddd38c5f16cb77761fb8bdef21adaecb6bcbd517d507cfd5353'],
] as const)('matches engine.rs claims for ceiling %i', (ceiling, digest) => {
  const r = negotiate(room, bid('seller', 10000), bid('buyer', ceiling), execution)
  expect(r.claims_digest_sha256).toBe(digest)
  expect(claimsDigest({ ...r, seq_no: 10 })).not.toBe(digest)
})

it.each([
  [10000, 12000, .5, .5, 11000], [10000, 12000, .25, .75, 11500], [10000, 12000, 1, .01, 10200],
  [499, 550, .5, .5, 520], [110, 121, .5, .5, 116], [10000, 10100, .5, .5, 10050], [777.25, 777.25, .5, .5, 777.25],
])('uses the Rust Nash grid %j %j %j %j', (lo, hi, a, b, want) => {
  expect(settlement(lo, hi, a, b)).toBe(want)
})

it('never rounds to distinct endpoints, including machine precision', () => {
  expect(() => settlement(1, 1 + Number.EPSILON, .1, .9)).toThrow()
  for (const [lo, hi] of [[10123.25, 10123.75], [10100, 10101], [10099, 10100], [700.05, 700.06],
  [.001, .002], [1, 1 + 2 * Number.EPSILON], [1e307, 2e307]] as const) {
    const amount = settlement(lo, hi, .9, .1)
    expect(amount).toBeGreaterThan(lo)
    expect(amount).toBeLessThan(hi)
  }
})

it('redacts anchors, terms and slack independent of party order', () => {
  const s = bid('seller', 103719.25, 155811.5), b = bid('buyer', 138631.75, 93421.25)
  const r = negotiate(room, s, b, execution)
  expect(r).toEqual(negotiate(room, b, s, execution))
  expect(r).toMatchObject({
    outcome: 'MATCHED', agreed_value: 121200, fairness_index: 90,
    round_transcript: ['opening', 'concession', 'locked'].map((phase, i) => ({
      phase, round: i + 1, seller_signal: i === 2 ? 'locked' : 'above', buyer_signal: i === 2 ? 'locked' : 'below',
    }))
  })
  expect(JSON.stringify(r)).not.toMatch(/103719|138631|155811|93421|PRIVATE|proof|notes|3417/)
  expect(() => negotiate(room, s, s, execution)).toThrow()
})

it('conflicts take precedence and deduplicate in both directions', () => {
  const s = { ...bid('seller', 17083.25), hard_nos: ['  ON-Site ', 'on-site'], must_haves: ['équity '] }
  const b = { ...bid('buyer', 13047.75), hard_nos: [' ÉQUITY'], must_haves: ['On-site'] }
  const r = negotiate(room, s, b, execution)
  expect(r).toMatchObject({ outcome: 'NO_DEAL', reason_code: 'TERMS_CONFLICT', conflict_count: 2, round_transcript: [] })
  expect(JSON.stringify(r)).not.toMatch(/gap_band|on-site|équity|17083|13047|4035/i)
})

it.each([[92000, 'close'], [91999, 'moderate'], [80000, 'moderate'], [79999, 'wide']] as const)(
  'buckets %i without exposing price', (hi, band) => {
    const r = negotiate(room, bid('seller', 100000), bid('buyer', hi), execution)
    expect(r).toMatchObject({ outcome: 'NO_DEAL', reason_code: 'NO_OVERLAP', gap_band: band, round_transcript: [] })
    expect(r).not.toHaveProperty('agreed_value')
    expect(r).not.toHaveProperty('fairness_index')
  })

it('counts distinct immutable observations, ties use mid-rank', () => {
  const pool: BenchmarkEntry[] = []
  for (let i = 1; i <= 4; i++) for (let j = 0; j < 2; j++)
    expect(recordBenchmark(pool, 'did-' + i, 30123 * i)).toEqual({ status: 'collecting' })
  expect(() => recordBenchmark(pool, 'did-1', 999)).toThrow()
  expect(recordBenchmark(pool, 'did-5', 90369)).toEqual({ status: 'ready', percentile: 60, band: '75000-100000' })
  expect(pool).toHaveLength(5)
})

it('enforces serde strictness, UTF-8 byte limits and role constraints', () => {
  const schema = inputs['seal-mandate']
  const mandate = bid('seller', 500)
  for (const patch of [{ target_value: 499 }, { timeline_days: 0 }, { flexibility_weight: Infinity },
  { proof_hash: '界'.repeat(86) }, { must_haves: [' '] }, { unexpected: 1 }])
    expect(schema.safeParse({ room_id: 'r', mandate: { ...mandate, ...patch } }).success).toBe(false)
  expect(schema.safeParse({ room_id: 'r', mandate, subject: 'forged' }).success).toBe(false)
})
