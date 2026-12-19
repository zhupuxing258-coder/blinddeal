import {
  T3nClient, TenantClient, createEthAuthInput, createEmailOtpAuthInput, eth_get_address,
  metamask_sign, resolveTrustAnchor, setEnvironment, loadWasmComponent, getNodeUrl,
  getContractVersion, fanOutGrant, invoke, InvokeError, createUsageReportClientFromSession,
  BASE_UNITS_PER_TOKEN, type BoundGrant, type GuestToHostHandlers, type UsagePage,
} from '@terminal3/t3n-sdk'
import { loadConfig, type Config } from '../config.js'
import { ApiError, didSchema, outputs, parseInput, type Action, type Input, type Output } from '../protocol.js'
import { claimsDigest } from '../engine/negotiate.js'

export const delegated = ['negotiate-room', 'get-room-status'] as const
export type Delegated = typeof delegated[number]
export const agentGrants = (agent: string, name: string, version: string) =>
  fanOutGrant<BoundGrant>({ grantee: didSchema.parse(agent), contract_id: name, version_req: '=' + version, scopes: [] }, [...delegated])

// No untrusted response bodies, SDK traces or signing challenges enter application logs.
const quiet = { debug() { }, info() { }, warn() { }, error() { } }
export function nodeUrl() {
  setEnvironment('testnet')
  return getNodeUrl()
}
async function session(handlers?: GuestToHostHandlers) {
  const baseUrl = nodeUrl()
  const [wasmComponent, trustAnchor] = await Promise.all([loadWasmComponent(), resolveTrustAnchor('testnet')])
  const t3n = new T3nClient({ baseUrl, wasmComponent, trustAnchor, handlers, logger: quiet })
  await t3n.handshake()
  return t3n
}
export async function authenticateEphemeralDid(privateKeyHex: string) {
  const key = privateKeyHex.startsWith('0x') ? privateKeyHex : '0x' + privateKeyHex
  const address = eth_get_address(key)
  const handlers = { EthSign: metamask_sign(address, quiet, key) }
  const t3n = await session(handlers)
  const did = didSchema.parse((await t3n.authenticate(createEthAuthInput(address))).value)
  return { t3n, did }
}
export async function authenticateEmailOtp(email: string, getOtpCode: () => Promise<string>) {
  const t3n = await session()
  const did = didSchema.parse((await t3n.authenticate(createEmailOtpAuthInput({ email, getOtpCode }))).value)
  return { t3n, did }
}

export async function signInTenant(config = loadConfig()) {
  if (!config.apiKey) throw new ApiError(503, 'T3N_API_KEY is required')
  const { t3n, did: tenantDid } = await authenticateEphemeralDid(config.apiKey)
  const contractName = 'z:' + tenantDid.slice(8).toLowerCase() + ':blinddeal'
  if (config.contractName && config.contractName !== contractName)
    throw new ApiError(503, 'Tenant does not own the configured contract name')
  const tenant = new TenantClient({ t3n, tenantDid, environment: 'testnet', baseUrl: nodeUrl() })
  return { t3n, tenant, tenantDid, contractName }
}

async function request(config: Config, fn: Action, value: unknown) {
  const input = parseInput(fn, value)
  if (!config.apiKey || !/^z:[a-f0-9]{40}:blinddeal$/.test(config.contractName) || !config.contractId)
    throw new ApiError(503, 'Testnet contract configuration incomplete')
  const version = await getContractVersion(nodeUrl(), config.contractName)
  if (version !== config.contractVersion) throw new ApiError(503, 'Contract version mismatch')
  return { contract_id: config.contractName, contract_version: version, function_name: fn, input }
}

export function decode<K extends Action>(fn: K, value: unknown, input?: Input<Action>): Output<K> {
  const result = outputs[fn].safeParse(value)
  if (!result.success) throw new ApiError(502, 'Invalid contract response')
  const v = result.data
  const room = 'room' in v ? v.room : v
  if (input && 'room_id' in input && (!('room_id' in room) || room.room_id !== input.room_id))
    throw new ApiError(502, 'Unexpected room response')
  const receipt = 'receipt' in v ? v.receipt : 'outcome' in v ? v : null
  if ('room' in v && (receipt?.outcome ?? null) !==
    (['MATCHED', 'NO_DEAL'].includes(v.room.status) ? v.room.status : null))
    throw new ApiError(502, 'Inconsistent room status')
  if (receipt && (claimsDigest(receipt) !== receipt.claims_digest_sha256 ||
    ('room' in v && (receipt.room_id !== v.room.room_id ||
      receipt.party_a_did_hash !== v.room.party_a_did_hash || receipt.party_b_did_hash !== v.room.party_b_did_hash))))
    throw new ApiError(502, 'Invalid receipt')
  return v as Output<K>
}

export async function executeContractAsUser<K extends Action>(t3n: Pick<T3nClient, 'executeAndDecode'>,
  fn: K, value: unknown, config = loadConfig()): Promise<Output<K>> {
  const payload = await request(config, fn, value)
  const response = await t3n.executeAndDecode(payload)
  return decode(fn, response, payload.input)
}

export async function executeContractAsAgent<K extends Delegated>(did: string, fn: K, value: unknown,
  config = loadConfig()): Promise<Output<K>> {
  if (!delegated.includes(fn)) throw new ApiError(403, 'Direct owner call required')
  if (!config.agentApiKey || !didSchema.safeParse(config.agentDid).success)
    throw new ApiError(503, 'Agent configuration incomplete')
  const payload = await request(config, fn, value)
  try {
    const result = await invoke({
      baseUrl: nodeUrl(), apiKey: config.agentApiKey,
      request: { ...payload, pii_did: didSchema.parse(did) }
    })
    return decode(fn, result, payload.input)
  } catch (err) {
    if (err instanceof InvokeError) throw new ApiError(err.status === 403 ? 403 : 502, 'Agent invocation failed')
    throw err
  }
}

export async function usageSince(t3n: Pick<T3nClient, 'getUsage'>, name: string, since = 0) {
  let cursor: number | undefined, balance: number | undefined
  let amount = 0, executions = 0
  do {
    const page: UsagePage = await t3n.getUsage({ limit: 200, kinds: ['charge'], after_seq: cursor })
    balance ??= page.balance.available
    for (const e of page.entries) {
      if (e.timestamp_ms >= since && e.kind === 'charge' && e.reason?.kind === 'invocation' &&
        e.reason.script_name === name) {
        amount += e.amount
        executions++
      }
    }
    const next = page.next_cursor
    if (next == null || page.entries.some(e => e.timestamp_ms < since)) break
    if (cursor !== undefined && next >= cursor) throw new ApiError(502, 'Invalid usage cursor')
    cursor = next
  } while (true)
  return { balance: balance / BASE_UNITS_PER_TOKEN, credits: amount / BASE_UNITS_PER_TOKEN, executions }
}
export async function fetchLiveUsageReport(config = loadConfig(), orgDid?: string) {
  const { t3n, contractName } = await signInTenant(config)
  const usage = await usageSince(t3n, contractName)
  const report = orgDid ? await createUsageReportClientFromSession(t3n, nodeUrl()).getOrgUsageReport({
    orgDid: didSchema.parse(orgDid), fromMs: Date.now() - 30 * 86400000, toMs: Date.now(),
  }) : undefined
  return { ...usage, report }
}
