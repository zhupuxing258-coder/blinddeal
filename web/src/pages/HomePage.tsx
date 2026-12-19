import { Link, useNavigate } from 'react-router-dom'
import { Activity, ArrowRight, ArrowUpRight, Bot, Clock3, Coins, Cpu, FileCheck2, Fingerprint, LockKeyhole, Play, ShieldCheck, UsersRound } from 'lucide-react'
import { api, ensure, type ChallengeId } from '../lib/api'
import { ErrorLine, Loading, useAction, useLoad } from '../lib/ui'
import { num, short, useI18n } from '../i18n'

function Diagram({ id }: { id: ChallengeId }) {
  return <svg viewBox="0 0 160 140" className={'diagram ' + id} aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1">
    {id === 'senior-ai-offer' ? Array.from({ length: 19 }, (_, i) =>
      <ellipse key={i} cx="80" cy="70" rx="55" ry="25" transform={`rotate(${i * 9.5} 80 70)`} />)
      : id === 'audit-quote' ? Array.from({ length: 8 }, (_, i) =>
        <path key={i} transform={`translate(0 ${i * 7})`} d="M80 13 138 45 80 77 22 45Z" fill="#13171d" />)
      : Array.from({ length: 5 }, (_, i) =>
        <g key={i} transform={`translate(${16 + i * 23} ${96 - i * 17})`}>
          <path d={`M0 0 13 -7 26 0 13 7Z M0 0v${14 + 15 * i}l13 7 13 -7V0M13 7v${14 + 15 * i}`} fill="#13171d" />
        </g>)}
  </svg>
}
export function HomePage() {
  const { t, name } = useI18n()
  const catalog = useLoad(api.templates)
  const stats = useLoad(api.traction, 30000)
  const data = stats.data
  const action = useAction()
  const go = useNavigate()
  const live = catalog.data?.mode === 'live'
  const launch = (soloChallengeId: ChallengeId) => action.run(async () => {
    const { room } = await api.create(await ensure(catalog.data?.mode), { soloChallengeId })
    go('/room/' + room.room_id)
  })
  const metrics = [
    [Fingerprint, num(data?.uniqueDids), t('Unique did:t3n', '独立 did:t3n')],
    [Activity, num(data?.totalExecutions), t('TEE executions', 'TEE 执行次数')],
    [Coins, num(data?.totalCreditsConsumed), t('Credits consumed', '已用积分')],
    [ShieldCheck, '0 B', t('Reserve disclosure policy', '底价披露规则')],
  ] as const
  const stages = [
    [Fingerprint, t('Seal your mandate', '封存委托'), t('Your DID signs off on your limits. Only you can change them.', '以自己的 DID 确认底线，只有你能修改。'), 'did:t3n'],
    [Cpu, t('Negotiate in private', '私密谈判'), t('The contract compares both mandates and calculates a weighted Nash settlement.', '合约比对双方委托，按加权纳什模型计算成交价。'), 'z:<tid>:sealed_bids'],
    [FileCheck2, t('Keep the receipt', '保留凭证'), t('A SHA-256 digest binds the outcome to the room and execution record.', 'SHA-256 摘要将结果与房间及执行记录关联。'), 'kv_store::set_claims_digest'],
  ] as const
  const receipts = data?.recentReceipts.length ? data.recentReceipts : data?.showcaseReceipts
  return <>
    <section className="hero">
      <div>
        <h1>{t('Negotiate without', '底价保密，')}<br />{t('blinking', '安心谈判')}<span>.</span></h1>
        <p>{t('Let AI agents find a fair deal inside a Terminal 3 secure enclave, without revealing your bottom line.', '让 AI 智能体在 Terminal 3 安全区内寻找公平的成交方案，全程保密你的谈判底线。')}</p>
        <div className="actions">
          <button className="btn primary" disabled={action.busy || !catalog.data?.soloChallenges[0]?.available}
            onClick={() => launch('senior-ai-offer')}><Play fill="currentColor" />{t('Launch 30-Sec Solo Challenge', '开启 30 秒单人挑战')}</button>
          <Link className="btn" to="/new"><UsersRound />{t('Create Double-Blind Room', '创建双盲房间')}</Link>
        </div>
        <ErrorLine value={action.failure} />
      </div>
      <img className="hardware" src="/enclave.svg" alt="" />
    </section>
    <section className="metrics" aria-label={t('Traction', '使用数据')}>
      {metrics.map(([Icon, value, label]) => <div key={label}><Icon /><div><strong>{value}</strong><span>{label}</span></div></div>)}
    </section>
    <ErrorLine value={stats.failure} retry={stats.reload} />
    <section className="section" id="arena">
      <div className="row section-title"><h2>{t('Solo arena', '单人竞技场')}</h2><p className="inline-flex items-center gap-2"><Clock3 />{t('30 sec', '30 秒')}<span className="muted">/</span><Bot />{t('vs. House Agent', '对战系统智能体')}</p></div>
      <ErrorLine value={catalog.failure} retry={catalog.reload} />
      {!catalog.data && !catalog.failure && <Loading />}
      {live && <p>{t('Solo challenges authenticate your real did:t3n on T3N Testnet and spar against a local House Agent; two-party rooms settle directly inside the hardware TEE contract.', '单人挑战会在真实 T3N 测试网签发你的独立 did:t3n 并与本地系统智能体对战；双人房间直接进入硬件 TEE 合约结算。')}</p>}
      <div className="three">
        {catalog.data?.soloChallenges.map(c => <button key={c.id} className="challenge panel" onClick={() => launch(c.id)} disabled={action.busy || !c.available}>
          <Diagram id={c.id} />
          <strong>{name(c.title)}</strong>
          <span>{c.currency} / {name(c.unit)}</span>
          <b>{t('Start challenge', '开始挑战')}<ArrowRight /></b>
        </button>)}
      </div>
    </section>
    <section className="section">
      <h2>{t('How Terminal 3 protects your terms', 'Terminal 3 如何保护你的条款')}</h2>
      <div className="three stages">{stages.map(([Icon, title, desc, code]) =>
        <div key={code}><Icon /><h3>{title}</h3><p>{desc}</p><code>{code}</code></div>)}</div>
    </section>
    <section className="section">
      <div className="row section-title"><h2>{data?.recentReceipts.length ? t('Recent receipts', '最新凭证') : t('Demo receipts', '演示凭证')}</h2>
        <Link to="/analytics" className="link">{t('Traction proof', '使用数据')}<ArrowUpRight /></Link></div>
      {receipts?.slice(0, 3).map(r => <Link key={r.claims_digest_sha256} className="receipt-line" to="/analytics">
        <span><LockKeyhole />#{r.seq_no}</span><code>{short(r.claims_digest_sha256, 14)}</code>
        <span className={r.outcome === 'MATCHED' ? 'green' : 'danger'}>{name(r.outcome)}</span><ArrowUpRight /></Link>)}
      {receipts?.length === 0 && <p>{t('Settled rooms will appear here.', '结算后的房间将显示在这里。')}</p>}
    </section>
  </>
}
