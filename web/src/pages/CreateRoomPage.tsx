import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, Link2, LockKeyhole } from 'lucide-react'
import { api, ensure, validText } from '../lib/api'
import { ErrorLine, Loading, useAction, useLoad } from '../lib/ui'
import { useI18n } from '../i18n'

export function CreateRoomPage() {
  const { t, name } = useI18n()
  const catalog = useLoad(api.templates)
  const action = useAction()
  const go = useNavigate()
  const [index, select] = useState(0)
  const [title, setTitle] = useState('')
  const [currency, setCurrency] = useState<string>()
  const [unit, setUnit] = useState<string>()
  const [expiry, setExpiry] = useState('')
  const template = catalog.data?.templates[index]
  const expires_at = expiry ? Math.floor(new Date(expiry).getTime() / 1000) : null
  const expired = expires_at !== null && !(expires_at > Date.now() / 1000)
  const fields = { title: title.trim() || template?.title || '', currency: (currency ?? template?.currency ?? '').trim(), unit: (unit ?? template?.unit ?? '').trim() }
  const valid = Object.values(fields).every(validText)
  return <section className="page narrow stack">
    <h1>{t('Create a double-blind room', '创建双盲房间')}</h1>
    <p>{t('Set the public terms here. Each party adds their private limits inside the room.', '这里仅设置公开信息。双方进入房间后各自填写私密底价。')}</p>
    <ErrorLine value={catalog.failure} retry={catalog.reload} />
    {!template && !catalog.failure && <Loading />}
    {template && <form className="panel pad stack" onSubmit={e => {
      e.preventDefault()
      if (!valid || expired) return
      void action.run(async () => {
        const { room } = await api.create(await ensure(catalog.data?.mode), { ...fields, template: template.id, expires_at })
        go('/room/' + room.room_id)
      })
    }}>
      <label>{t('Deal template', '交易模板')}<select value={index} onChange={e => {
        select(Number(e.target.value)); setUnit(undefined); setCurrency(undefined)
      }}>{catalog.data?.templates.map((item, i) => <option key={item.id} value={i}>{name(item.title)}</option>)}</select></label>
      <label>{t('Room title', '房间标题')}<input placeholder={name(template.title)} value={title} onChange={e => setTitle(e.target.value)} /></label>
      <div className="pair">
        <label>{t('Currency', '币种')}<input required value={currency ?? template.currency} onChange={e => setCurrency(e.target.value)} /></label>
        <label>{t('Unit', '单位')}<input required value={unit ?? template.unit} onChange={e => setUnit(e.target.value)} /></label>
      </div>
      <label>{t('Expiry (optional, local time)', '截止时间（可选，本地时间）')}<input type="datetime-local" value={expiry} onChange={e => setExpiry(e.target.value)} /></label>
      {!valid && <ErrorLine value={new Error('text')} />}
      {expired && <p className="danger">{t('Choose a future date and time.', '请选择未来的日期和时间。')}</p>}
      <p className="note"><Link2 />{t('The first other DID to seal with your link takes the second seat. Share it privately.', '首个通过链接封存委托的其他 DID 将成为乙方，请私下分享链接。')}</p>
      <ErrorLine value={action.failure} />
      <button className="btn primary" disabled={action.busy || !valid || expired}><LockKeyhole />{t('Create room', '创建房间')}<ArrowRight /></button>
    </form>}
  </section>
}
