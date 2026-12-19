import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { Bot, Flame, Fingerprint, RefreshCw, ScanLine, UserRoundPlus } from 'lucide-react'
import { api, didHash, roomInfo, useSessions, type Mandate, type View } from '../lib/api'
import { CopyButton, ErrorLine, Loading, Share, useAction, useNetwork } from '../lib/ui'
import { timestamp, useI18n } from '../i18n'
import { SealChamber } from '../components/SealChamber'
import { MandateForm } from '../components/MandateForm'
import { BearerReceiptCard } from '../components/BearerReceiptCard'
import { AuditDrawer } from '../components/AuditDrawer'

export function RoomPage() {
  const { roomId: id = '' } = useParams()
  const [session] = useSessions()
  const network = useNetwork()
  const { t, name, tweet } = useI18n()
  const { link, house } = roomInfo(id)
  const [view, setView] = useState<View | null>()
  const [hash, setHash] = useState('')
  const [editing, edit] = useState(false)
  const [audit, inspect] = useState(false)
  const [running, runAgent] = useState(false)
  const action = useAction()
  const validId = /^[a-zA-Z0-9_.-]{1,128}$/.test(id) && id !== '.' && id !== '..'
  async function read() {
    if (!session) return
    // Status is metered and participant-only. A new invitee joins by sealing.
    const [list, identity] = await Promise.all([api.rooms(session), didHash(session.did)])
    setHash(identity)
    if (!list.rooms.some(r => r.room_id === id)) { setView(null); return }
    setView(await api.room(session, id))
  }
  useEffect(() => { if (session && validId) void action.run(read) }, [session, id])
  if (!validId) return <section className="page"><p>{t('Invalid room link.', '房间链接无效。')}</p></section>
  if (!session) return <section className="page narrow stack">
    <h1>{t('Join a private room', '加入私密房间')}</h1>
    <code>{id}</code><p>{t('Mint a temporary identity to join, or choose a saved DID from the identity menu.', '创建临时身份以加入房间，或从身份菜单中选择已有 DID。')}</p>
    <button className="btn primary" disabled={action.busy} onClick={() => action.run(async () => { await api.mint('Party B') })}><Fingerprint />{t('Join with a new DID', '使用新 DID 加入')}</button>
    <ErrorLine value={action.failure} />
  </section>
  if (view === undefined) return action.failure ? <ErrorLine value={action.failure} retry={() => action.run(read)} /> : <Loading />
  const room = view?.room
  const receipt = view?.receipt
  const partyA = room?.party_a_did_hash === hash
  const sealed = partyA ? room?.party_a_sealed : room?.party_b_sealed
  const waiting = partyA && room?.status === 'OPEN' && !room.party_b_did_hash
  const closed = room?.status === 'MATCHED' || room?.status === 'EXPIRED' || !!(room?.expires_at && room.expires_at <= Date.now() / 1000)
  const canEdit = !closed && (!sealed || editing)
  function seal(mandate: Mandate) {
    void action.run(async () => {
      const result = await api.seal(session!, id, mandate)
      setView({ ...result, receipt: null })
      edit(false)
    })
  }
  function negotiate() {
    if (!room) return
    void action.run(async () => {
      runAgent(true)
      try {
        const result = await api.negotiate(session!, id)
        setView({ ...result, room: { ...room, status: result.receipt.outcome, round_count: result.receipt.round_transcript.length } })
      } finally { runAgent(false) }
    })
  }
  function burn() {
    if (!confirm(t('Delete your sealed mandate? You cannot recover it. Any existing receipt will remain.', '确定销毁你的委托？销毁后无法恢复，已有凭证将保留。'))) return
    void action.run(async () => {
      const result = await api.burn(session!, id)
      setView({ ...result, receipt: receipt ?? null })
      edit(false)
    })
  }
  return <section className="page stack">
    <div className="row">
      <div><h1>{room ? name(room.title) : t('Join as Party B', '作为乙方加入')}</h1>
        <p className="mt-2">{room ? [room.currency, name(room.unit), name(room.status), room.expires_at && timestamp(room.expires_at)].filter(Boolean).join(' · ') : id}</p></div>
      <button className="btn" disabled={action.busy} onClick={() => action.run(read)}><RefreshCw className={action.busy ? 'animate-spin' : ''} />{t('Refresh room', '刷新房间')}</button>
    </div>
    {view && <SealChamber view={view} session={session} partyA={partyA} house={house} running={running} link={link} />}
    {waiting && <div className="invite actions">
      <input readOnly aria-label={t('Invite URL', '邀请链接')} value={link} onFocus={e => e.target.select()} />
      <CopyButton value={link} label={t('Copy invite link', '复制邀请链接')} />
      <button className="btn" disabled={action.busy} onClick={() => action.run(async () => { await api.mint('Party B') })}><UserRoundPlus />{t('Try Party B in New DID', '用新 DID 体验乙方')}</button>
      <Share href={tweet(view!.mode, link)} />
    </div>}
    {!view && <p className="note">{t('Only participants can read this room. Confirm the currency, unit and opposite role with the host before sealing. If this seat is taken, switch to a participating DID.', '仅参与者可查看此房间。封存前请与发起人确认币种、单位和相对角色。若席位已被占用，请切换至参与者身份。')}</p>}
    {view && receipt && <BearerReceiptCard receipt={receipt} mode={view.mode} />}
    {room?.status === 'OPEN' && sealed && <p>{t('Your mandate is sealed. Refresh after the other party seals. Status reads are metered.', '你的委托已封存。对方封存后请刷新，查询状态会计费。')}</p>}
    {room?.status === 'NO_DEAL' && !closed && <p>{house ? t('Re-seal to try again with the House Agent.', '重新封存即可再次挑战系统智能体。') : t('Retrying clears this receipt and requires both parties to seal again.', '重试会清除此凭证，双方均需重新封存。')}</p>}
    {view && <div className="actions">
      {room?.status === 'READY' && !editing && <button className="btn primary" disabled={action.busy} onClick={negotiate}><Bot />{t('Run Delegated AI Negotiation', '运行受托 AI 谈判')}</button>}
      {sealed && !closed && <button className="btn" disabled={action.busy} onClick={() => edit(!editing)}>{editing ? t('Cancel', '取消') : t('Re-seal mandate', '重新封存委托')}</button>}
      {sealed && <button className="btn danger" disabled={action.busy} onClick={burn}><Flame />{t('Burn mandate', '销毁委托')}</button>}
      <button className="btn" onClick={() => inspect(true)}><ScanLine />{t('Inspect cryptographic audit', '查看加密审计')}</button>
    </div>}
    {canEdit && <div className="narrow"><MandateForm key={String(sealed)} partyA={partyA} house={house && partyA} busy={action.busy} seal={seal} reseal={!!sealed} /></div>}
    <ErrorLine value={action.failure} />
    {audit && view && <AuditDrawer receipt={receipt} mode={view.mode} close={() => inspect(false)} />}
    {!network && <p>{t('Checking network…', '正在检查网络…')}</p>}
  </section>
}
