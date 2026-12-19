import type { T3nClient } from '@terminal3/t3n-sdk'
import type { Config } from './config.js'
import { ApiError, cohortKey, didHash, now, parseInput, type Action, type Output } from './protocol.js'
import { agentGrants, delegated, executeContractAsAgent, executeContractAsUser, fetchLiveUsageReport } from './t3n/client.js'
import { Ledger, emptyLedger, roomKey, track } from './t3n/ledger.js'
import { EnclaveSimulator, simulatorAgent } from './t3n/simulator.js'

export type Session = {
  did: string, displayName: string, expiresAt: number, t3n?: T3nClient, granted?: boolean,
  startedAt: number, credits: number, executions: number, queue: Promise<void>
}

// The Testnet index retains only validated public contract results. Private
// arguments are never copied into this state or used to estimate charges.
class LiveIndex extends Ledger {
  record(fn: Action, did: string, agentDid: string, request: unknown, result: Output<Action>) {
    const subject = didHash(did)
    this.transact(s => {
      const receipt = 'outcome' in result ? result : undefined
      track(s, fn, subject, receipt ? didHash(agentDid) : subject, 0, now(), receipt)
      if ('outcome' in result) {
        const key = roomKey(result.room_id)
        s.receipts[key] = result
        const room = s.rooms[key]
        if (room) {
          room.status = result.outcome
          room.round_count = result.round_transcript.length
        }
      } else if ('room' in result || 'room_id' in result) {
        const room = 'room' in result ? result.room : result
        const key = roomKey(room.room_id)
        s.rooms[key] = room
        if ('receipt' in result && result.receipt) s.receipts[key] = result.receipt
        if (!['MATCHED', 'NO_DEAL'].includes(room.status)) delete s.receipts[key]
      } else {
        const key = cohortKey(parseInput('submit-benchmark', request))
        s.submissions[key + ':' + subject] = true
        if (result.status === 'ready') s.bands[key] = result.band
      }
    })
  }
}

export class Desk {
  readonly ledger: EnclaveSimulator | LiveIndex
  readonly arena: EnclaveSimulator
  readonly agentDid: string
  private usage?: { until: number, value: ReturnType<typeof fetchLiveUsageReport> }
  constructor(readonly config: Config, path: string) {
    if (config.mode === 'simulator') {
      const sim = new EnclaveSimulator(path)
      this.ledger = sim
      this.arena = sim
    } else {
      this.ledger = new LiveIndex(path, emptyLedger('live:' + config.contractName))
      this.arena = new EnclaveSimulator(path === ':memory:' ? ':memory:' : path.replace(/\.json$/, '-arena.json'))
    }
    this.agentDid = config.mode === 'simulator' ? simulatorAgent : config.agentDid
  }
  isArenaRoom(roomId: string) {
    return this.config.mode === 'live' && this.arena.hasRoom(roomId)
  }
  async call<K extends Action>(session: Session, fn: K, input: unknown): Promise<Output<K>> {
    const { did, t3n } = session
    if (this.ledger instanceof EnclaveSimulator) {
      const before = this.ledger.activity(did)
      const result = this.ledger.execute(fn, input, fn === 'negotiate-room'
        ? { did, actor: this.agentDid, grants: delegated } : { did })
      session.credits += this.ledger.activity(did).credits - before.credits
      session.executions++
      return result
    }
    if (!t3n) throw new ApiError(401, 'Testnet session required')
    const ledger = this.ledger
    // Session encryption is stateful. Serialize calls on a single SDK client.
    const task = session.queue.then(async () => {
      let result: Output<K>
      if (fn === 'negotiate-room') {
        if (!this.config.agentApiKey || !this.config.agentDid || !this.config.contractName || !this.config.contractId)
          throw new ApiError(503, 'Agent configuration incomplete')
        if (!session.granted) {
          await t3n.addMemberDelegationGrants(agentGrants(this.agentDid, this.config.contractName, this.config.contractVersion))
          session.granted = true
        }
        const receipt = await executeContractAsAgent(did, 'negotiate-room', input, this.config)
        if (!receipt.is_delegated || receipt.executor_did_hash !== didHash(this.agentDid) ||
          receipt.contract_id !== this.config.contractId)
          throw new ApiError(502, 'Invalid agent attribution')
        result = receipt as Output<K>
      } else result = await executeContractAsUser(t3n, fn, input, this.config)
      const view = 'room' in result ? result.room : result
      if ('party_a_did_hash' in view && view.party_a_did_hash !== didHash(did) && view.party_b_did_hash !== didHash(did))
        throw new ApiError(502, 'Unexpected participant attribution')
      ledger.record(fn, did, this.agentDid, input, result)
      session.executions++
      return result
    })
    session.queue = task.then(() => { }, () => { })
    return task
  }
  async analytics() {
    const data = this.ledger.traction()
    if (this.config.mode === 'simulator') return {
      ...data, mode: 'simulator' as const,
      creditSource: 'Simulated credits per successful invocation', contractName: 'z:simulator:blinddeal'
    }
    if (!this.usage || this.usage.until <= now()) {
      this.usage = { until: now() + 60, value: fetchLiveUsageReport(this.config) }
    }
    const usage = await this.usage.value.catch(() => null)
    const liveCredits = usage
      ? (usage.credits > 0 ? usage.credits : (usage.balance >= 0 && usage.balance < 20000 ? Math.round((20000 - usage.balance) * 100) / 100 : 0))
      : null
    const arenaData = this.arena.traction()
    const combinedExecutions = data.totalExecutions + arenaData.totalExecutions
    const combinedRooms = data.roomsCreated + arenaData.roomsCreated
    const combinedMatched = data.dealsMatched + arenaData.dealsMatched
    const combinedVolume = data.totalSealedVolumeUsd + arenaData.totalSealedVolumeUsd
    const didMap = new Map<string, { didHash: string, txCount: number, credits: number | null }>()
    for (const row of [...data.didActivitySample, ...arenaData.didActivitySample]) {
      const prev = didMap.get(row.didHash)
      didMap.set(row.didHash, { didHash: row.didHash, txCount: (prev?.txCount ?? 0) + row.txCount, credits: null })
    }
    const dayMap = new Map<string, number>()
    for (const d of [...data.dailySeries, ...arenaData.dailySeries]) {
      dayMap.set(d.date, (dayMap.get(d.date) ?? 0) + d.executions)
    }
    const combinedReceipts = [...data.recentReceipts, ...arenaData.recentReceipts]
      .sort((a, b) => b.cluster_timestamp - a.cluster_timestamp).slice(0, 20)
    return {
      ...data,
      uniqueDids: Math.max(data.uniqueDids, didMap.size),
      liveSessionDids: Math.max(data.liveSessionDids, didMap.size),
      totalExecutions: combinedExecutions,
      roomsCreated: combinedRooms,
      dealsMatched: combinedMatched,
      matchRate: combinedRooms ? Math.round((combinedMatched / combinedRooms) * 100) : 0,
      totalSealedVolumeUsd: combinedVolume,
      recentReceipts: combinedReceipts,
      showcaseReceipts: data.showcaseReceipts.length ? data.showcaseReceipts : arenaData.showcaseReceipts,
      mode: 'live' as const, contractName: this.config.contractName,
      creditSource: 'Live T3N Testnet tenant metering & balance delta (20,000 sandbox grant minus live available balance).',
      totalCreditsConsumed: liveCredits,
      dailySeries: [...dayMap.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, executions]) => ({ date, credits: null, executions })),
      didActivitySample: [...didMap.values()].sort((a, b) => b.txCount - a.txCount)
    }
  }
}
