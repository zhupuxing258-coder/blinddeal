import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { ChevronDown, Fingerprint, Menu, Plus, Mail, X } from 'lucide-react'
import { type Language, short, useI18n } from '../i18n'
import { activate, api, useSessions, type Session } from '../lib/api'
import { ErrorLine, useAction, useLoad, useNetwork } from '../lib/ui'
import { OnboardingModal } from './OnboardingModal'

function MyRooms({ session, close }: { session: Session, close: () => void }) {
  const { t, name } = useI18n()
  const rooms = useLoad(useCallback(() => api.rooms(session), [session]))
  return rooms.data?.rooms.length ? <div className="menu-list">
    <p>{t('My rooms', '我的房间')}</p>
    {rooms.data.rooms.slice().reverse().map(r => <Link key={r.room_id} to={'/room/' + r.room_id} onClick={close}>
      <span className="truncate">{name(r.title)}</span><small>{name(r.status)}</small></Link>)}
  </div> : null
}

export function Navbar({ setLanguage }: { setLanguage: (l: Language) => void }) {
  const { t, zh, name, modeName } = useI18n()
  const network = useNetwork()
  const sessions = useSessions()
  const [s] = sessions
  const [menu, show] = useState<'nav' | 'did' | null>(null)
  const [modal, open] = useState(false)
  const action = useAction()
  const header = useRef<HTMLElement>(null)
  const { pathname } = useLocation()
  useEffect(() => { show(null) }, [pathname])
  useEffect(() => {
    const outside = (e: PointerEvent) => { if (!header.current?.contains(e.target as Node)) show(null) }
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') show(null) }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [])
  const links = [['/', t('Arena', '竞技场')], ['/new', t('New Room', '新建房间')], ['/benchmarks', t('Benchmarks', '市场基准')], ['/analytics', t('Traction Proof', '使用数据')]] as const
  return <header ref={header}>
    <div className="wrap topbar">
      <Link className="brand" to="/"><img src="/mark.svg" alt="" />BlindDeal <span>T3N TEE</span></Link>
      <nav className={menu === 'nav' ? 'expanded' : ''}>{links.map(([url, label]) =>
        <NavLink key={url} to={url} onClick={() => show(null)}>{label}</NavLink>)}</nav>
      <div className="controls">
        <div className="languages"><button aria-pressed={!zh} onClick={() => setLanguage('en')}>EN</button><span>/</span><button aria-pressed={zh} onClick={() => setLanguage('zh')}>中文</button></div>
        <span className={'mode ' + (network?.mode || '')}><i />{network ? modeName(network.mode) : '—'}</span>
        <button className="btn account" onClick={() => show(menu === 'did' ? null : 'did')} aria-expanded={menu === 'did'} aria-label={t('Manage identity', '管理身份')}>
          <Fingerprint /><span>{s ? short(s.did, 12) : t('Identity', '身份')}</span><ChevronDown /></button>
        <button className="icon mobile" aria-label={t('Menu', '菜单')} aria-expanded={menu === 'nav'} onClick={() => show(menu === 'nav' ? null : 'nav')}>{menu === 'nav' ? <X /> : <Menu />}</button>
      </div>
      {menu === 'did' && <div className="pop">
        <button disabled={action.busy} onClick={() => action.run(async () => { await api.mint(); show(null) })}><Plus />{t('Mint new DID', '创建临时 DID')}</button>
        <button onClick={() => { show(null); open(true) }}><Mail />{t('Manage identity / Email OTP', '管理身份 / 邮箱验证码')}</button>
        <ErrorLine value={action.failure} />
        {sessions.length > 0 && <div className="menu-list"><p>{t('Saved identities', '本机身份')}</p>
          {sessions.map(item => <button key={item.did} disabled={item.mode !== network?.mode} className={item === s ? 'green' : ''} onClick={() => { activate(item); show(null) }}>
            <span className="truncate">{name(item.displayName)}</span><code>{short(item.did, 11)}</code></button>)}</div>}
        {s && <MyRooms session={s} close={() => show(null)} />}
      </div>}
    </div>
    {modal && <OnboardingModal close={() => open(false)} />}
  </header>
}
