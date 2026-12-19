import { Download, FileCheck2, ShieldCheck } from 'lucide-react'
import { download, type Mode, type Receipt } from '../lib/api'
import { ErrorLine, Share, useAction } from '../lib/ui'
import { num, timestamp, useI18n } from '../i18n'

export function BearerReceiptCard({ receipt: r, mode }: { receipt: Receipt, mode: Mode }) {
  const { t, name, modeName, coaching, tweet } = useI18n()
  const action = useAction()
  const matched = r.outcome === 'MATCHED'
  const value = matched ? [num(r.agreed_value), r.agreed_terms.currency, '/', name(r.agreed_terms.unit)].join(' ')
    : r.reason_code === 'NO_OVERLAP' ? t('Gap band', '差距范围') + ' · ' + name(r.gap_band)
    : t('Conflicting terms', '冲突条款') + ' · ' + r.conflict_count
  const detail = matched ? t('Fairness index', '公平指数') + ' · ' + r.fairness_index + '/100' : coaching(r)
  const sealed = t('Zero slack exposed', '未公开让步空间')
  const powered = t('Powered by Terminal 3 TEE', '由 Terminal 3 TEE 提供技术支持')
  async function render() {
    const canvas = document.createElement('canvas')
    canvas.width = 1200
    canvas.height = 630
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('png')
    const accent = matched ? '#10B981' : '#EF4444'
    const paper = '#F4F1EA', muted = '#9BA3B0'
    function line(y: number, color: string, width = 1) {
      ctx!.fillStyle = color
      ctx!.fillRect(64, y, 1072, width)
    }
    function print(text: string, y: number, size: number, color = paper, mono = false, right = false) {
      ctx!.fillStyle = color
      ctx!.font = (mono ? '500 ' : '600 ') + size + 'px ' + (mono ? '"JetBrains Mono", monospace' : '"Space Grotesk", Arial, sans-serif')
      ctx!.textAlign = right ? 'right' : 'left'
      ctx!.fillText(text, right ? 1136 : 64, y, 1072)
    }
    ctx.fillStyle = '#0B0D10'
    ctx.fillRect(0, 0, 1200, 630)
    line(40, accent, 4)
    print('BlindDeal', 102, 38)
    print(modeName(mode) + '   /   #' + r.seq_no, 100, 24, muted, true, true)
    line(132, '#384046')
    print(name(r.outcome), 199, 32, accent, true)
    print(value, 291, 68)
    print(detail, 350, 26, muted)
    print(sealed, 402, 25, '#34D399')
    line(435, '#384046')
    print('claims_digest_sha256', 478, 20, muted, true)
    print(r.claims_digest_sha256, 519, 24, paper, true)
    print(powered, 585, 22, muted)
    print(timestamp(r.cluster_timestamp), 585, 21, muted, true, true)
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
    if (!blob) throw new Error('png')
    download(blob, 'blinddeal-' + r.seq_no + '.png')
  }
  return <article className={'bond panel pad stack ' + (matched ? 'matched' : 'failed')}>
    <div className="row"><h2><FileCheck2 />{name(r.outcome)}</h2><code>{modeName(mode)} · seq_no {r.seq_no}</code></div>
    <strong className="amount">{value}</strong>
    <div className="row"><p>{detail}</p><span className="tag green"><ShieldCheck />{sealed}</span></div>
    <div className="divided"><small>claims_digest_sha256</small><code className="block mt-1">{r.claims_digest_sha256}</code></div>
    <div className="row"><code>cluster_timestamp · {timestamp(r.cluster_timestamp)}</code><small>{powered}</small></div>
    <div className="actions"><button className="btn" disabled={action.busy} onClick={() => action.run(render)}><Download />{t('Download PNG Card', '下载 PNG 凭证')}</button>
      <Share href={tweet(mode, location.origin, r.outcome)} /></div>
    <ErrorLine value={action.failure} />
  </article>
}
