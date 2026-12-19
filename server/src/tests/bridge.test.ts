import { expect, it, vi } from 'vitest'
import { loadConfig } from '../config.js'
import { agentGrants, executeContractAsUser } from '../t3n/client.js'
import { EnclaveSimulator } from '../t3n/simulator.js'

it.each([['auto', '', 'simulator'], ['auto', '  ', 'simulator'], ['auto', 'key', 'live'],
['live', '', 'live'], ['simulator', 'key', 'simulator']])('resolves mode %s with %s', (mode, key, want) => {
  expect(loadConfig({ T3N_MODE: mode, T3N_API_KEY: key })).toMatchObject({ mode: want, port: 8787, contractVersion: '0.1.0' })
})
const did = 'did:t3n:' + 'ab'.repeat(20), agentDid = 'did:t3n:' + 'cd'.repeat(20)
const contractName = 'z:' + '01'.repeat(20) + ':blinddeal'
it('scopes each grant to one safe function and pins the contract', () => {
  const grants = agentGrants(agentDid, contractName, '0.1.0')
  expect(grants.map(g => g.function)).toEqual(['negotiate-room', 'get-room-status'])
  for (const g of grants) expect(g).toMatchObject({ contract_id: contractName, grantee: agentDid, scopes: [] })
})
it('refuses delegated writes and missing grants before parsing private data', () => {
  const enclave = new EnclaveSimulator(':memory:')
  for (const fn of ['create-room', 'seal-mandate', 'burn-mandate', 'submit-benchmark'] as const)
    expect(() => enclave.execute(fn, {}, { did, actor: agentDid, grants: ['*'] })).toThrow(/direct/i)
  expect(() => enclave.execute('negotiate-room', { room_id: 'r' },
    { did, actor: agentDid, grants: ['get-room-status'] })).toThrow(/grant/i)
})
it('rejects extra input fields before any user SDK call', async () => {
  await expect(executeContractAsUser({ executeAndDecode: async () => { throw Error('network') } },
    'get-room-status', { room_id: 'r', extra: true }, loadConfig({ BLINDDEAL_CONTRACT_NAME: contractName })))
    .rejects.toMatchObject({ status: 400 })
})

it('applies inclusive expiry, retains owner erasure and denies outsider reads', () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(100000)
  try {
    const enclave = new EnclaveSimulator(':memory:')
    const id = { room_id: 'expiry' }
    enclave.execute('create-room', { ...id, title: 'Offer', template: 'salary', unit: 'year', currency: 'USD', expires_at: 200 }, { did })
    const bid = { ...id, mandate: { role: 'seller', reserve_value: 900, target_value: 950, flexibility_weight: .5 } }
    enclave.execute('seal-mandate', bid, { did })
    clock.mockReturnValue(200000)
    expect(enclave.execute('get-room-status', id, { did }).room.status).toBe('EXPIRED')
    expect(() => enclave.execute('seal-mandate', bid, { did })).toThrow(/closed/)
    expect(() => enclave.execute('get-room-status', id, { did: agentDid })).toThrow(/unavailable/)
    expect(enclave.execute('burn-mandate', id, { did }).party_a_sealed).toBe(false)
  } finally { clock.mockRestore() }
})
