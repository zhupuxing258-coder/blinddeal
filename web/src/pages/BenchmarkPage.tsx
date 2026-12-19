import { useState } from 'react'
import { LockKeyhole } from 'lucide-react'
import { api, ensure, useSessions, validText, type BenchmarkResult } from '../lib/api'
import { ErrorLine, Loading, useAction, useLoad } from '../lib/ui'
import { num, useI18n } from '../i18n'

function band(s: string) {
  return s.endsWith('+') ? '$' + num(parseInt(s)) + '+' : s.split('-').map(v => '$' + num(+v)).join(' – ')
}
const roles = ['ai engineer', 'software engineer', 'smart contract auditor']
const regions = ['us', 'global']
const labels: Record<string, string> = {
  'ai engineer': 'AI Engineer', 'software engineer': 'Software Engineer', 'smart contract auditor': 'Smart Contract Auditor',
  us: 'US', global: 'Global', salary: 'Annual salary', rate: 'Hourly rate',
}
export function BenchmarkPage() {
  const summary = useLoad(api.summary)
  const action = useAction()
  const [session] = useSessions()
  const { t, zh, name } = useI18n()
  const [category, categoryChange] = useState('salary')
  const [role, roleChange] = useState('ai engineer')
  const [region, regionChange] = useState('us')
  const [result, show] = useState<{ owner: string, data: BenchmarkResult, group: string[] }>()
  const data = result?.owner === session?.did ? result?.data : undefined
  const valid = [role, region].every(s => validText(s) && !s.includes(':'))
  const k = summary.data?.k ?? 5
  function choose(c: string, r: string, g: string) {
    categoryChange(c); roleChange(r); regionChange(g); show(undefined); action.clear()
  }
  const display = (s: string) => !zh && Object.hasOwn(labels, s) ? labels[s]! : name(s)
  const keyFor = (value: string, options: string[]) => options.find(s => display(s) === value) ?? value
  return <section className="page stack">
    <h1>{t('Blind benchmarks', '匿名市场基准')}</h1>
    <p>{t('Compare pay or rates privately. Each DID can submit one value per cohort.', '私密比较薪酬或费率，每个 DID 在每组仅可提交一个数值。')}</p>
    <div className="bench-grid">
      <form className="panel pad stack" key={session?.did} autoComplete="off" onSubmit={e => {
        e.preventDefault()
        const amount = e.currentTarget.elements.namedItem('amount') as HTMLInputElement
        const annual_usd = amount.valueAsNumber
        if (!valid || !(annual_usd > 0)) return
        amount.value = ''
        show(undefined)
        void action.run(async () => {
          const s = await ensure(summary.data?.mode)
          const data = await api.submit(s, { category, role: role.trim(), region: region.trim(), annual_usd })
          show({ owner: s.did, data, group: [category, role, region] })
          summary.reload()
        })
      }}>
        <fieldset disabled={action.busy} className="stack">
          <label>{t('Category', '类别')}<select value={category} onChange={e => e.target.value === 'rate' ? choose('rate', 'smart contract auditor', 'global') : choose('salary', 'ai engineer', 'us')}>
            <option value="salary">{t('Annual salary', '年薪')}</option><option value="rate">{t('Hourly rate', '时薪')}</option>
          </select></label>
          <div className="pair">
            <label>{t('Role', '岗位')}<input required list="roles" value={display(role)} onChange={e => roleChange(keyFor(e.target.value, roles))} /></label>
            <label>{t('Region', '地区')}<input required list="regions" value={display(region)} onChange={e => regionChange(keyFor(e.target.value, regions))} /></label>
          </div>
          <datalist id="roles">{roles.map(s => <option key={s}>{display(s)}</option>)}</datalist>
          <datalist id="regions">{regions.map(s => <option key={s}>{display(s)}</option>)}</datalist>
          {!valid && <p className="danger">{t('Enter a role and region without colons, up to 256 bytes each.', '请输入岗位和地区，不含冒号，每项最多 256 字节。')}</p>}
          <label>{category === 'salary' ? t('Annual compensation (USD)', '年薪（美元）') : t('Hourly rate (USD)', '时薪（美元）')}
            <input type="number" name="amount" min="0" step="any" required onInput={e => e.currentTarget.setCustomValidity(e.currentTarget.valueAsNumber > 0 ? '' : t('Enter a positive value.', '请输入正数。'))} /></label>
          <button className="btn primary" disabled={!valid}><LockKeyhole />{t('Seal into benchmark pool', '封存至基准池')}</button>
        </fieldset>
        <ErrorLine value={action.failure} />
      </form>
      <div className="gauge stack" aria-live="polite">
        <h2>{t('Your percentile', '你的百分位')}</h2>
        {data && <p>{result?.group.map(display).join(' · ')}</p>}
        <strong>{data?.status === 'ready' ? data.percentile + '%' : '—'}</strong>
        <progress max="100" value={data?.status === 'ready' ? data.percentile : 0} aria-label={t('Percentile', '百分位')} />
        {data?.status === 'ready' ? <>
          <h3>{t('Median band', '中位数区间')} · {band(data.band)}</h3>
          <p>{t('Cohort size', '样本人数')} ≥ {k}</p>
          <p>{!zh ? data.tip : data.percentile < 50 ? '参考市场薪酬区间，讨论相同职责的报酬。' : '记录你的工作成果，并在还价前比较整体待遇。'}</p>
        </> : <p>{data ? t('Collecting more entries. ', '正在收集更多样本。') : ''}{t('Results require at least ', '至少需要 ')}{k}{t(' distinct identities. Individual submissions stay private.', ' 个不同身份才会显示结果。个人数据不会公开。')}</p>}
      </div>
    </div>
    <h2 className="mt-8">{t('Market bands', '市场区间')}</h2>
    <ErrorLine value={summary.failure} retry={summary.reload} />
    {!summary.data && !summary.failure && <Loading />}
    <div className="table-wrap"><table><thead><tr><th>{t('Role', '岗位')}</th><th>{t('Region', '地区')}</th><th>{t('Category', '类别')}</th><th>{t('Median band', '中位数区间')}</th><th>{t('Cohort', '样本组')}</th></tr></thead>
      <tbody>{summary.data?.cohorts.map(c => <tr key={[c.category, c.role, c.region].join(':')}>
        <td><button className="link" disabled={action.busy} onClick={() => choose(c.category!, c.role!, c.region!)}>{display(c.role!)}</button></td>
        <td>{display(c.region!)}</td><td>{display(c.category!)}</td><td>{band(c.band)}</td>
        <td>{c.includesDemoData ? t('Includes demo data', '含演示数据') : t('Participant data', '参与者数据')}</td></tr>)}</tbody></table></div>
    {summary.data?.cohorts.length === 0 && <p>{t('No cohorts have reached the privacy threshold yet.', '暂无达到隐私门槛的样本组。')}</p>}
  </section>
}
