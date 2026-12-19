import { useRef, useState } from 'react'
import { FileKey2, LockKeyhole, Plus, X } from 'lucide-react'
import { digest, validText, type Mandate } from '../lib/api'
import { ErrorLine } from '../lib/ui'
import { useI18n } from '../i18n'

function Chips({ label, values, change }: { label: string, values: string[], change: (v: string[]) => void }) {
  const { t } = useI18n()
  const draft = values.at(-1) || ''
  const chips = values.slice(0, -1)
  function add() {
    if (validText(draft) && chips.length < 64) change([...chips, draft.trim(), ''])
  }
  return <div>
    <div className="flex items-end gap-2">
      <label className="grow">{label}<input value={draft} placeholder={t('Type a term and press Enter', '输入条款后按回车')}
        onChange={e => change([...chips, e.target.value])} disabled={chips.length >= 64}
        onKeyDown={e => { if (!e.nativeEvent.isComposing && e.key === 'Enter') { e.preventDefault(); add() } }} /></label>
      <button type="button" className="btn" aria-label={t('Add term', '添加条款')} disabled={!validText(draft)} onClick={add}><Plus /></button>
    </div>
    <div className="flex flex-wrap gap-2">{chips.map((chip, i) => <button className="chip" key={i} type="button" onClick={() => change(values.filter((_, j) => j !== i))}>{chip}<X /></button>)}</div>
  </div>
}
const positive = (s: string) => Number.isFinite(Number(s)) && Number(s) > 0
const terms = (items: string[]) => items.map(s => s.trim()).filter(Boolean)

export function MandateForm({ partyA, house, busy, seal, reseal }: {
  partyA: boolean, house: boolean, busy: boolean, seal: (m: Mandate) => void, reseal: boolean
}) {
  const { t } = useI18n()
  const [role, setRole] = useState<Mandate['role']>(partyA ? 'seller' : 'buyer')
  const [reserve, setReserve] = useState('')
  const [target, setTarget] = useState('')
  const [weight, setWeight] = useState(.5)
  const [must, setMust] = useState([''])
  const [hard, setHard] = useState([''])
  const [bonus, setBonus] = useState('')
  const [days, setDays] = useState('')
  const [hash, setHash] = useState('')
  const [hashing, setHashing] = useState(false)
  const [fileError, fail] = useState(false)
  const revision = useRef(0)
  async function proof(file?: File) {
    const id = ++revision.current
    setHash(''); fail(false); setHashing(!!file)
    if (!file) return
    try {
      const result = await digest(await file.arrayBuffer())
      if (id === revision.current) setHash(result)
    } catch { if (id === revision.current) fail(true) }
    finally { if (id === revision.current) setHashing(false) }
  }
  const seller = role === 'seller'
  const invalid = !!(reserve && target) && (seller ? +target < +reserve : +target > +reserve)
  const validTerms = terms([...must, ...hard]).every(validText)
  const valid = positive(reserve) && positive(target) && !invalid && validTerms && !hashing && !fileError &&
    (!bonus || (Number.isFinite(+bonus) && +bonus >= 0)) && (!days || (Number.isInteger(+days) && +days > 0 && +days <= 4294967295))
  return <form className="panel pad stack" autoComplete="off" onSubmit={e => {
    e.preventDefault()
    if (!valid || busy) return
    seal({
      role, reserve_value: +reserve, target_value: +target, flexibility_weight: weight,
      equity_or_bonus_min: bonus ? +bonus : null, timeline_days: days ? +days : null,
      must_haves: terms(must), hard_nos: terms(hard), proof_hash: hash || null,
    })
  }}>
    <div className="row"><h2>{t('Private mandate', '私密委托')}</h2><span className="tag"><LockKeyhole />{partyA ? t('Party A', '甲方') : t('Party B', '乙方')}</span></div>
    <p>{t('Only your DID can seal or replace this mandate. The delegated agent cannot overwrite it.', '仅你的 DID 能封存或替换此委托，受托智能体无权改写。')}</p>
    <fieldset disabled={busy} className="stack">
      <label>{t('Your role', '你的角色')}<select value={role} disabled={house} onChange={e => setRole(e.target.value as Mandate['role'])}>
        <option value="seller">{t('Seller · receiving payment', '卖方 · 收款方')}</option>
        <option value="buyer">{t('Buyer · making payment', '买方 · 付款方')}</option>
      </select></label>
      <div className="pair">
        <label>{seller ? t('Walk-away floor', '最低接受价') : t('Walk-away ceiling', '最高接受价')}
          <input type="number" step="any" min="0" required value={reserve} onChange={e => setReserve(e.target.value)} /></label>
        <label>{t('Ideal target', '理想价格')}<input type="number" step="any" required min="0" value={target} onChange={e => setTarget(e.target.value)} /></label>
      </div>
      {invalid && <p role="alert" className="danger">{seller ? t('Target must be at least your floor.', '理想价格不能低于最低接受价。') : t('Target must be at most your ceiling.', '理想价格不能高于最高接受价。')}</p>}
      {((reserve && !positive(reserve)) || (target && !positive(target))) && <p className="danger">{t('Both values must be positive.', '两个数值均须大于零。')}</p>}
      <label><span className="row">{t('Negotiation stance', '谈判立场')}<code>{weight.toFixed(1)}</code></span>
        <input type="range" min=".1" max=".9" step=".1" value={weight} onChange={e => setWeight(+e.target.value)} />
        <span className="row muted"><small>{t('Firm', '坚定')}</small><small>{t('Flexible', '灵活')}</small></span></label>
      <details>
        <summary>{t('Optional terms & file proof', '可选条款与文件证明')}</summary>
        <div className="stack pt-5">
          <Chips label={t('Must-haves', '必要条件')} values={must} change={setMust} />
          <Chips label={t('Hard deal-breakers', '不可接受的条款')} values={hard} change={setHard} />
          {!validTerms && <ErrorLine value={new Error('text')} />}
          <div className="pair">
            <label>{t('Equity or bonus minimum', '最低股权或奖金')}<input type="number" step="any" min="0" value={bonus} onChange={e => setBonus(e.target.value)} /></label>
            <label>{t('Timeline in days', '期限（天）')}<input type="number" min="1" max="4294967295" value={days} onChange={e => setDays(e.target.value)} /></label>
          </div>
          <label className="drop" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); void proof(e.dataTransfer.files[0]) }}>
            <FileKey2 />{t('Drop or select a file. Only its SHA-256 hash is sent.', '拖放或选择文件，仅发送 SHA-256 哈希。')}
            <input type="file" className="sr-only" onChange={e => { void proof(e.target.files?.[0]); e.target.value = '' }} />
            {hashing && '…'}{hash && <code>{hash}</code>}
          </label>
          {fileError && <ErrorLine value={new Error('file')} />}
          {(fileError || hash || hashing) && <button type="button" className="link" onClick={() => proof()}>{t('Remove proof', '移除证明')}</button>}
        </div>
      </details>
      <button className="btn primary" disabled={!valid || busy}><LockKeyhole />{reseal ? t('Re-seal mandate', '重新封存委托') : t('Seal into TEE Enclave', '封存至 TEE 安全区')}</button>
    </fieldset>
  </form>
}
