import { useSyncExternalStore } from 'react'
import type { Input, Mandate, Receipt, Room, Output } from '../../../server/src/protocol'
import type { ChallengeId, challenges, templates } from '../../../server/src/t3n/catalog'
import type { Ledger } from '../../../server/src/t3n/ledger'

export type { Mandate, Room, Receipt, ChallengeId }
export type Mode = 'live' | 'simulator'
type ModeInfo = { mode: Mode }
export type Health = ModeInfo & {
  status: 'ok', environment: 'testnet', contractName: string, contractVersion: string,
  wasmCompiled: boolean, wasmSha256: string | null
}
type Identity = ModeInfo & {
  token: string, did: string, displayName: string, agentDid: string, expiresAt: number
}
export type Session = Identity & { method: 'ephemeral' | 'email' | 't3n-key' }
export type Challenge = ModeInfo & { challengeId: string, expiresAt: number, demoCode?: string, notice?: string }
type Catalog = ModeInfo & {
  templates: typeof templates,
  soloChallenges: (typeof challenges[number] & { currency: 'USD', role: 'seller', available: boolean })[]
}
type Metadata = Omit<Input<'create-room'>, 'room_id'>
type RoomResult = ModeInfo & { room: Room }
type Extra = { commentary: string[], shareCard: { text: string, url: string } }
export type View = RoomResult & { receipt: Receipt | null } & Partial<Extra>
type Stats = ReturnType<Ledger['traction']>
export type Traction = ModeInfo & Omit<Stats, 'totalCreditsConsumed' | 'dailySeries' | 'didActivitySample'> & {
  contractName: string, creditSource: string, totalCreditsConsumed: number | null,
  dailySeries: { date: string, credits: number | null, executions: number }[],
  didActivitySample: { didHash: string, credits: number | null, txCount: number }[]
}
export type Benchmark = Input<'submit-benchmark'>
export type BenchmarkResult = ModeInfo & ({ status: 'collecting' } |
  (Extract<Output<'submit-benchmark'>, { status: 'ready' }> & { tip: string }))
export type Summary = ModeInfo & { k: number, cohorts: ReturnType<Ledger['summary']> }

const storageKey = 'blinddeal.sessions.v1'
function read(): Session[] {
  try {
    const saved: Session[] = JSON.parse(localStorage.getItem(storageKey) || '[]')
    return saved.filter(s => s.expiresAt * 1000 > Date.now() && /^did:t3n:[a-f0-9]{40}$/i.test(s.did)
      && typeof s.token === 'string' && typeof s.displayName === 'string' && typeof s.agentDid === 'string')
  } catch { return [] }
}
let saved = read()
const subscribers = new Set<() => void>()
function update(next: Session[]) {
  saved = next
  try { localStorage.setItem(storageKey, JSON.stringify(saved)) } catch { /* memory-only in restricted browsers */ }
  subscribers.forEach(notify => notify())
}
export const useSessions = () => useSyncExternalStore(notify => {
  subscribers.add(notify)
  return () => { subscribers.delete(notify) }
}, () => saved)
export function activate(s: Session) {
  update([s, ...saved.filter(item => item.did !== s.did && item.expiresAt * 1000 > Date.now())])
  return s
}
export function forget(token: string) { update(saved.filter(s => s.token !== token)) }
export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message) }
}
async function request<T>(path: string, method = 'GET', body?: unknown, session?: Session, raw = false): Promise<T> {
  const response = await fetch('/api/' + path, {
    method, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(60000),
    headers: {
      ...(session && { Authorization: 'Bearer ' + session.token }),
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  if (!response.ok) {
    const data = await response.json().catch(() => null)
    if (response.status === 401 && session) forget(session.token)
    throw new ApiError(response.status, data?.error ?? 'Request failed')
  }
  return raw ? await response.text() as T : response.json()
}
const roomPath = (id: string) => 'rooms/' + encodeURIComponent(id)
export const api = {
  health: () => request<Health>('health'),
  templates: () => request<Catalog>('templates'),
  mint: async (displayName?: string) => activate({
    ...await request<Identity>('auth/ephemeral', 'POST', { displayName }), method: 'ephemeral',
  }),
  signInWithT3nKey: async (privateKey: string, displayName?: string) => activate({
    ...await request<Identity>('auth/t3n-key', 'POST', { privateKey, displayName }), method: 't3n-key',
  }),
  start: (email: string) => request<Challenge>('auth/email/start', 'POST', { email }),
  verify: async (email: string, code: string, challengeId: string, displayName?: string) => activate({
    ...await request<Identity>('auth/email/verify', 'POST', { email, code, challengeId, displayName }), method: 'email',
  }),
  me: (s: Session) => request<Omit<Identity, 'token'> & {
    creditsConsumed: number | null, executions: number, creditScope: 'account charges since sign-in' | 'session'
  }>('auth/me', 'GET', undefined, s),
  rooms: (s: Session) => request<ModeInfo & ReturnType<Ledger['list']>>('rooms', 'GET', undefined, s),
  create: async (s: Session, body: Metadata | { soloChallengeId: ChallengeId }) => {
    const result = await request<RoomResult & { inviteUrl: string }>('rooms', 'POST', body, s)
    try {
      localStorage.setItem('blinddeal.room.' + result.room.room_id, JSON.stringify({
        house: 'soloChallengeId' in body, inviteUrl: result.inviteUrl,
      }))
    } catch { /* canonical link remains usable */ }
    return result
  },
  room: (s: Session, id: string) => request<View>(roomPath(id), 'GET', undefined, s),
  seal: (s: Session, id: string, mandate: Mandate) => request<RoomResult>(roomPath(id) + '/seal', 'POST', { mandate }, s),
  negotiate: (s: Session, id: string) => request<ModeInfo & Extra & { receipt: Receipt }>(roomPath(id) + '/negotiate', 'POST', {}, s),
  burn: (s: Session, id: string) => request<RoomResult>(roomPath(id) + '/mandate', 'DELETE', undefined, s),
  submit: (s: Session, body: Benchmark) => request<BenchmarkResult>('benchmarks/submit', 'POST', body, s),
  summary: () => request<Summary>('benchmarks/summary'),
  traction: () => request<Traction>('analytics/traction'),
  report: (format: 'md' | 'json') => request<string>('analytics/export?format=' + format, 'GET', undefined, undefined, true),
}
export function roomInfo(id: string) {
  const fallback = location.origin + '/room/' + encodeURIComponent(id)
  try {
    const info = JSON.parse(localStorage.getItem('blinddeal.room.' + id) || '{}')
    const url = new URL(info.inviteUrl)
    const local = (host: string) => ['localhost', '127.0.0.1', '[::1]'].includes(host)
    return { house: info.house === true, link: /^https?:$/.test(url.protocol) && !local(url.hostname) ? url.href : fallback }
  } catch { return { house: false, link: fallback } }
}
let pending: Promise<Session> | undefined
export function ensure(mode?: Mode) {
  const s = saved[0]
  if (s && s.expiresAt * 1000 > Date.now() && (!mode || s.mode === mode)) return Promise.resolve(s)
  return pending ??= api.mint().finally(() => { pending = undefined })
}
export async function digest(bytes: ArrayBuffer) {
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('')
}
export function didHash(did: string) {
  return digest(Uint8Array.from(did.slice(8).match(/../g)!, byte => parseInt(byte, 16)).buffer)
}
// Same ordered seven claims and serde_json f64 notation as engine.rs.
// This checks receipt consistency only. It cannot prove network inclusion.
export async function checkClaims(r: Receipt) {
  let value = 'null'
  if (r.outcome === 'MATCHED') {
    const n = r.agreed_value
    value = n < 1e-5 || n >= 1e16 ? n.toExponential() : Number.isInteger(n) ? n + '.0' : String(n)
  }
  const q = JSON.stringify
  const claims = '{"room_id":' + q(r.room_id) + ',"outcome":' + q(r.outcome) +
    ',"agreed_value":' + value + ',"party_a_hash":' + q(r.party_a_did_hash) +
    ',"party_b_hash":' + q(r.party_b_did_hash) + ',"timestamp":' + r.cluster_timestamp +
    ',"seq_no":' + r.seq_no + '}'
  return await digest(new TextEncoder().encode(claims).buffer) === r.claims_digest_sha256
}
export const validText = (s: string) => !!s.trim() && !/[\p{Cc}\p{Cs}]/u.test(s) && new TextEncoder().encode(s).length <= 256
export function download(blob: Blob, filename: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 10000)
}
