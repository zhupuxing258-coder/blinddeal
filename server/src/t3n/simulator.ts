import { claimsDigest, negotiate, recordBenchmark, type BenchmarkEntry } from '../engine/negotiate.js'
import {
  ApiError, cohortKey, didHash, now, outputs, parseInput, sha256,
  type Action, type Mandate, type Output, type Room
} from '../protocol.js'
import { emptyLedger, Ledger, roomKey, track, type LedgerState } from './ledger.js'
import { challenges, type ChallengeId } from './catalog.js'

type State = LedgerState & {
  sealed_bids: Record<string, Mandate>, benchmarks: Record<string, BenchmarkEntry[]>,
  house: Record<string, ChallengeId>,
}
type Caller = { did: string, actor?: string, grants?: readonly string[] }
const prices: Record<Action, number> = {
  'create-room': 2, 'seal-mandate': 3, 'burn-mandate': 1, 'negotiate-room': 5, 'get-room-status': 1, 'submit-benchmark': 2,
}
const localDid = (name: string) => 'did:t3n:' + sha256('blinddeal:' + name).slice(0, 40)
export const simulatorAgent = localDid('negotiator')
const houseDid = (id: ChallengeId) => localDid('house:' + id)
const contractId = 1
const houseLimits = {
  'senior-ai-offer': [238500, 180000, .55],
  'audit-quote': [36800, 24500, .4],
  'seed-valuation': [14500000, 9800000, .65],
} as const
function houseBid(id: ChallengeId): Mandate {
  const [reserve_value, target_value, flexibility_weight] = houseLimits[id]
  return {
    role: 'buyer', reserve_value, target_value, flexibility_weight,
    must_haves: [], hard_nos: [], secret_terms: 'House mandate for ' + id
  }
}
function initialState(): State {
  const state: State = { ...emptyLedger('simulator'), sealed_bids: {}, benchmarks: {}, house: {} }
  const samples = [
    ['salary:ai engineer:us', [148000, 175000, 192000, 205000, 220000, 251000]],
    ['salary:software engineer:us', [105000, 122000, 142000, 149000, 170000, 195000]],
    ['rate:smart contract auditor:global', [85, 110, 135, 155, 180, 210]],
  ] as const
  for (const [key, values] of samples) {
    const pool: BenchmarkEntry[] = []
    for (const amount of values) {
      const result = recordBenchmark(pool, sha256('demo:' + key + ':' + pool.length), amount)
      if (result.status === 'ready') state.bands[key] = result.band
    }
    state.benchmarks[key] = pool
    state.seedCohorts.push(key)
    state.seedEntries += pool.length
  }
  challenges.forEach(({ id, title, template, unit }, i) => {
    const room: Room = {
      room_id: 'showcase-' + id, title, template, currency: 'USD', unit,
      party_a_did_hash: sha256(id + '-a'), party_b_did_hash: sha256(id + '-b'),
      party_a_sealed: true, party_b_sealed: true, status: 'READY', round_count: 0, created_at: 1767225600, expires_at: null
    }
    const value = [185000, 28000, 11800000][i]!
    state.showcase.push(negotiate(room, {
      role: 'seller', reserve_value: value, target_value: value * 1.3,
      flexibility_weight: .5, must_haves: [], hard_nos: []
    }, houseBid(id), {
      contract_id: contractId,
      seq_no: i + 1, cluster_timestamp: room.created_at + i * 86400, executor_did_hash: didHash(simulatorAgent), is_delegated: true
    }))
  })
  state.seq = state.showcase.length
  return state
}

export class EnclaveSimulator extends Ledger<State> {
  constructor(path: string) { super(path, initialState()) }

  hasRoom(room_id: string): boolean {
    return this.transact(s => Boolean(s.rooms[roomKey(room_id)]))
  }

  createChallenge(id: ChallengeId, room_id: string, did: string): Room {
    const { title, template, unit } = challenges.find(c => c.id === id)!
    const house = houseDid(id)
    return this.transact(s => {
      this.dispatch(s, 'create-room', { room_id, title, template, unit, currency: 'USD', party_b_did: house }, { did })
      s.house[roomKey(room_id)] = id
      return this.dispatch(s, 'seal-mandate', { room_id, mandate: houseBid(id) }, { did: house })
    })
  }

  execute<K extends Action>(fn: K, value: unknown, caller: Caller): Output<K> {
    return this.transact(s => this.dispatch(s, fn, value, caller))
  }

  private dispatch<K extends Action>(s: State, fn: K, value: unknown, caller: Caller): Output<K> {
    const subject = didHash(caller.did), actor = didHash(caller.actor ?? caller.did)
    const delegated = actor !== subject
    if (delegated) {
      if (fn !== 'get-room-status' && fn !== 'negotiate-room') throw new ApiError(403, 'Direct owner call required')
      if (!caller.grants?.some(g => g === '*' || g === fn)) throw new ApiError(403, 'Missing grant')
    }
    const req = parseInput(fn, value)
    const timestamp = now()
    const finish = (result: unknown) => {
      const parsed = outputs[fn].parse(result)
      track(s, fn, subject, actor, prices[fn], timestamp, 'outcome' in parsed ? parsed : undefined)
      return parsed as Output<K>
    }
    if ('annual_usd' in req) {
      const key = cohortKey(req)
      const pool = s.benchmarks[key] ??= []
      const result = recordBenchmark(pool, subject, req.annual_usd)
      if (result.status === 'ready') s.bands[key] = result.band
      s.submissions[key + ':' + subject] = true
      return finish(result)
    }
    const key = roomKey(req.room_id)
    if ('title' in req) {
      const { room_id, title, template, currency, unit, party_b_did, expires_at } = req
      const invitee = party_b_did ? didHash(party_b_did) : null
      if (s.rooms[key]) throw new ApiError(409, 'Room unavailable')
      if (invitee === subject || (expires_at != null && expires_at <= timestamp))
        throw new ApiError(400, 'Invalid room metadata')
      s.rooms[key] = {
        room_id, title, template, currency, unit, party_a_did_hash: subject, party_b_did_hash: invitee,
        party_a_sealed: false, party_b_sealed: false, status: 'OPEN', round_count: 0, created_at: timestamp,
        expires_at: expires_at ?? null
      }
      return finish(s.rooms[key])
    }
    const room = s.rooms[key]
    if (!room) throw new ApiError(404, 'Room unavailable')
    const partyA = room.party_a_did_hash === subject
    if (!partyA && room.party_b_did_hash !== subject) {
      if (fn !== 'seal-mandate' || room.party_b_did_hash) throw new ApiError(404, 'Room unavailable')
      room.party_b_did_hash = subject
    }
    const expired = room.expires_at !== null && timestamp >= room.expires_at
    if (expired && (room.status === 'OPEN' || room.status === 'READY')) room.status = 'EXPIRED'
    const flag = partyA ? 'party_a_sealed' : 'party_b_sealed'
    const bidKey = key + ':' + subject
    if ('mandate' in req) {
      if (expired || room.status === 'MATCHED') throw new ApiError(409, 'Room closed')
      const retry = room.status === 'NO_DEAL'
      if (retry) {
        room.party_a_sealed = room.party_b_sealed = false
        delete s.receipts[key]
      }
      room[flag] = true
      s.sealed_bids[bidKey] = req.mandate
      room.status = room.party_a_sealed && room.party_b_sealed ? 'READY' : 'OPEN'
      room.round_count = 0
      const result = finish(room)
      // A house challenge opts the house into a fresh direct call on each retry.
      const id = s.house[key]
      if (retry && id && partyA) {
        this.dispatch(s, 'seal-mandate', { room_id: room.room_id, mandate: houseBid(id) }, { did: houseDid(id) })
        return outputs[fn].parse(room) as Output<K>
      }
      return result
    }
    if (fn === 'burn-mandate') {
      delete s.sealed_bids[bidKey]
      room[flag] = false
      if (room.status === 'READY') room.status = 'OPEN'
      return finish(room)
    }
    if (fn === 'get-room-status') {
      const settled = room.status === 'NO_DEAL' || room.status === 'MATCHED'
      const receipt = settled ? s.receipts[key] : null
      if (settled && (!receipt || receipt.room_id !== room.room_id || receipt.party_a_did_hash !== room.party_a_did_hash ||
        receipt.party_b_did_hash !== room.party_b_did_hash || claimsDigest(receipt) !== receipt.claims_digest_sha256))
        throw new ApiError(500, 'Invalid receipt')
      return finish({ room, receipt })
    }
    if (room.status !== 'READY' || !room.party_a_sealed || !room.party_b_sealed || !room.party_b_did_hash)
      throw new ApiError(409, 'Room not ready')
    const a = s.sealed_bids[key + ':' + room.party_a_did_hash], b = s.sealed_bids[key + ':' + room.party_b_did_hash]
    if (!a || !b) throw new ApiError(409, 'Missing mandate')
    const receipt = negotiate(room, a, b, {
      cluster_timestamp: timestamp, seq_no: s.seq + 1, contract_id: contractId,
      executor_did_hash: actor, is_delegated: delegated
    })
    s.receipts[key] = receipt
    room.status = receipt.outcome
    room.round_count = receipt.round_transcript.length
    return finish(receipt)
  }
}
