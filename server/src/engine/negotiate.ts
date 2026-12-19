import {
  ApiError, hints, mandateSchema, normalize, roomId, sha256,
  type Execution, type Mandate, type Output, type Receipt, type Room, type Round
} from '../protocol.js'

const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n))

// Inputs are positive finite f64s, so their bit patterns are ordered as unsigned integers.
function adjacent(value: number, delta: bigint) {
  const bytes = Buffer.allocUnsafe(8)
  bytes.writeDoubleBE(value)
  bytes.writeBigUInt64BE(bytes.readBigUInt64BE() + delta)
  return bytes.readDoubleBE()
}

export function settlement(lo: number, hi: number, alpha: number, beta: number): number {
  if (lo === hi) return lo
  const first = adjacent(lo, 1n), last = adjacent(hi, -1n)
  if (first > last) throw new ApiError(409, 'Insufficient settlement precision')
  alpha = clamp(alpha, .1, .9)
  beta = clamp(beta, .1, .9)
  const raw = lo + beta / (alpha + beta) * (hi - lo)
  const step = raw >= 10000 ? 100 : raw >= 500 ? 10 : 1
  for (const [grid, scale] of [[100, 1], [10, 1], [1, 1], [1, 10], [1, 100]] as const) {
    if (grid > step) continue
    const min = Math.ceil(first * scale / grid), max = Math.floor(last * scale / grid)
    if (min <= max) {
      const value = clamp(Math.round(raw * scale / grid), min, max) * grid / scale
      if (lo < value && value < hi) return value
    }
  }
  return clamp(raw, first, last)
}

export function fairness(value: number, a: number, b: number) {
  if (a === b) return value === a ? 100 : 0
  const f = clamp((value - Math.min(a, b)) / Math.abs(a - b), 0, 1)
  return Math.round(40 * Math.min(f, 1 - f)) * 5
}

function transcript(s: number, b: number, agreed: number): Round[] {
  const signal = (r: number) => r > 1.1 ? 'above' : r < .9 ? 'below' : 'near'
  const seller = s / agreed * 1.05, buyer = b / agreed * .95
  return [
    { round: 1, phase: 'opening', seller_signal: signal(seller), buyer_signal: signal(buyer) },
    { round: 2, phase: 'concession', seller_signal: signal((seller + 1) * .5), buyer_signal: signal((buyer + 1) * .5) },
    { round: 3, phase: 'locked', seller_signal: 'locked', buyer_signal: 'locked' },
  ]
}

// serde_json 1.0.157 uses zmij's fixed f64 notation for exponents -5 through 15.
function rustFloat(n: number) {
  if (n < 1e-5 || n >= 1e16) return n.toExponential()
  return Number.isInteger(n) ? String(n) + '.0' : String(n)
}

export function claimsDigest(r: Receipt) {
  const amount = r.outcome === 'MATCHED' ? rustFloat(r.agreed_value) : 'null'
  const q = JSON.stringify
  return sha256('{"room_id":' + q(r.room_id) + ',"outcome":' + q(r.outcome) +
    ',"agreed_value":' + amount + ',"party_a_hash":' + q(r.party_a_did_hash) +
    ',"party_b_hash":' + q(r.party_b_did_hash) + ',"timestamp":' + r.cluster_timestamp +
    ',"seq_no":' + r.seq_no + '}')
}

export function negotiate(room: Room, a: Mandate, b: Mandate, execution: Execution): Receipt {
  roomId.parse(room.room_id)
  a = mandateSchema.parse(a)
  b = mandateSchema.parse(b)
  if (room.party_b_did_hash === null || room.party_a_did_hash === room.party_b_did_hash)
    throw new ApiError(409, 'Two distinct participants required')
  if (a.role === b.role) throw new ApiError(409, 'Opposite roles required')
  const [seller, buyer] = a.role === 'seller' ? [a, b] : [b, a]
  const conflicts = new Set<string>()
  for (const [left, right] of [[seller, buyer], [buyer, seller]] as const) {
    const blocked = new Set(left.hard_nos.map(normalize))
    for (const term of right.must_haves.map(normalize)) if (blocked.has(term)) conflicts.add(term)
  }
  const base = {
    room_id: room.room_id, party_a_did_hash: room.party_a_did_hash,
    party_b_did_hash: room.party_b_did_hash, round_transcript: [], claims_digest_sha256: '', ...execution
  }
  const floor = seller.reserve_value, ceiling = buyer.reserve_value
  let receipt: Receipt
  if (conflicts.size) {
    receipt = {
      ...base, outcome: 'NO_DEAL', reason_code: 'TERMS_CONFLICT',
      conflict_count: conflicts.size, coaching_hint: hints.conflict
    }
  } else if (floor > ceiling) {
    const ratio = (floor - ceiling) / Math.max(floor, 1)
    const gap_band = ratio <= .08 ? 'close' : ratio <= .20 ? 'moderate' : 'wide'
    receipt = { ...base, outcome: 'NO_DEAL', reason_code: 'NO_OVERLAP', gap_band, coaching_hint: hints[gap_band] }
  } else {
    const value = settlement(floor, ceiling, seller.flexibility_weight, buyer.flexibility_weight)
    receipt = {
      ...base, outcome: 'MATCHED', agreed_value: value, agreed_terms: { currency: room.currency, unit: room.unit },
      fairness_index: fairness(value, seller.target_value, buyer.target_value),
      round_transcript: transcript(seller.target_value, buyer.target_value, value)
    }
  }
  receipt.claims_digest_sha256 = claimsDigest(receipt)
  return receipt
}

export function commentary(receipt: Receipt) {
  return receipt.outcome === 'NO_DEAL' ? [receipt.coaching_hint] : [
    'Both agents submitted their opening positions privately.',
    'The agents narrowed their positions without sharing either limit.',
    'Both mandates allow the agreed price. Review the remaining terms together.',
  ]
}

function medianBand(value: number) {
  let lower = 0
  for (const upper of [25, 50, 75, 100, 150, 200, 300, 500, 1000, 5000, 10000, 25000, 50000, 75000,
    100000, 125000, 150000, 200000, 250000, 350000, 500000, 1000000]) {
    if (value < upper) return lower + '-' + upper
    lower = upper
  }
  return lower + '+'
}
export type BenchmarkEntry = { did_hash: string, annual_usd: number }
export function recordBenchmark(pool: BenchmarkEntry[], did_hash: string, annual_usd: number): Output<'submit-benchmark'> {
  if (!did_hash || !Number.isFinite(annual_usd) || annual_usd <= 0) throw new ApiError(400, 'Invalid entry')
  const seen = new Set<string>()
  for (const entry of pool) {
    if (!entry.did_hash || !Number.isFinite(entry.annual_usd) || entry.annual_usd <= 0 || seen.has(entry.did_hash))
      throw new Error('Invalid benchmark pool')
    if (entry.did_hash === did_hash && entry.annual_usd !== annual_usd)
      throw new ApiError(409, 'Benchmark already recorded')
    seen.add(entry.did_hash)
  }
  if (!seen.has(did_hash)) pool.push({ did_hash, annual_usd })
  const n = pool.length
  if (n < 5) return { status: 'collecting' }
  const values = pool.map(e => e.annual_usd).sort((a, b) => a - b)
  const below = values.filter(v => v < annual_usd).length
  const through = values.filter(v => v <= annual_usd).length
  const low = values[Math.floor((n - 1) / 2)]!, high = values[Math.floor(n / 2)]!
  return { status: 'ready', percentile: Math.round(50 * (below + through) / n), band: medianBand(low + (high - low) / 2) }
}
