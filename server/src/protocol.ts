import { createHash } from 'node:crypto'
import { z } from 'zod'

export class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}
export const sha256 = (v: string | Buffer) => createHash('sha256').update(v).digest('hex')
export const didSchema = z.string().regex(/^did:t3n:[0-9a-fA-F]{40}$/)
export const didHash = (did: string) => sha256(Buffer.from(didSchema.parse(did).slice(8), 'hex'))
export const now = () => Math.floor(Date.now() / 1000)
export const trim = (s: string) => s.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, '')
export const normalize = (s: string) => trim(s).toLowerCase()
const bytes = (n: number) => z.string().refine(s => Buffer.byteLength(s) <= n && !/\p{Cs}/u.test(s))
const term = bytes(256).refine(s => !!trim(s))
export const publicText = term.refine(s => !/\p{Cc}/u.test(s))
const cohort = publicText.refine(s => !s.includes(':'))
const positive = z.number().finite().positive()
const uint = z.number().int().nonnegative().safe()
const u32 = uint.max(0xffffffff)
export const roomId = z.string().regex(/^[a-zA-Z0-9_.-]{1,128}$/)
const roomRequest = z.object({ room_id: roomId }).strict()
const metadata = { title: publicText, template: publicText, currency: publicText, unit: publicText }
export const mandateSchema = z.object({
  role: z.enum(['buyer', 'seller']), reserve_value: positive, target_value: positive, flexibility_weight: positive,
  equity_or_bonus_min: z.number().finite().nonnegative().nullish(), timeline_days: u32.positive().nullish(),
  must_haves: z.array(term).max(64).default([]), hard_nos: z.array(term).max(64).default([]),
  proof_hash: bytes(256).nullish(), secret_terms: bytes(4096).nullish(),
}).strict().refine(m => m.role === 'seller' ? m.target_value >= m.reserve_value : m.target_value <= m.reserve_value)
export const inputs = {
  'create-room': roomRequest.extend({ ...metadata, party_b_did: didSchema.nullish(), expires_at: uint.nullish() }),
  'seal-mandate': roomRequest.extend({ mandate: mandateSchema }),
  'burn-mandate': roomRequest, 'get-room-status': roomRequest, 'negotiate-room': roomRequest,
  'submit-benchmark': z.object({ category: cohort, role: cohort, region: cohort, annual_usd: positive }).strict(),
}
const hash = z.string().regex(/^[0-9a-f]{64}$/)
export const roomSchema = roomRequest.extend({
  ...metadata, party_a_did_hash: hash, party_b_did_hash: hash.nullable(),
  party_a_sealed: z.boolean(), party_b_sealed: z.boolean(),
  status: z.enum(['OPEN', 'READY', 'MATCHED', 'NO_DEAL', 'EXPIRED']), round_count: uint.max(3),
  created_at: uint, expires_at: uint.nullable(),
})
const signal = z.enum(['above', 'near', 'below', 'locked'])
const round = z.object({
  round: uint.max(3), phase: z.enum(['opening', 'concession', 'locked']),
  seller_signal: signal, buyer_signal: signal
}).strict()
const execution = z.object({
  cluster_timestamp: uint, seq_no: uint, contract_id: u32,
  executor_did_hash: hash, is_delegated: z.boolean()
}).strict()
const receipt = execution.extend({
  room_id: roomId, party_a_did_hash: hash, party_b_did_hash: hash,
  round_transcript: z.array(round).max(3), claims_digest_sha256: hash
})
export const hints = {
  conflict: 'Review non-negotiable terms and consider alternative arrangements.',
  close: 'Consider a small scope or timeline adjustment before re-sealing.',
  moderate: 'Consider a phased agreement or a different mix of benefits.',
  wide: 'Revisit the scope and expectations before opening another negotiation.',
} as const
const failed = receipt.extend({ outcome: z.literal('NO_DEAL'), round_transcript: z.array(round).length(0) })
export const receiptSchema = z.union([
  receipt.extend({
    outcome: z.literal('MATCHED'), agreed_value: positive,
    agreed_terms: z.object({ currency: publicText, unit: publicText }).strict(),
    round_transcript: z.array(round).length(3), fairness_index: uint.max(100)
  }),
  failed.extend({ reason_code: z.literal('TERMS_CONFLICT'), conflict_count: uint.positive(), coaching_hint: z.literal(hints.conflict) }),
  failed.extend({
    reason_code: z.literal('NO_OVERLAP'), gap_band: z.enum(['close', 'moderate', 'wide']),
    coaching_hint: z.enum([hints.close, hints.moderate, hints.wide])
  }),
])
const benchmark = z.union([z.object({ status: z.literal('collecting') }).strict(),
z.object({ status: z.literal('ready'), percentile: uint.max(100), band: z.string().regex(/^\d+(?:-\d+|\+)$/) }).strict()])
export const outputs = {
  'create-room': roomSchema, 'seal-mandate': roomSchema, 'burn-mandate': roomSchema,
  'get-room-status': z.object({ room: roomSchema, receipt: receiptSchema.nullable() }).strict(),
  'negotiate-room': receiptSchema, 'submit-benchmark': benchmark,
}
export type Action = keyof typeof inputs
export type Input<K extends Action> = z.infer<(typeof inputs)[K]>
export type Output<K extends Action> = z.infer<(typeof outputs)[K]>
export type Room = z.infer<typeof roomSchema>
export type Mandate = z.infer<typeof mandateSchema>
export type Receipt = z.infer<typeof receiptSchema>
export type Execution = z.infer<typeof execution>
export type Round = z.infer<typeof round>
export function parseInput<K extends Action>(action: K, value: unknown): Input<K> {
  const result = inputs[action].safeParse(value)
  if (!result.success) throw new ApiError(400, 'Invalid contract input')
  if (Buffer.byteLength(JSON.stringify(result.data)) > 65536) throw new ApiError(413, 'Request too large')
  return result.data as Input<K>
}
export const cohortKey = (v: Input<'submit-benchmark'>) => [v.category, v.role, v.region].map(normalize).join(':')
