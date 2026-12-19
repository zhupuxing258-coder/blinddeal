import { createContext, useContext } from 'react'
import { ApiError, type Mode, type Receipt } from './lib/api'

export type Language = 'en' | 'zh'
export const Locale = createContext<Language>('en')
export function initialLanguage(): Language {
  try { return localStorage.getItem('blinddeal.lang') === 'zh' ? 'zh' : 'en' } catch { return 'en' }
}
const names: Record<string, string> = {
  'Senior AI Engineer Offer': '资深 AI 工程师薪酬', 'Smart Contract Audit Quote': '智能合约审计报价',
  'Seed Round Valuation': '种子轮估值', 'Salary Offer': '薪酬邀约', 'Freelance / Agency Quote': '自由职业 / 机构报价',
  'Angel / Seed Valuation': '天使轮 / 种子轮估值', 'Co-Founder Split': '联合创始人股权分配', Custom: '自定义',
  year: '年', project: '项目', 'pre-money': '投前', equity: '股权', deal: '交易', salary: '年薪', rate: '时薪',
  'ai engineer': 'AI 工程师', 'software engineer': '软件工程师', 'smart contract auditor': '智能合约审计师',
  us: '美国', global: '全球', seller: '卖方', buyer: '买方', OPEN: '开放', READY: '就绪', EXPIRED: '已过期',
  MATCHED: '已达成', NO_DEAL: '未达成', opening: '开价', concession: '让步', locked: '锁定',
  above: '偏高', below: '偏低', near: '接近', close: '较小', moderate: '适中', wide: '较大',
  Participant: '参与者', 'Party B': '乙方',
}
const messages: Record<string, [string, string]> = {
  'Opposite roles required': ['Both parties chose the same role. Re-seal one mandate with the opposite role.', '双方角色相同，请一方切换角色后重新封存。'],
  'Invalid or expired code': ['Invalid or expired code. Request another code.', '验证码错误或已过期，请重新获取。'],
  'Benchmark already recorded': ['This DID already submitted a different value for this cohort.', '此 DID 已在该组提交过其他数值。'],
  'Room unavailable': ['Room unavailable. Check your invite or switch to a participating DID.', '无法访问此房间，请检查邀请链接或切换至参与者身份。'],
  'Room closed': ['This room is closed. Refresh to see its status.', '房间已关闭，请刷新查看状态。'],
  'Room not ready': ['Both parties need to seal first. Refresh the room.', '双方均需先封存，请刷新房间。'],
  'Invalid room metadata': ['Check the room details and choose a future expiry.', '请检查房间信息，截止时间须晚于当前时间。'],
  'Insufficient settlement precision': ['The interval is too narrow. Re-seal with adjusted values.', '区间过窄，请调整数值后重新封存。'],
  'House challenges require simulator mode': ['Solo challenges are available in the simulator only.', '单人挑战仅在模拟模式下开放。'],
  clipboard: ['Copy failed. Check clipboard access.', '复制失败，请检查剪贴板权限。'],
  file: ['Could not hash the file. Use HTTPS or localhost and try again.', '文件哈希计算失败，请使用 HTTPS 或 localhost 重试。'],
  png: ['Could not create the PNG. Retry in a browser with canvas support.', '无法生成 PNG，请使用支持画布的浏览器重试。'],
  text: ['Use non-empty text up to 256 UTF-8 bytes per field.', '请填写有效内容，每项最多 256 个 UTF-8 字节。'],
}
export function useI18n() {
  const lang = useContext(Locale)
  const zh = lang === 'zh'
  const t = (en: string, cn: string) => zh ? cn : en
  const name = (s: string) => zh && Object.hasOwn(names, s) ? names[s]! : s
  const modeName = (mode: Mode) => mode === 'live' ? t('T3N Testnet', 'T3N 测试网') : t('Enclave Sim', '安全区模拟器')
  function error(e: unknown) {
    const pair = e instanceof Error && messages[e.message]
    if (pair) return pair[zh ? 1 : 0]
    if (e instanceof ApiError) {
      if (e.status === 401) return t('Session expired. Switch identities or mint a new DID.', '会话已过期，请切换身份或创建新 DID。')
      if (e.status === 403) return t('This DID lacks permission for that action.', '当前 DID 无权执行此操作。')
      if (e.status === 429) return t('Too many requests. Try again in a minute.', '请求过于频繁，请稍后重试。')
      if (e.status === 503) return t('Testnet configuration is incomplete. Contact the operator.', '测试网配置不完整，请联系管理员。')
      if (e.status < 500) return t('Request rejected. Check the form and room status.', '请求被拒绝，请检查表单和房间状态。')
    }
    return t('Could not reach the service. Check your connection and retry.', '无法连接服务，请检查网络后重试。')
  }
  function coaching(r: Extract<Receipt, { outcome: 'NO_DEAL' }>) {
    if (!zh) return r.coaching_hint
    if (r.reason_code === 'TERMS_CONFLICT') return '请核对无法妥协的条款，考虑其他安排。'
    return { close: '可略微调整范围或时间，再重新封存。', moderate: '可考虑分阶段执行或调整福利组合。', wide: '请先重新评估范围与预期，再发起谈判。' }[r.gap_band]
  }
  function tweet(mode: Mode, url: string, outcome?: Receipt['outcome']) {
    const copy = outcome === 'MATCHED' ? t('My agents reached a deal without revealing either limit.', '我的智能体在双方底价保密的情况下达成了协议。')
      : outcome === 'NO_DEAL' ? t('No deal this round. Both limits stayed private.', '本轮未达成协议，双方底价依然保密。')
      : t('Join my double-blind negotiation on BlindDeal.', '来 BlindDeal 参加我的双盲谈判。')
    return 'https://twitter.com/intent/tweet?' + new URLSearchParams({ text: copy + ' · BlindDeal · ' + modeName(mode) + ' @terminal3io', url })
  }
  return { t, zh, name, modeName, error, coaching, tweet }
}
export const short = (s: string, n = 10) => s.length > n + 5 ? s.slice(0, n) + '…' + s.slice(-5) : s
export const num = (n?: number | null) => n == null ? '—' : n.toLocaleString('en-US', { maximumSignificantDigits: 17 })
export const timestamp = (n: number) => new Date(n * 1000).toISOString().replace('T', ' ').replace('.000Z', ' UTC')
