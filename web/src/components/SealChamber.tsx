import { Bot, Cpu, Fingerprint, LockKeyhole, LockOpen } from 'lucide-react'
import { short, useI18n } from '../i18n'
import { CopyButton, Share, useNetwork } from '../lib/ui'
import { type Session, type View } from '../lib/api'

export function SealChamber({ view, session, partyA, house, running, link }: {
  view: View, session: Session, partyA: boolean, house: boolean, running: boolean, link: string
}) {
  const { t, name, tweet } = useI18n()
  const network = useNetwork()
  const { room, receipt } = view
  function party(a: boolean) {
    const sealed = a ? room.party_a_sealed : room.party_b_sealed
    const hash = a ? room.party_a_did_hash : room.party_b_did_hash
    return <div className="party">
      <h3>{!a && house ? <Bot /> : <Fingerprint />}{a ? t('Party A', '甲方') : house ? t('House Agent', '系统智能体') : t('Party B', '乙方')}{partyA === a && <small>{t('You', '你')}</small>}</h3>
      {hash ? <>
        <code title={hash}>{partyA === a ? short(session.did, 13) : 'DID # ' + short(hash)}</code>
        <span className={sealed ? 'tag amber' : 'tag'}>{sealed ? <LockKeyhole /> : <LockOpen />}{sealed ? t('Sealed', '已封存') : t('Open', '待封存')}</span>
        {sealed && <div className="redaction"><i /><i /><code>{t('[SEALED IN TEE]', '[已在 TEE 中封存]')}</code></div>}
      </> : <>
        <p>{t('Waiting for a counterparty', '等待对方加入')}</p>
        {room.status === 'OPEN' && <div className="actions"><CopyButton value={link} label={t('Copy invite link', '复制邀请链接')} /><Share href={tweet(view.mode, link)} /></div>}
      </>}
    </div>
  }
  return <section className={'panel chamber ' + (running ? 'running' : '')} aria-live="polite">
    {party(true)}
    <div className="core">
      <Cpu /><h3>{view.mode === 'live' ? t('Hardware enclave', '硬件安全区') : t('Enclave simulator', '安全区模拟器')}</h3>
      <code>{network?.contractName}</code>
      <div className="rounds">
        {(['opening', 'concession', 'locked'] as const).map((key, i) => {
          const round = receipt?.round_transcript[i]
          return <div key={key} className={round ? 'complete' : ''}><i />{name(key)}{round && <small>{name(round.seller_signal)} / {name(round.buyer_signal)}</small>}</div>
        })}
      </div>
      {receipt?.round_transcript.length === 3 && <small>{t('Seller / buyer signals', '卖方 / 买方信号')}</small>}
      {running && <p>{t('Negotiating…', '谈判中…')}</p>}
      <span className="tag" title={session.agentDid}><Bot />{t('Agent', '智能体')} {short(session.agentDid, 11)}</span>
      {receipt && <code>SHA-256 · {short(receipt.claims_digest_sha256)}</code>}
    </div>
    {party(false)}
  </section>
}
