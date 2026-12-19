import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { z } from 'zod'
import { didSchema, sha256 } from './protocol.js'

export const root = fileURLToPath(new URL('../../', import.meta.url))
export const envPath = join(root, '.env')
const targetWasmPath = join(root, 'contracts/blinddeal-tee/target/wasm32-wasip2/release/z_tenant_blinddeal.wasm')
const artifactWasmPath = join(root, 'contracts/blinddeal-tee/artifacts/z_tenant_blinddeal.wasm')
export function loadConfig(env: NodeJS.ProcessEnv = {
  ...(existsSync(envPath) ? parseEnv(readFileSync(envPath, 'utf8')) : {}), ...process.env,
}) {
  const setting = z.enum(['live', 'auto', 'simulator']).parse(env.T3N_MODE || 'auto')
  const environment = z.literal('testnet').parse(env.T3N_ENVIRONMENT || 'testnet')
  const apiKey = env.T3N_API_KEY?.trim() || ''
  const mode: 'live' | 'simulator' = setting === 'live' || (setting === 'auto' && !!apiKey) ? 'live' : 'simulator'
  const port = z.coerce.number().int().min(1).max(65535).parse(env.PORT || 8787)
  const wasmPath = existsSync(targetWasmPath) ? targetWasmPath : artifactWasmPath
  const wasmCompiled = existsSync(wasmPath)
  const contractName = z.union([z.literal(''), z.string().regex(/^z:[0-9a-f]{40}:blinddeal$/)]).parse(env.BLINDDEAL_CONTRACT_NAME?.trim() || '')
  const agentDid = z.union([z.literal(''), didSchema]).parse(env.AGENT_DID?.trim() || '')
  const publicBaseUrl = z.string().url().regex(/^https?:\/\//).parse(env.PUBLIC_BASE_URL || env.RENDER_EXTERNAL_URL || 'http://localhost:' + port)
  return {
    setting, mode, environment, apiKey, port, publicBaseUrl: publicBaseUrl.replace(/\/+$/, ''),
    agentDid, agentApiKey: env.AGENT_API_KEY?.trim() || '',
    contractId: env.BLINDDEAL_CONTRACT_ID ? z.coerce.number().int().positive().max(0xffffffff).parse(env.BLINDDEAL_CONTRACT_ID) : null,
    contractName,
    contractVersion: z.string().regex(/^\d+\.\d+\.\d+$/).parse(env.BLINDDEAL_CONTRACT_VERSION || '0.1.0'),
    wasmPath, wasmCompiled, wasmSha256: wasmCompiled ? sha256(readFileSync(wasmPath)) : null,
    statePath: join(root, 'data', mode === 'live' ? 'blinddeal-live-' + sha256(contractName).slice(0, 16) + '.json' : 'blinddeal-state.json'),
  }
}
export type Config = ReturnType<typeof loadConfig>
