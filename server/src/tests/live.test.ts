import { afterEach, expect, it, vi } from 'vitest'
import { loadConfig } from '../config.js'
import { decode, executeContractAsAgent, executeContractAsUser, usageSince } from '../t3n/client.js'
import { didHash } from '../protocol.js'
import type { UsagePage } from '@terminal3/t3n-sdk'

afterEach(() => { vi.unstubAllGlobals() })
const did = 'did:t3n:' + '01'.repeat(20)
const config = loadConfig({
  T3N_API_KEY: 'fixture', AGENT_DID: 'did:t3n:' + '04'.repeat(20),
  AGENT_API_KEY: 'fixture-agent', BLINDDEAL_CONTRACT_ID: '9', BLINDDEAL_CONTRACT_NAME: 'z:' + 'ac'.repeat(20) + ':blinddeal'
})
const room = {
  room_id: 'public-id', title: 'Offer', template: 'salary', currency: 'USD', unit: 'year',
  party_a_did_hash: didHash(did), party_b_did_hash: null, party_a_sealed: false, party_b_sealed: false,
  status: 'OPEN', round_count: 0, created_at: 111, expires_at: null
}

it('uses the installed invoke transport and sends pii_did only on delegated calls', async () => {
  const calls: unknown[] = []
  vi.stubGlobal('fetch', async (url: string, opts?: RequestInit) => {
    if (String(url).includes('/api/contracts/current')) return Response.json({ current_version: '0.1.0' })
    expect(String(url)).toMatch(/testnet.*\/api\/invoke$/)
    calls.push(JSON.parse(String(opts?.body)))
    return Response.json({ room, receipt: null })
  })
  const input = { room_id: room.room_id }
  const invoke = { contract_id: config.contractName, contract_version: '0.1.0', function_name: 'get-room-status', input }
  await executeContractAsAgent(did, 'get-room-status', input, config)
  const executeAndDecode = async <T>(request: unknown) => { calls.push(request); return { room, receipt: null } as T }
  await executeContractAsUser({ executeAndDecode }, 'get-room-status', input, config)
  expect(calls).toEqual([{ ...invoke, pii_did: did }, invoke])
})
it('rejects unexpected private fields and mismatched room responses from upstream', async () => {
  expect(() => decode('create-room', { ...room, secret_terms: 'sensitive' })).toThrow('Invalid contract response')
  vi.stubGlobal('fetch', async () => Response.json({ current_version: '0.1.0' }))
  const executeAndDecode = async <T>() => ({ room, receipt: null } as T)
  await expect(executeContractAsUser({ executeAndDecode }, 'get-room-status', { room_id: 'other' }, config))
    .rejects.toMatchObject({ status: 502 })
})
it('reads usage pages once and excludes prior sessions and unrelated contracts', async () => {
  const page = (time: number, seq: number, name: string, next: number | null): UsagePage => ({
    balance: { available: 1000000, reserved: 0, last_settled_seq_no: seq, version: 1, credit_exhausted: false },
    entries: [{
      seq_no: seq, timestamp_ms: time, amount: 500000, direction: 'out', kind: 'charge',
      reason: {
        kind: 'invocation', script_name: name, function: 'seal-mandate', fuel_consumed: 1,
        fuel_tokens: 0, host_call_count: 1, host_call_tokens: 0
      }
    }], next_cursor: next,
  })
  const name = config.contractName
  const pages = [page(450, 4, name, 3), page(350, 3, 'other', 2), page(250, 2, name, 1), page(150, 1, name, null)]
  const getUsage = vi.fn(async () => pages.shift()!)
  expect(await usageSince({ getUsage }, name, 200)).toMatchObject({ credits: 1, executions: 2, balance: 1 })
  expect(getUsage).toHaveBeenLastCalledWith(expect.objectContaining({ after_seq: 1 }))
})
