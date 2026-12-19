import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createApp } from '../../server/src/app.ts'
import { loadConfig } from '../../server/src/config.ts'
import { api, activate, checkClaims, didHash, ensure } from '../src/lib/api.ts'

test('web client against the in-memory Express simulator', async t => {
  const config = loadConfig({ T3N_MODE: 'simulator' })
  const server = createApp({ config, statePath: ':memory:' }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const fetch = globalThis.fetch
  t.mock.method(globalThis, 'fetch', (url, options) => fetch(new URL(url, origin), options))
  t.after(() => { server.closeAllConnections(); server.close() })
  const health = await api.health()
  assert.equal(health.mode, 'simulator')
  const [a, same] = await Promise.all([ensure(health.mode), ensure(health.mode)])
  assert.equal(a.did, same.did)
  assert.equal((await api.me(a)).did, a.did)
  const email = 'party@example.com'
  const otp = await api.start(email)
  const b = await api.verify(email, otp.demoCode, otp.challengeId)
  assert.notEqual(a.did, b.did)
  activate(a)
  assert.equal((await ensure()).did, a.did)
  const catalog = await api.templates()
  assert.equal(catalog.templates.length, 5)
  for (const c of catalog.soloChallenges) {
    const { room } = await api.create(a, { soloChallengeId: c.id })
    assert.equal(room.party_b_sealed, true)
  }
  const { room } = await api.create(a, { title: 'QA', template: 'salary', currency: 'USD', unit: 'year' })
  const id = room.room_id
  assert.equal(room.party_a_did_hash, await didHash(a.did))
  await assert.rejects(api.room(b, id), { status: 404 })
  const seller = {
    role: 'seller', reserve_value: 125001, target_value: 155002, flexibility_weight: .5,
    must_haves: ['private requirement'], hard_nos: ['private objection'],
  }
  const buyer = { role: 'buyer', reserve_value: 100120, target_value: 89005, flexibility_weight: .4, must_haves: [], hard_nos: [] }
  await api.seal(a, id, seller)
  await api.seal(b, id, buyer)
  const failed = (await api.negotiate(b, id)).receipt
  assert.equal(failed.outcome, 'NO_DEAL')
  assert.equal(await checkClaims(failed), true)
  await api.seal(a, id, seller)
  await api.seal(b, id, { ...buyer, reserve_value: 145200 })
  const { receipt } = await api.negotiate(a, id)
  assert.equal(receipt.outcome, 'MATCHED')
  assert.equal(await checkClaims(receipt), true)
  assert.equal(await checkClaims({ ...receipt, seq_no: receipt.seq_no + 1 }), false)
  assert.deepEqual((await api.room(b, id)).receipt, receipt)
  assert.equal((await api.burn(a, id)).room.party_a_sealed, false)
  const benchmark = await api.submit(a, { category: 'salary', role: 'ai engineer', region: 'us', annual_usd: 127492 })
  assert.equal(benchmark.status, 'ready')
  assert.equal((await api.summary()).k, 5)
  const stats = await api.traction()
  assert.equal(stats.liveSessionDids, 2)
  assert.equal(stats.recentReceipts.length, 1)
  const report = await api.report('json')
  assert.equal(JSON.parse(report).dealsMatched, 1)
  const markdown = await api.report('md')
  assert.match(markdown, /DoraHacks/)
  for (const output of [await api.rooms(b), await api.room(b, id), stats, report, markdown, await api.summary()]) {
    assert.doesNotMatch(JSON.stringify(output), /reserve_value|target_value|must_haves|hard_nos|secret_terms|annual_usd|private requirement|private objection/)
  }
})
