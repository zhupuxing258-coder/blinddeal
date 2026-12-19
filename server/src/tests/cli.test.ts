import { expect, it, vi } from 'vitest'
import { TenantClient } from '@terminal3/t3n-sdk'
import { parseEnv } from 'node:util'
import { configureMaps, descriptor, updateEnv, fundingAmount } from '../t3n/cli.js'

it('emits real tenant SDK map requests with both ACLs restricted to the registered id', async () => {
  const tenant = new TenantClient({ tenantDid: 'did:t3n:' + '01'.repeat(20) })
  const rpc = vi.spyOn(tenant, 'executeControl').mockImplementation(async (fn) =>
    fn === 'map-get-status' ? { status: 'absent' } : {})
  await configureMaps(tenant, 37)
  const creates = rpc.mock.calls.filter(([fn]) => fn === 'map-create').map(([, payload]) => payload)
  expect(creates).toEqual(['rooms', 'sealed_bids', 'receipts', 'benchmarks'].map(tail => expect.objectContaining({
    map_name: 'z:' + '01'.repeat(20) + ':' + tail, visibility: 'private', writers: { only: [37] }, readers: { only: [37] },
  })))
  const name = 'z:' + '01'.repeat(20) + ':blinddeal'
  await tenant.contracts.setDescriptor({ tail: 'blinddeal', version: '0.1.0', descriptor: descriptor(name, '0.1.0') })
  expect(rpc).toHaveBeenCalledWith('set-descriptor', expect.objectContaining({
    name, version: '0.1.0', descriptor: expect.objectContaining({
      functions: [
        expect.objectContaining({ name: 'negotiate-room', mutates: true }),
        expect.objectContaining({ name: 'get-room-status', mutates: false }),
      ]
    }),
  }))
})

it('preserves unrelated .env lines and handles repeated updates', () => {
  const name = 'z:' + 'ab'.repeat(20) + ':blinddeal'
  const updated = updateEnv('# keep\r\nT3N_API_KEY=demo\r\nBLINDDEAL_CONTRACT_ID=\r\n', 37, name)
  expect(parseEnv(updated)).toEqual({ T3N_API_KEY: 'demo', BLINDDEAL_CONTRACT_ID: '37', BLINDDEAL_CONTRACT_NAME: name })
  expect(updated).toContain('# keep\r\n')
  expect(updateEnv(updated, 37, name)).toBe(updated)
})

it('converts positive funding to base units and rejects invalid amounts', () => {
  expect(fundingAmount()).toBe(300000000)
  expect(fundingAmount('2.5')).toBe(2500000)
  for (const bad of ['-1', '0', 'Infinity', 'NaN', '1e100']) expect(() => fundingAmount(bad)).toThrow()
})
