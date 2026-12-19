import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { didHash, now, sha256, type Action, type Receipt, type Room } from '../protocol.js'

type Activity = { executions: number, credits: number }
type Profile = { did: string, displayName: string, expiresAt: number, startedAt: number }
type Event = {
  action: Action, subject: string, actor: string, timestamp: number, seq_no: number,
  credits: number, digest?: string, outcome?: Receipt['outcome']
}
export type LedgerState = {
  sessions: Record<string, Profile>,
  namespace: string, seq: number, users: Record<string, Activity>, audit: Event[],
  rooms: Record<string, Room>, receipts: Record<string, Receipt>, bands: Record<string, string>,
  submissions: Record<string, true>, showcase: Receipt[], seedCohorts: string[], seedEntries: number,
}
export function emptyLedger(namespace: string): LedgerState {
  return {
    namespace, seq: 0, sessions: {}, users: {}, audit: [], rooms: {}, receipts: {}, bands: {}, submissions: {},
    showcase: [], seedCohorts: [], seedEntries: 0
  }
}
export const roomKey = (id: string) => 'room:' + id
export function track(state: LedgerState, action: Action, subject: string, actor: string, credits: number,
  timestamp: number, receipt?: Receipt) {
  state.audit.push({
    action, subject, actor, credits, timestamp, seq_no: ++state.seq,
    digest: receipt?.claims_digest_sha256, outcome: receipt?.outcome
  })
  const user = state.users[subject]
  if (user) { user.executions++; user.credits += credits }
}

// Single-process commits. The encrypted envelope prevents a JSON backup from
// disclosing bids. The local key and process must be protected independently.
export class Ledger<S extends LedgerState = LedgerState> {
  #state: S
  #key?: Buffer
  constructor(private readonly path: string, initial: S) {
    this.#state = initial
    if (path === ':memory:') return
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    const keyPath = path + '.key'
    if (!existsSync(path) && !existsSync(keyPath))
      writeFileSync(keyPath, randomBytes(32), { mode: 0o600, flag: 'wx' })
    this.#key = readFileSync(keyPath)
    if (!existsSync(path)) { this.commit(initial); return }
    const { iv, tag, ciphertext } = JSON.parse(readFileSync(path, 'utf8'))
    const decipher = createDecipheriv('aes-256-gcm', this.#key, Buffer.from(iv, 'base64'))
    decipher.setAuthTag(Buffer.from(tag, 'base64'))
    const data = Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64')), decipher.final()])
    this.#state = JSON.parse(data.toString('utf8'))
    if (this.#state.namespace !== initial.namespace) throw new Error('Ledger namespace mismatch')
  }
  private commit(next: S) {
    if (this.#key) {
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', this.#key, iv)
      const ciphertext = Buffer.concat([cipher.update(JSON.stringify(next)), cipher.final()])
      const temp = this.path + '.' + randomBytes(8).toString('hex') + '.json'
      writeFileSync(temp, JSON.stringify({
        version: 1, iv: iv.toString('base64'),
        tag: cipher.getAuthTag().toString('base64'), ciphertext: ciphertext.toString('base64')
      }),
        { mode: 0o600, flag: 'wx', flush: true })
      renameSync(temp, this.path)
    }
    this.#state = next
  }
  protected transact<T>(fn: (state: S) => T): T {
    const draft = structuredClone(this.#state)
    const value = fn(draft)
    this.commit(draft)
    return structuredClone(value)
  }
  remember(token: string, profile: Profile) {
    this.transact(s => {
      for (const [key, item] of Object.entries(s.sessions)) if (item.expiresAt <= now()) delete s.sessions[key]
      s.sessions[sha256(token)] = { ...profile }
      s.users[didHash(profile.did)] ??= { executions: 0, credits: 0 }
    })
  }
  restore(token: string) {
    const profile = this.#state.sessions[sha256(token)]
    if (!profile || profile.expiresAt <= now()) return
    return { ...profile, ...this.activity(profile.did) }
  }
  register(did: string) {
    const hash = didHash(did)
    if (!this.#state.users[hash]) this.transact(s => { s.users[hash] = { executions: 0, credits: 0 } })
  }
  activity(did: string) { return { ...(this.#state.users[didHash(did)] ?? { executions: 0, credits: 0 }) } }
  list(did: string) {
    const hash = didHash(did)
    const rooms = Object.values(this.#state.rooms).filter(r =>
      r.party_a_did_hash === hash || r.party_b_did_hash === hash).map(r => {
        if (r.expires_at !== null && r.expires_at <= now() && (r.status === 'OPEN' || r.status === 'READY'))
          return { ...r, status: 'EXPIRED' as const }
        return r
      })
    return structuredClone({ rooms, showcase: this.#state.showcase })
  }
  summary() {
    return Object.entries(this.#state.bands).map(([key, band]) => {
      const [category, role, region] = key.split(':')
      return { category, role, region, band, includesDemoData: this.#state.seedCohorts.includes(key) }
    })
  }
  traction() {
    const s = this.#state
    const users = Object.entries(s.users)
    const daily = new Map<string, Activity>()
    let totalCreditsConsumed = 0, dealsMatched = 0, attempts = 0
    for (const e of s.audit) {
      const date = new Date(e.timestamp * 1000).toISOString().slice(0, 10)
      const day = daily.get(date) ?? { executions: 0, credits: 0 }
      day.executions++
      day.credits += e.credits
      daily.set(date, day)
      totalCreditsConsumed += e.credits
      if (e.outcome) attempts++
      if (e.outcome === 'MATCHED') dealsMatched++
    }
    const receipts = Object.values(s.receipts).sort((a, b) => b.seq_no - a.seq_no)
    const seedDemoCount = s.showcase.length + s.seedEntries
    return structuredClone({
      uniqueDids: users.length, liveSessionDids: users.length, seedDemoCount, demoSeedCount: seedDemoCount,
      seedBenchmarkEntries: s.seedEntries, showcaseReceipts: s.showcase,
      totalExecutions: s.audit.length, totalCreditsConsumed, roomsCreated: Object.keys(s.rooms).length,
      dealsMatched, matchRate: attempts ? Math.round(10000 * dealsMatched / attempts) / 100 : 0,
      totalSealedVolumeUsd: receipts.reduce((sum, r) =>
        r.outcome === 'MATCHED' && r.agreed_terms.currency.toUpperCase() === 'USD' ? sum + r.agreed_value : sum, 0),
      benchmarkEntries: Object.keys(s.submissions).length,
      dailySeries: Array.from(daily, ([date, a]) => ({ date, ...a })),
      didActivitySample: users.slice(-20).map(([hash, a]) => ({ didHash: hash.slice(0, 16), txCount: a.executions, credits: a.credits })),
      recentReceipts: receipts.slice(0, 20),
    })
  }
}
