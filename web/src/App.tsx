import { useEffect, useState } from 'react'
import { Link, Route, Routes, useLocation } from 'react-router-dom'
import { ShieldCheck } from 'lucide-react'
import { initialLanguage, Locale, useI18n } from './i18n'
import { api, useSessions } from './lib/api'
import { ErrorLine, Network, useLoad } from './lib/ui'
import { Navbar } from './components/Navbar'
import { HomePage } from './pages/HomePage'
import { CreateRoomPage } from './pages/CreateRoomPage'
import { RoomPage } from './pages/RoomPage'
import { BenchmarkPage } from './pages/BenchmarkPage'
import { AnalyticsPage } from './pages/AnalyticsPage'

export default function App() {
  const [language, setLanguage] = useState(initialLanguage)
  const health = useLoad(api.health, 60000)
  useEffect(() => {
    document.documentElement.lang = language === 'en' ? 'en' : 'zh-CN'
    try { localStorage.setItem('blinddeal.lang', language) } catch { /* use memory */ }
  }, [language])
  return <Locale.Provider value={language}><Network.Provider value={health.data}>
    <Navbar setLanguage={setLanguage} />
    <main className="wrap"><ErrorLine value={health.failure} retry={health.reload} /><Pages /></main>
  </Network.Provider></Locale.Provider>
}
function Pages() {
  const { pathname, hash } = useLocation()
  const { t } = useI18n()
  const [s] = useSessions()
  useEffect(() => {
    if (hash === '#arena') document.getElementById('arena')?.scrollIntoView()
    else window.scrollTo(0, 0)
  }, [pathname, hash])
  const room = <RoomPage key={pathname + s?.did} />
  return <>
    <Routes>
      <Route path="/" element={<HomePage />} />
      <Route path="/new" element={<CreateRoomPage />} />
      <Route path="/room/:roomId" element={room} />
      <Route path="/rooms/:roomId" element={room} />
      <Route path="/benchmarks" element={<BenchmarkPage />} />
      <Route path="/analytics" element={<AnalyticsPage />} />
      <Route path="*" element={<section className="page"><h1>{t('Page not found', '页面不存在')}</h1><Link className="link" to="/">{t('Back to arena', '返回竞技场')}</Link></section>} />
    </Routes>
    <footer className="row"><span className="inline-flex items-center gap-2"><ShieldCheck />BlindDeal</span>
      <span>{t('Powered by Terminal 3 TEE', '由 Terminal 3 TEE 提供技术支持')}</span></footer>
  </>
}
