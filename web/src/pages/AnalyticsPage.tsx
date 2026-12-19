import { useState } from 'react'
import { ArrowUpRight, Copy, Download, RefreshCw } from 'lucide-react'
import { api, download, type Receipt, type Traction } from '../lib/api'
import { ErrorLine, Loading, useAction, useLoad, useNetwork } from '../lib/ui'
import { num, short, timestamp, useI18n } from '../i18n'
import { AuditDrawer } from '../components/AuditDrawer'

function Activity({ data }: { data: Traction }) {
  const { t } = useI18n()
  const series = data.dailySeries.slice(-14)
  const max = Math.max(1, ...series.map(day => day.executions))
  const step = 910 / Math.max(7, series.length)
  if (!series.length) return <p>{t('Daily activity will appear after the first execution.', '首次执行后将在此显示每日活动。')}</p>
  return <div className="table-wrap">
    <svg className="chart" viewBox="0 0 1000 230" role="img" aria-label={t('Daily executions', '每日执行次数')}>
      {[0, .25, .5, .75, 1].map(f => <g key={f}>
        <path d={`M60 ${190 - f * 150} H990`} stroke="#293039" />
        {Number.isInteger(max * f) && <text x="50" y={195 - f * 150} textAnchor="end">{num(max * f)}</text>}
      </g>)}
      {series.map((day, i) => {
        const h = day.executions / max * 150
        return <g key={day.date} transform={`translate(${67 + (i + .5) * step} 190)`} textAnchor="middle">
          <title>{day.date} · {num(day.executions)}</title>
          <rect x="-18" y={-h} width="36" height={h} rx="2" fill="var(--green)" />
          <text y={-h - 9} fill="#F4F1EA">{num(day.executions)}</text><text y="25">{day.date.slice(5)}</text>
        </g>
      })}
    </svg>
  </div>
}
export function AnalyticsPage() {
  const stats = useLoad(api.traction, 30000)
  const health = useNetwork()
  const { t, name } = useI18n()
  const [audit, inspect] = useState<{ receipt: Receipt, demo: boolean }>()
  const [copied, setCopied] = useState(false)
  const action = useAction()
  const data = stats.data
  if (!data) return stats.failure ? <ErrorLine value={stats.failure} retry={stats.reload} /> : <Loading />
  const live = data.mode === 'live'
  const metrics = [
    [t('Unique did:t3n', '独立 did:t3n'), num(data.uniqueDids), num(data.liveSessionDids) + t(' session DIDs', ' 个会话 DID')],
    [t('T3N credits consumed', '已用 T3N 积分'), num(data.totalCreditsConsumed), live ? t('Tenant charges', '租户费用') : t('Simulated credits', '模拟积分')],
    [t('TEE executions', 'TEE 执行次数'), num(data.totalExecutions), num(data.roomsCreated) + t(' rooms created', ' 个房间已创建')],
    [t('Deal match rate', '成交率'), num(data.matchRate) + '%', '$' + num(data.totalSealedVolumeUsd) + t(' matched USD', ' 成交额（美元）')],
  ]
  function exportReport(format: 'md' | 'json', copy = false) {
    void action.run(async () => {
      setCopied(false)
      const text = await api.report(format)
      if (copy) {
        try { await navigator.clipboard.writeText(text); setCopied(true) } catch { throw new Error('clipboard') }
      } else download(new Blob([text], { type: format === 'md' ? 'text/markdown' : 'application/json' }), 'blinddeal-traction.' + format)
    })
  }
  const records = [...data.recentReceipts.map(receipt => ({ receipt, demo: false })), ...data.showcaseReceipts.map(receipt => ({ receipt, demo: true }))]
  return <section className="page stack">
    <div className="row"><h1>{t('Traction proof', '使用数据与凭证')}</h1>
      <button className="btn" onClick={stats.reload}><RefreshCw />{t('Refresh', '刷新')}</button></div>
    <ErrorLine value={stats.failure} retry={stats.reload} />
    <div className="mode-line"><span className={'mode ' + data.mode}><i />{live ? t('Live T3N Testnet', 'T3N 真实测试网') : t('Enclave Simulator', '安全区模拟器')}</span>
      <code>{data.contractName}</code><code>WASM SHA-256 · {health?.wasmSha256 || '—'}</code></div>
    <div className="metrics kpis">{metrics.map(([label, value, detail]) => <div key={label}><div><span>{label}</span><strong>{value}</strong><small>{detail}</small></div></div>)}</div>
    <p>{t('Excluded demo records', '已排除的演示记录')} · {num(data.seedDemoCount)}. {t('One person can create multiple DIDs.', '同一人可创建多个 DID。')} {live ? t('Testnet costs exclude independent agent charges. Dashes mean unavailable.', '测试网费用不含独立智能体费用。横线表示数据不可用。') : t('Credits are simulated per successful invocation.', '按每次成功执行计算模拟积分。')}</p>
    <div className="row mt-6"><h2>{t('Daily executions', '每日执行次数')}</h2><small>{t('Last 14 active days · UTC', '最近 14 个活跃日 · UTC')}</small></div>
    <Activity data={data} />
    <h2 className="mt-6">{live ? t('Merkle-anchored receipts', '默克尔树存证') : t('Simulator receipts', '模拟器凭证')}</h2>
    <div className="table-wrap"><table><thead><tr><th>seq_no</th><th>{t('Outcome', '结果')}</th><th>{t('Claims digest', '声明摘要')}</th><th>{t('Cluster time', '集群时间')}</th><th>{t('Source', '来源')}</th></tr></thead>
      <tbody>{records.map(({ receipt: r, demo }) => <tr className="clickable" key={r.claims_digest_sha256} onClick={() => inspect({ receipt: r, demo })}>
        <td>#{r.seq_no}</td><td className={r.outcome === 'MATCHED' ? 'green' : 'danger'}>{name(r.outcome)}</td>
        <td><button className="link"><code>{short(r.claims_digest_sha256, 15)}</code><ArrowUpRight /></button></td>
        <td>{timestamp(r.cluster_timestamp)}</td><td>{demo ? t('Demo', '演示') : t('Session', '会话')}</td></tr>)}</tbody></table></div>
    {!records.length && <p>{t('No settlements yet.', '暂无结算记录。')}</p>}
    <h2 className="mt-6">{t('Active DID sample', '活跃 DID 样本')}</h2>
    <div className="table-wrap"><table><thead><tr><th>{t('Masked DID hash', '脱敏 DID 哈希')}</th><th>{t('Executions', '执行次数')}</th><th>{t('Credits', '积分')}</th></tr></thead>
      <tbody>{data.didActivitySample.map(row => <tr key={row.didHash}><td><code>{row.didHash}…</code></td><td>{num(row.txCount)}</td><td>{num(row.credits)}</td></tr>)}</tbody></table></div>
    {!data.didActivitySample.length && <p>{t('No session DIDs yet.', '暂无会话 DID。')}</p>}
    <h2 className="mt-6">{t('Export DoraHacks traction report', '导出 DoraHacks 使用报告')}</h2>
    <div className="actions">
      {(['json', 'md'] as const).map(f => <button className="btn" key={f} disabled={action.busy} onClick={() => exportReport(f)}><Download />{t('Download', '下载')} .{f}</button>)}
      <button className="btn" disabled={action.busy} onClick={() => exportReport('md', true)}><Copy />{copied ? t('Copied', '已复制') : t('Copy Markdown', '复制 Markdown')}</button>
    </div>
    <ErrorLine value={action.failure} />
    {audit && <AuditDrawer {...audit} mode={data.mode} close={() => inspect(undefined)} />}
  </section>
}
