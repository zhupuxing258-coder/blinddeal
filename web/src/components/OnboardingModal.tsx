import { useState } from 'react'
import { Fingerprint, KeyRound, Mail, Trash2 } from 'lucide-react'
import { activate, api, forget, useSessions, validText, type Challenge } from '../lib/api'
import { Dialog, ErrorLine, useAction, useNetwork } from '../lib/ui'
import { useI18n } from '../i18n'

export function OnboardingModal({ close }: { close: () => void }) {
  const { t, name, modeName } = useI18n()
  const network = useNetwork()
  const sessions = useSessions()
  const [display, setDisplay] = useState('')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [t3nKey, setT3nKey] = useState('')
  const [otp, setOtp] = useState<Challenge>()
  const action = useAction()
  const label = display.trim() || undefined
  const disabled = action.busy || (!!label && !validText(label))
  return <Dialog title={t('Manage identity', '管理身份')} close={close}>
    <p>{t('Sessions stay in this browser for up to 24 hours. Anyone with access to it can switch identities.', '会话在此浏览器中最多保存 24 小时。能使用此浏览器的人均可切换身份。')}</p>
    <label>{t('Display name (optional)', '显示名称（可选）')}<input value={display} onChange={e => setDisplay(e.target.value)} maxLength={64} /></label>
    <button className="btn primary" disabled={disabled} onClick={() => action.run(async () => { await api.mint(label); close() })}><Fingerprint />{t('Mint ephemeral DID', '创建临时 DID')}</button>
    <form className="stack divided" onSubmit={e => {
      e.preventDefault()
      void action.run(async () => {
        await api.signInWithT3nKey(t3nKey.trim(), label)
        setT3nKey('')
        close()
      })
    }}>
      <label>{t('Funded T3N Developer Key (Testnet)', '已有额度的 T3N 开发者密钥（Testnet）')}<input type="password" required placeholder="0x..." autoComplete="off" value={t3nKey} onChange={e => setT3nKey(e.target.value)} /></label>
      <small>{t('Kept in session memory only, never saved to disk. Claim free test credits at terminal3.io.', '仅保存在会话内存中，绝不落盘；可在 terminal3.io 免费领取测试额度。')}</small>
      <button className="btn" disabled={disabled || !t3nKey.trim()}><KeyRound />{t('Sign in with T3N Key', '用 T3N 密钥登录')}</button>
    </form>
    <form className="stack divided" onSubmit={e => {
      e.preventDefault()
      void action.run(async () => {
        if (!otp) setOtp(await api.start(email.trim()))
        else { await api.verify(email.trim(), code, otp.challengeId, label); close() }
      })
    }}>
      <label>{t('Email for one-time code', '接收验证码的邮箱')}<input type="email" required maxLength={254} readOnly={!!otp} value={email} onChange={e => setEmail(e.target.value)} /></label>
      {otp && <>
        {otp.mode === 'simulator' && <p className="amber">{t('Simulator only. No email sent. Demo code', '仅用于模拟，未发送邮件。演示验证码')} <b>{otp.demoCode}</b></p>}
        <label>{t('Verification code', '验证码')}<input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{4,10}" required value={code} onChange={e => setCode(e.target.value)} /></label>
        <button type="button" className="link" onClick={() => { setOtp(undefined); setCode(''); action.clear() }}>{t('Use another email or resend', '更换邮箱或重新发送')}</button>
      </>}
      <button className="btn" disabled={disabled}><Mail />{otp ? t('Verify code', '验证') : t('Request code', '获取验证码')}</button>
    </form>
    <ErrorLine value={action.failure} />
    {sessions.map(s => <div key={s.did} className="row divided">
      <button className="grow text-left min-w-0" disabled={network?.mode !== s.mode} onClick={() => { activate(s); close() }}>
        <strong className={s === sessions[0] ? 'green' : ''}>{name(s.displayName)}</strong> · {modeName(s.mode)}
        <code className="block">{s.did}</code></button>
      <button className="icon danger" aria-label={t('Forget identity', '移除身份')} onClick={() => {
        if (confirm(t('Remove this session? You may lose access to its rooms.', '移除此会话后可能无法再次访问相关房间，确定移除？'))) forget(s.token)
      }}><Trash2 /></button>
    </div>)}
  </Dialog>
}
