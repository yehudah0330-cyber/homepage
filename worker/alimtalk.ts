/**
 * 예약 확정·취소 알림톡 (솔라피)
 * - 비밀값 SOLAPI_API_KEY, SOLAPI_API_SECRET 이 둘 다 있을 때만 보냅니다. (Cloudflare 에만 저장)
 * - 문구는 카카오 검수를 받은 템플릿이라 여기서는 빈칸(이름·날짜·시간·코드)만 채웁니다.
 * - 실패해도 문자로 대신 보내지 않습니다.
 */
import { prettyDate, prettyTime } from '../src/lib/date'

export type AlimEnv = { SOLAPI_API_KEY?: string; SOLAPI_API_SECRET?: string; SOLAPI_URL?: string }
export type AlimResult = 'sent' | 'failed' | 'nophone' | 'notemplate'

const API = 'https://api.solapi.com/messages/v4/send'
const FROM = '0312730061'
const PF_ID = 'KA01PF261204105059431wlX4JhsStaB'
const TEMPLATE = {
  confirm: 'KA01TP261204151652216sdjFm3pZ1m7',
  cancel: 'KA01TP261204151946917U2GrPhUvEGS',
  offer: 'KA01TP261208143641554S5DOpa0MqUD' // 시간 변경 제안: 2026-12-08 검수 신청, 통과 확인 후 배포합니다
} as const

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')

async function authorization(key: string, secret: string) {
  const date = new Date().toISOString()
  const salt = crypto.randomUUID().replace(/-/g, '')
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = hex(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(date + salt)))
  return `HMAC-SHA256 apiKey=${key}, date=${date}, salt=${salt}, signature=${signature}`
}

/** 열쇠가 없으면 undefined (아무것도 하지 않음) */
export async function sendAlimtalk(
  env: AlimEnv,
  kind: keyof typeof TEMPLATE,
  r: { id: string; name: string; phone: string; date: string; time: string },
  extra: Record<string, string> = {}
): Promise<AlimResult | undefined> {
  if (!TEMPLATE[kind]) return 'notemplate'
  const key = env.SOLAPI_API_KEY?.trim()
  const secret = env.SOLAPI_API_SECRET?.trim()
  if (!key || !secret) return undefined
  if (!/^01[016789]\d{7,8}$/.test(r.phone)) return 'nophone'
  const variables: Record<string, string> = { '#{이름}': r.name, '#{날짜}': prettyDate(r.date), '#{시간}': prettyTime(r.time), ...extra }
  if (kind !== 'cancel') variables['#{코드}'] = r.id
  // SOLAPI_URL 은 내 컴퓨터 시험용입니다 (127.0.0.1 만 허용)
  const url = env.SOLAPI_URL?.startsWith('http://127.0.0.1') ? env.SOLAPI_URL : API
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: await authorization(key, secret) },
      body: JSON.stringify({ message: { to: r.phone, from: FROM, kakaoOptions: { pfId: PF_ID, templateId: TEMPLATE[kind], variables, disableSms: true } } }),
      signal: AbortSignal.timeout(8000)
    })
    if (res.ok) return 'sent'
    // 개인정보가 남지 않게 오류 번호만 기록합니다
    const body = (await res.json().catch(() => null)) as { errorCode?: string } | null
    console.log('알림톡 발송 실패', res.status, body?.errorCode ?? '')
  } catch {
    console.log('알림톡 발송 실패')
  }
  return 'failed'
}
