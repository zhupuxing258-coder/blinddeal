import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { getContractVersion, toBaseUnits, type TenantClient, type ContractDescriptorDocument } from '@terminal3/t3n-sdk'
import { envPath, loadConfig, type Config } from '../config.js'
import { ApiError, didSchema, sha256 } from '../protocol.js'
import { agentGrants, delegated, fetchLiveUsageReport, nodeUrl, signInTenant } from './client.js'

const tail = 'blinddeal'
const maps = ['rooms', 'sealed_bids', 'receipts', 'benchmarks']
const print = (value: unknown) => console.log(JSON.stringify(value, null, 2))
export function updateEnv(text: string, id: number, name: string) {
  const newline = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(/\r?\n/).filter(line => !/^\s*(?:export\s+)?BLINDDEAL_CONTRACT_(ID|NAME)\s*=/.test(line))
  while (lines.at(-1) === '') lines.pop()
  return [...lines, 'BLINDDEAL_CONTRACT_ID=' + id, 'BLINDDEAL_CONTRACT_NAME=' + name, ''].join(newline)
}
function saveRegistration(id: number, name: string) {
  const current = existsSync(envPath) ? readFileSync(envPath, 'utf8') : ''
  const tmp = envPath + '.' + randomUUID() + '.local'
  writeFileSync(tmp, updateEnv(current, id, name), { flag: 'wx', mode: 0o600, flush: true })
  renameSync(tmp, envPath)
}
export async function configureMaps(tenant: TenantClient, id: number) {
  for (const tail of maps) {
    const status = await tenant.maps.getStatus(tail)
    const acl = { visibility: 'private', readers: { only: [id] }, writers: { only: [id] } }
    if (status === 'absent') await tenant.maps.create({ tail, ...acl })
    else if (status === 'active') await tenant.maps.update(tail, {
      ...acl, adminReadable: false, extraReadGrants: [], extraWriteGrants: [],
    })
    else throw new ApiError(409, 'Map deletion in progress. Retry setup when complete.')
  }
}
export function fundingAmount(value = '300') {
  const credits = Number(value)
  if (!Number.isFinite(credits) || credits <= 0) throw new ApiError(400, 'Expected positive credits')
  const amount = toBaseUnits(credits)
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new ApiError(400, 'Invalid funding precision')
  return amount
}
function artifact(config: Config) {
  if (!config.wasmCompiled) throw new ApiError(400, 'Build the BlindDeal WASM component first')
  const wasm = readFileSync(config.wasmPath)
  if (wasm.subarray(0, 8).toString('hex') !== '0061736d0d000100' || sha256(wasm) !== config.wasmSha256)
    throw new ApiError(400, 'WASM component header or digest mismatch')
  return wasm
}
async function registration(tenant: TenantClient, name: string, config: Config) {
  if (!(await tenant.contracts.list()).includes(name)) return false
  const versions = await tenant.contracts.versions(tail)
  const current = await getContractVersion(nodeUrl(), name)
  return current === config.contractVersion && versions.some(v => v.name === name && v.version === current &&
    v.status === 'active' && v.wasm_sha256.toLowerCase().replace(/^0x/, '') === config.wasmSha256)
}
export function descriptor(name: string, version: string): ContractDescriptorDocument {
  return {
    schema_version: 1,
    name, version, summary: 'Double-blind negotiation with signed-in participant consent.',
    tags: ['negotiation', 'privacy'], functions: delegated.map(fn => ({
      name: fn, mutates: fn === 'negotiate-room',
      summary: fn === 'negotiate-room' ? 'Settle two sealed mandates and return a redacted receipt.'
        : 'Read participant room status and the current receipt.',
      auth: { kind: 'delegated' },
      params_schema: {
        type: 'object', additionalProperties: false, required: ['room_id'],
        properties: { room_id: { type: 'string', pattern: '^[a-zA-Z0-9_.-]{1,128}$' } }
      },
      returns: { type: 'object', description: 'Redacted BlindDeal TEE response' },
      errors: [],
      examples: [],
    }))
  }
}
async function setup(config: Config) {
  const wasm = artifact(config)
  const { tenant, contractName } = await signInTenant(config)
  const version = config.contractVersion
  let id = config.contractId
  if (!id || !await registration(tenant, contractName, config)) {
    // Do not take over maps belonging to another application on first install.
    if (!id) for (const map of maps) {
      if (await tenant.maps.getStatus(map) !== 'absent')
        throw new ApiError(409, 'Map name already in use. Check the tenant and existing registration.')
    }
    const registered = await tenant.contracts.register({ tail, version, wasm })
    if (registered.name !== contractName || !Number.isSafeInteger(registered.contract_id) || registered.contract_id < 1)
      throw new ApiError(502, 'Unexpected registration response')
    id = registered.contract_id
  }
  // Save the issued id before provisioning so interrupted setup can resume.
  saveRegistration(id, contractName)
  await configureMaps(tenant, id)
  await tenant.contracts.setDescriptor({ tail, version, descriptor: descriptor(contractName, version) })
  print({ contractName, contractId: id, version, wasmSha256: config.wasmSha256, maps, delegated })
}

async function main([command, arg]: string[]) {
  const config = loadConfig()
  if (command === 'verify') {
    const { mode, environment, wasmSha256, contractVersion, contractId, contractName } = config
    const agentReady = didSchema.safeParse(config.agentDid).success && !!config.agentApiKey
    print({
      mode, environment, wasmCompiled: config.wasmCompiled, wasmSha256, contractVersion, contractId, contractName,
      tenantKeyPresent: !!config.apiKey, agentReady
    })
    artifact(config)
    if (!config.apiKey) {
      print({ registration: 'unchecked', liveReady: false })
      if (mode === 'live') process.exitCode = 1
      return
    }
    const session = await signInTenant(config)
    const verified = await registration(session.tenant, session.contractName, config)
    const liveReady = verified && !!contractId && !!contractName && agentReady
    print({ registeredVersionAndDigestMatch: verified, liveReady })
    if (!liveReady) process.exitCode = 1
    return
  }
  if (command === 'setup') return setup(config)
  if (command === 'usage') return print(await fetchLiveUsageReport(config, arg))
  if (command !== 'fund' && command !== 'grant') throw new ApiError(400, 'Expected setup, grant, fund, usage or verify')
  const agentDid = config.agentDid
  if (!didSchema.safeParse(agentDid).success) throw new ApiError(400, 'Configure AGENT_DID first')
  const { t3n, contractName } = await signInTenant(config)
  if (command === 'grant') {
    if (await getContractVersion(nodeUrl(), contractName) !== config.contractVersion)
      throw new ApiError(409, 'Contract version mismatch')
    await t3n.addMemberDelegationGrants(agentGrants(agentDid, contractName, config.contractVersion))
    print({ contractName, agentDid, delegated })
  } else {
    const amount = fundingAmount(arg)
    await t3n.fundAgent(agentDid, amount)
    print({ agentDid, fundedBaseUnits: amount })
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main(process.argv.slice(2)).catch(err => {
    console.error(err instanceof ApiError ? err.message : 'T3N command failed. Check configuration and Testnet connectivity.')
    process.exitCode = 1
  })
}
