import { createECDH, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { Express, Request, RequestHandler, Response } from 'express'
import { z } from 'zod'
import { ApiError, now, publicText, sha256 } from '../protocol.js'
import type { Desk, Session } from '../desk.js'
import { authenticateEmailOtp, authenticateEphemeralDid, usageSince } from '../t3n/client.js'
import { EnclaveSimulator } from '../t3n/simulator.js'

export function route(fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler {
  return (req, res, next) => { void fn(req, res).catch(next) }
}
const display = z.object({ displayName: publicText.optional() }).strict()
const keySchema = display.extend({
  privateKey: z.string().trim().regex(/^(0x)?[0-9a-fA-F]{64}$/),
}).strict()
const startSchema = z.object({ email: z.string().trim().email().max(254).toLowerCase() }).strict()
const verifySchema = startSchema.extend({
  ...display.shape, challengeId: z.string().max(128).optional(),
  code: z.string().regex(/^\d{4,10}$/)
})
const randomId = () => randomBytes(32).toString('base64url')
const demoCode = '314159'
type Identity = { did: string, t3n?: Session['t3n'] }
type Pending = { id: string, expires: number, attempts: number, complete: (code: string) => Promise<Identity>, cancel: () => void }
const denied = () => new ApiError(401, 'Invalid or expired code')

// Bridge the SDK's two-round-trip callback to two HTTP requests. Attach an
// immediate rejection handler even if the person abandons the challenge.
async function liveOtp(email: string) {
  let ready!: () => void, fail!: (e: unknown) => void, submit!: (code: string) => void, cancel!: () => void
  const started = new Promise<void>((resolve, reject) => { ready = resolve; fail = reject })
  const code = new Promise<string>((resolve, reject) => { submit = resolve; cancel = () => reject(denied()) })
  void code.catch(() => { })
  const login = authenticateEmailOtp(email, async () => { ready(); return code })
  void login.catch(fail)
  await started
  return { cancel, complete: async (value: string) => { submit(value); return login.catch(() => { throw denied() }) } }
}

export function authRoutes(app: Express, desk: Desk) {
  const secret = randomBytes(32)
  const sign = (v: string) => createHmac('sha256', secret).update(v).digest('base64url')
  const sessions = new Map<string, Session>()
  const pending = new Map<string, Pending>()
  const { mode } = desk.config
  const simulator = desk.ledger instanceof EnclaveSimulator ? desk.ledger : undefined
  function issue(res: Response, identity: Identity, displayName = 'Participant') {
    const id = randomId(), expiresAt = now() + 86400
    const token = id + '.' + sign(id)
    const profile = { did: identity.did, displayName, expiresAt, startedAt: Date.now() }
    const session = { ...identity, ...profile, credits: 0, executions: 0, queue: Promise.resolve() }
    if (simulator) simulator.remember(token, profile)
    else desk.ledger.register(identity.did)
    sessions.set(id, session)
    res.json({ mode, did: identity.did, displayName, token, expiresAt, agentDid: desk.agentDid })
  }
  function current(req: Request): Session {
    const token = req.get('authorization')?.match(/^Bearer ([\w.-]+)$/i)?.[1] ?? req.get('x-session-token') ?? ''
    const [id, mac] = token.split('.')
    if (!id || !mac || !/^[\w-]{43}\.[\w-]{43}$/.test(token)) throw new ApiError(401, 'Session required')
    if (!timingSafeEqual(Buffer.from(mac), Buffer.from(sign(id)))) {
      // After a restart only the encrypted simulator ledger can recognize a
      // previously issued token, by a digest of the entire signed credential.
      const saved = simulator?.restore(token)
      if (!saved) throw new ApiError(401, 'Session required')
      return { ...saved, queue: Promise.resolve() }
    }
    const session = sessions.get(id)
    if (!session || session.expiresAt <= now()) throw new ApiError(401, 'Session expired')
    return session
  }

  const rate = new Map<string, { until: number, count: number }>()
  app.use('/api/auth', (req, _res, next) => {
    if (req.method !== 'POST') return next()
    if (mode === 'live' && !desk.config.apiKey) return next(new ApiError(503, 'Tenant configuration incomplete'))
    const t = now()
    for (const [id, s] of sessions) if (s.expiresAt <= t) sessions.delete(id)
    for (const [ip, v] of rate) if (v.until <= t) rate.delete(ip)
    const ip = req.ip || 'unknown'
    const budget = rate.get(ip) ?? { until: t + 60, count: 0 }
    rate.set(ip, budget)
    if (++budget.count > 60) return next(new ApiError(429, 'Too many requests'))
    next()
  })
  app.post('/api/auth/ephemeral', route(async (req, res) => {
    const { displayName } = display.parse(req.body ?? {})
    const wallet = createECDH('secp256k1')
    const pub = wallet.generateKeys()
    const identity = mode === 'live' ? await authenticateEphemeralDid(wallet.getPrivateKey().toString('hex').padStart(64, '0'))
      : { did: 'did:t3n:' + sha256(pub).slice(0, 40) }
    issue(res, identity, displayName)
  }))
  app.post('/api/auth/t3n-key', route(async (req, res) => {
    const { privateKey, displayName } = keySchema.parse(req.body ?? {})
    const hex = privateKey.replace(/^0x/i, '').toLowerCase()
    const identity = mode === 'live'
      ? await authenticateEphemeralDid('0x' + hex)
      : { did: 'did:t3n:' + sha256(Buffer.from(hex, 'hex')).slice(0, 40) }
    issue(res, identity, displayName ?? 'T3N Builder')
  }))
  const paths = (action: string) => ['/api/auth/email/' + action, '/api/auth/email-otp/' + action]
  app.post(paths('start'), route(async (req, res) => {
    const { email } = startSchema.parse(req.body)
    const id = randomId()
    // A public demo code cannot authenticate ownership of a real email.
    // Isolate demo identities by challenge so another browser cannot take over a room.
    const flow = mode === 'live' ? await liveOtp(email) : {
      cancel: () => { }, complete: async (code: string) => {
        if (code !== demoCode) throw denied()
        return { did: 'did:t3n:' + sha256(id + email).slice(0, 40) }
      },
    }
    pending.get(email)?.cancel()
    const item = { ...flow, id, expires: now() + 300, attempts: 0 }
    pending.set(email, item)
    setTimeout(() => {
      if (pending.get(email) === item) { pending.delete(email); item.cancel() }
    }, 300000).unref()
    res.json({
      mode, challengeId: id, expiresAt: item.expires, ...(mode === 'simulator' ?
        { demoCode, notice: 'Demo only. No email was sent. This creates a temporary simulator identity.' } : {})
    })
  }))
  app.post(paths('verify'), route(async (req, res) => {
    const { email, challengeId, code, displayName } = verifySchema.parse(req.body)
    const item = pending.get(email)
    if (!item || item.expires <= now() || (challengeId && item.id !== challengeId)) throw denied()
    if (mode === 'live' || ++item.attempts >= 5 || code === demoCode) pending.delete(email)
    issue(res, await item.complete(code), displayName)
  }))
  app.get('/api/auth/me', route(async (req, res) => {
    const s = current(req)
    let creditsConsumed: number | null = s.credits
    if (s.t3n) {
      const t3n = s.t3n
      const usage = s.queue.then(() => usageSince(t3n, desk.config.contractName, s.startedAt))
      s.queue = usage.then(() => { }, () => { })
      creditsConsumed = await usage.then(summary => summary.credits, () => null)
    }
    res.json({
      mode, did: s.did, displayName: s.displayName, agentDid: desk.agentDid, expiresAt: s.expiresAt,
      executions: s.executions, creditsConsumed, creditScope: s.t3n ? 'account charges since sign-in' : 'session'
    })
  }))
  return current
}
export type Current = ReturnType<typeof authRoutes>
