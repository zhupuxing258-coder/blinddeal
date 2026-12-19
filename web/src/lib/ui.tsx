import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, Copy, ExternalLink, LoaderCircle, X } from 'lucide-react'
import { useI18n } from '../i18n'
import type { Health } from './api'

export const Network = createContext<Health | undefined>(undefined)
export const useNetwork = () => useContext(Network)
export function useLoad<T>(load: () => Promise<T>, interval = 0) {
  const [data, setData] = useState<T>()
  const [failure, fail] = useState<unknown>()
  const [revision, refresh] = useState(0)
  useEffect(() => {
    let active = true
    let timer: number
    async function run() {
      try {
        const result = await load()
        if (active) { setData(result); fail(undefined) }
      } catch (e) { if (active) fail(e) }
      if (interval && active) timer = window.setTimeout(run, interval)
    }
    void run()
    return () => { active = false; clearTimeout(timer) }
  }, [load, interval, revision])
  return { data, failure, reload: () => refresh(i => i + 1) }
}
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [failure, fail] = useState<unknown>()
  const lock = useRef(false)
  async function run(action: () => Promise<void>) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    fail(undefined)
    try { await action() } catch (e) { fail(e) }
    finally { lock.current = false; setBusy(false) }
  }
  return { busy, failure, run, clear: () => fail(undefined) }
}
export function ErrorLine({ value, retry }: { value: unknown, retry?: () => void }) {
  const { t, error } = useI18n()
  return value ? <div className="error" role="alert">{error(value)} {retry && <button className="link" onClick={retry}>{t('Retry', '重试')}</button>}</div> : null
}
export function Loading() {
  const { t } = useI18n()
  return <p className="flex items-center gap-2 py-6" role="status"><LoaderCircle className="animate-spin" />{t('Loading…', '加载中…')}</p>
}
export function CopyButton({ value, label }: { value: string, label?: string }) {
  const { t } = useI18n()
  const [state, change] = useState('idle')
  useEffect(() => {
    if (state === 'idle') return
    const timer = setTimeout(() => change('idle'), 2400)
    return () => clearTimeout(timer)
  }, [state])
  return <button type="button" className="btn" aria-live="polite" onClick={async () => {
    try { await navigator.clipboard.writeText(value); change('ok') } catch { change('failed') }
  }}>{state === 'ok' ? <Check /> : <Copy />}{state === 'ok' ? t('Copied', '已复制') : state === 'failed' ? t('Copy failed', '复制失败') : label || t('Copy', '复制')}</button>
}
export function Share({ href }: { href: string }) {
  const { t } = useI18n()
  return <a className="btn" target="_blank" rel="noopener noreferrer" href={href}><ExternalLink />{t('Share on X', '分享到 X')}</a>
}
export function Dialog({ title, close, drawer, children }: { title: string, close: () => void, drawer?: boolean, children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const { t } = useI18n()
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return <dialog ref={ref} className={drawer ? 'drawer' : ''} aria-label={title} onCancel={close}
    onClick={e => { if (e.target === ref.current) close() }}>
    <div className="dialog-body stack">
      <div className="row"><h2>{title}</h2><button className="icon" aria-label={t('Close', '关闭')} onClick={close}><X /></button></div>
      {children}
    </div>
  </dialog>
}
