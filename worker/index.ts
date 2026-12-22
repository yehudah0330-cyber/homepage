/**
 * 신영통부부한의원 서버 (Cloudflare Worker + D1)
 * - /api/* 는 아래 코드가, 화면 요청은 pages.ts 가 처리합니다. (/assets, /images 파일은 코드를 거치지 않음)
 * - /api/admin/* 는 비밀번호 로그인(auth.ts) 또는 Cloudflare Access 를 확인한 뒤에만 열립니다.
 *   둘 다 설정되지 않았으면 관리자 기능은 닫혀 있습니다.
 * - 환자 예약은 BOOKING_OPEN 이 "on" 일 때만 받습니다. 닫혀 있을 때는 로그인한 직원만 시험할 수 있습니다.
 */
import { clinic } from '../src/config/clinic'
import { OFFER_REASON, type Offer } from '../src/data/types'
import { daySlots } from '../src/lib/schedule'
import { pageRequest, redirect } from './pages'
import { sendAlimtalk, type AlimEnv } from './alimtalk'
import { prettyDate, prettyTime, toMin } from '../src/lib/date'
import { login, logoutAll, logoutCookie, passwordReady, sessionRole, type Role } from './auth'

// ── 최소 타입 (외부 타입 패키지 없이 사용) ──
type Stmt = { bind: (...v: unknown[]) => Stmt; first: <T = Record<string, unknown>>() => Promise<T | null>; all: <T = Record<string, unknown>>() => Promise<{ results: T[] }>; run: () => Promise<{ meta?: { changes?: number } }> }
type D1 = { prepare: (q: string) => Stmt; batch: (s: Stmt[]) => Promise<unknown> }
type Env = AlimEnv & { DB: D1; ASSETS: { fetch: (r: Request) => Promise<Response> }; ACCESS_TEAM_DOMAIN?: string; ACCESS_AUD?: string; ADMIN_PASSWORD?: string; STAFF1_PASSWORD?: string; STAFF2_PASSWORD?: string; BOOKING_OPEN?: string; DISCORD_WEBHOOK_URL?: string }

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } })
const fail = (msg: string, status = 400) => json({ error: msg }, status)

type ColRow = { id: string; title: string; body: string; date: string; created_at: string }
const toCol = (r: ColRow) => ({ id: r.id, title: r.title, body: r.body, date: r.date, createdAt: r.created_at })

// ── 시간 (한국 시간 기준) ──
const KST = 'Asia/Seoul'
function kstParts(d = new Date()) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: KST, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
  return f // YYYY-MM-DD
}
const addDaysISO = (iso: string, n: number) => {
  const [y, m, d] = iso.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d + n))
  return t.toISOString().slice(0, 10)
}
const isISO = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)
const isTime = (s: unknown): s is string => typeof s === 'string' && /^\d{2}:\d{2}$/.test(s)
const normPhone = (p: unknown) => String(p ?? '').replace(/\D/g, '')
const validPhone = (p: string) => /^01[016789]\d{7,8}$/.test(p)

// ── 저장소 준비 (처음 한 번 표를 만듭니다) ──
let ready: Promise<void> | null = null
function ensureSchema(db: D1) {
  ready ??= db
    .batch([
      db.prepare('CREATE TABLE IF NOT EXISTS reservations (id TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL, date TEXT NOT NULL, time TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL, care_label TEXT, care_end TEXT)'),
      db.prepare('CREATE INDEX IF NOT EXISTS idx_res_date ON reservations(date, time)'),
      db.prepare('CREATE INDEX IF NOT EXISTS idx_res_phone ON reservations(phone)'),
      db.prepare('CREATE TABLE IF NOT EXISTS closed_days (date TEXT PRIMARY KEY, reason TEXT NOT NULL)'),
      db.prepare('CREATE TABLE IF NOT EXISTS notices (id TEXT PRIMARY KEY, text TEXT NOT NULL, created_at TEXT NOT NULL)'),
      db.prepare('CREATE TABLE IF NOT EXISTS columns (id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, date TEXT NOT NULL, created_at TEXT NOT NULL)'),
      db.prepare('CREATE TABLE IF NOT EXISTS notify_off (phone TEXT PRIMARY KEY)'),
      db.prepare('CREATE TABLE IF NOT EXISTS outbox (id TEXT PRIMARY KEY, key TEXT NOT NULL, kind TEXT NOT NULL, to_phone TEXT NOT NULL, channel TEXT NOT NULL, text TEXT NOT NULL, at TEXT NOT NULL, status TEXT NOT NULL)'),
      db.prepare('CREATE TABLE IF NOT EXISTS hits (ip TEXT NOT NULL, at INTEGER NOT NULL)'),
      db.prepare('CREATE TABLE IF NOT EXISTS admin_state (k TEXT PRIMARY KEY, v TEXT NOT NULL)'),
      db.prepare('CREATE TABLE IF NOT EXISTS login_fails (ip TEXT NOT NULL, at INTEGER NOT NULL)')
    ])
    // 진료 항목 칸 추가 (이미 있으면 넘어갑니다)
    .then(() => db.prepare('ALTER TABLE reservations ADD COLUMN service TEXT').run().catch(() => undefined))
    // 변경 신청이 어느 예약을 바꾸는 것인지 적는 칸
    .then(() => db.prepare('ALTER TABLE reservations ADD COLUMN replaces TEXT').run().catch(() => undefined))
    // 병원이 제안한 시간 (JSON)
    .then(() => db.prepare('ALTER TABLE reservations ADD COLUMN offer TEXT').run().catch(() => undefined))
    // 지난 예약에 병원이 적는 '오심/안 오심' 표시
    .then(() => db.prepare('ALTER TABLE reservations ADD COLUMN visit TEXT').run().catch(() => undefined))
    .then(() => undefined)
  return ready
}

// ── 관리자 확인: Cloudflare Access JWT ──
type Jwk = { kid: string; n: string; e: string; kty: string; alg?: string }
let certCache: { at: number; keys: Jwk[] } | null = null
const b64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=')), (c) => c.charCodeAt(0))

async function isAdmin(req: Request, env: Env): Promise<boolean> {
  const team = env.ACCESS_TEAM_DOMAIN
  const aud = env.ACCESS_AUD
  if (!team || !aud) return false
  const token = req.headers.get('Cf-Access-Jwt-Assertion')
  if (!token) return false
  const [h, p, s] = token.split('.')
  if (!h || !p || !s) return false
  try {
    const head = JSON.parse(new TextDecoder().decode(b64(h))) as { kid: string; alg: string }
    const body = JSON.parse(new TextDecoder().decode(b64(p))) as { aud: string[] | string; exp: number; iss: string }
    if (head.alg !== 'RS256') return false
    if (body.iss !== `https://${team}`) return false
    const audOk = Array.isArray(body.aud) ? body.aud.includes(aud) : body.aud === aud
    if (!audOk || body.exp * 1000 < Date.now()) return false
    if (!certCache || Date.now() - certCache.at > 3600_000) {
      const r = await fetch(`https://${team}/cdn-cgi/access/certs`)
      certCache = { at: Date.now(), keys: ((await r.json()) as { keys: Jwk[] }).keys }
    }
    const jwk = certCache.keys.find((k) => k.kid === head.kid)
    if (!jwk) return false
    const key = await crypto.subtle.importKey('jwk', jwk as JsonWebKey, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'])
    return await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64(s), new TextEncoder().encode(`${h}.${p}`))
  } catch {
    return false
  }
}

// ── 남용 방지: 같은 접속지에서 10분 동안 예약·취소 20번, 내 예약 조회 60번 (따로 셉니다) ──
async function limited(db: D1, req: Request, kind: 'write' | 'lookup' = 'write'): Promise<boolean> {
  const from = req.headers.get('CF-Connecting-IP') ?? 'unknown'
  const ip = kind === 'lookup' ? `lookup:${from}` : from
  const max = kind === 'lookup' ? 60 : 20
  const now = Date.now()
  await db.prepare('DELETE FROM hits WHERE at < ?').bind(now - 3600_000).run()
  const row = await db.prepare('SELECT COUNT(*) AS n FROM hits WHERE ip = ? AND at > ?').bind(ip, now - 600_000).first<{ n: number }>()
  if ((row?.n ?? 0) >= max) return true
  await db.prepare('INSERT INTO hits (ip, at) VALUES (?, ?)').bind(ip, now).run()
  return false
}

// ── 변환 ──
type ResRow = { id: string; name: string; phone: string; date: string; time: string; status: string; created_at: string; care_label: string | null; care_end: string | null; service?: string | null; replaces?: string | null; offer?: string | null; visit?: string | null }
const offerOf = (r: ResRow): Offer | undefined => {
  if (!r.offer || r.status === 'cancelled') return undefined
  const o = JSON.parse(r.offer) as Offer
  const times = o.times.filter((t) => startsAt({ date: o.date, time: t }) > Date.now())
  return times.length ? { ...o, times } : undefined
}
const toRes = (r: ResRow) => ({
  id: r.id, name: r.name, phone: r.phone, date: r.date, time: r.time, status: r.status, createdAt: r.created_at,
  ...(r.service ? { service: r.service } : {}),
  ...(r.replaces ? { replaces: r.replaces } : {}),
  ...(r.visit === 'came' || r.visit === 'absent' ? { visit: r.visit } : {}),
  ...(offerOf(r) ? { offer: offerOf(r) } : {}),
  ...(r.care_label && r.care_end ? { nextCare: { label: r.care_label, endDate: r.care_end } } : {})
})
const uid = () => crypto.randomUUID().replace(/-/g, '').slice(0, 16)
async function readJson<T>(req: Request): Promise<T | null> {
  try {
    return (await req.json()) as T
  } catch {
    return null
  }
}
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

async function used(db: D1, date: string, time: string, ignoreId?: string) {
  const r = await db.prepare("SELECT COUNT(*) AS n FROM reservations WHERE status='confirmed' AND date=? AND time=? AND id<>?").bind(date, time, ignoreId ?? '').first<{ n: number }>()
  return r?.n ?? 0
}
async function slotError(db: D1, date: string, time: string, ignoreId?: string): Promise<string | null> {
  const today = kstParts()
  if (date < today || date > addDaysISO(today, clinic.bookingDays)) return '예약할 수 없는 날짜예요.'
  if ((await db.prepare('SELECT 1 AS x FROM closed_days WHERE date=?').bind(date).first()) ) return '그날은 쉬는 날이에요.'
  if (!daySlots(date).includes(time)) return '예약할 수 없는 시간이에요.'
  // 한 시간(예: 4시~4시 59분)에 clinic.maxPerHour 명까지 받습니다. 몰리면 병원이 다른 시간을 제안합니다.
  const r = await db.prepare("SELECT COUNT(*) AS n FROM reservations WHERE status<>'cancelled' AND date=? AND substr(time,1,2)=? AND id<>?").bind(date, time.slice(0, 2), ignoreId ?? '').first<{ n: number }>()
  if ((r?.n ?? 0) >= clinic.maxPerHour) return '그 시간은 마감됐어요. 다른 시간을 골라 주세요.'
  return null
}

// ── 환자가 버튼으로 바꾸거나 취소할 수 있는 마감 (예약 시각의 몇 시간 전까지) ──
const startsAt = (r: { date: string; time: string }) => Date.parse(`${r.date}T${r.time}:00+09:00`)
const canChange = (r: { date: string; time: string }) => startsAt(r) - Date.now() >= clinic.changeCutoffHours * 3_600_000
const tooLate = `예약 ${clinic.changeCutoffHours}시간 전부터는 화면에서 바꿀 수 없어요. ${clinic.phone}로 전화해 주세요.`
const maskName = (n: string) => (n.length < 2 ? n : n.length === 2 ? `${n[0]}*` : `${n[0]}${'*'.repeat(n.length - 2)}${n[n.length - 1]}`)

// ── 보관 기간: 예약일이 지난 지 3개월(92일)이 넘으면 지웁니다 ──
const purge = (db: D1) => db.prepare('DELETE FROM reservations WHERE date < ?').bind(addDaysISO(kstParts(), -92)).run()
// 진료 종류는 여러 개 고를 수 있습니다 ("침 치료, 한약"). 목록에 있는 이름만 남깁니다.
const serviceName = (v: unknown) => {
  const picked = new Set(typeof v === 'string' ? v.split(',').map((s) => s.trim()) : [])
  return clinic.services.filter((s) => picked.has(s.title)).map((s) => s.title).join(', ') || null
}

// 디스코드 알림: 비밀값 DISCORD_WEBHOOK_URL 이 있을 때만 보냅니다.
// 개인정보 보호를 위해 날짜와 시간만 보내고 이름·전화번호·진료 종류는 보내지 않습니다.
async function notifyDiscord(env: Env, content: string) {
  const hook = env.DISCORD_WEBHOOK_URL?.trim()
  if (!hook || !/^(https:\/\/((ptb|canary)\.)?discord(app)?\.com\/api\/webhooks\/|http:\/\/127\.0\.0\.1[:/])/.test(hook)) return
  try {
    const res = await fetch(hook, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content, allowed_mentions: { parse: [] } }) })
    if (!res.ok) console.log('디스코드 알림 실패', res.status)
  } catch {
    console.log('디스코드 알림 실패')
  }
}

export default {
  async scheduled(_event: unknown, env: Env): Promise<void> {
    await ensureSchema(env.DB)
    await purge(env.DB)
  },
  async fetch(req: Request, env: Env, ctx?: { waitUntil: (p: Promise<unknown>) => void }): Promise<Response> {
    const url = new URL(req.url)
    const moved = redirect(url)
    if (moved) return moved
    if (!url.pathname.startsWith('/api/')) {
      return pageRequest(req, env, url)
    }
    try {
      await ensureSchema(env.DB)
      // 알림은 답을 먼저 보낸 뒤에 처리합니다
      const tell = (title: string, date: string, time: string) => ctx?.waitUntil(notifyDiscord(env, `${title}: ${prettyDate(date)} ${prettyTime(time)}
관리자 화면에서 확인하세요 → <${url.origin}/admin>`))
      return await route(req, env, url, tell)
    } catch {
      return fail('서버에 문제가 생겼어요. 잠시 후 다시 시도해 주세요.', 500)
    }
  }
}

type Tell = (title: string, date: string, time: string) => void
async function route(req: Request, env: Env, url: URL, tell: Tell): Promise<Response> {
  const db = env.DB
  const m = req.method
  const parts = url.pathname.split('/').filter(Boolean).slice(1) // api 다음부터
  const [a, b, c] = parts

  // 쓰기 요청은 접속지당 횟수 제한 (관리자 제외)
  const ip = req.headers.get('CF-Connecting-IP') ?? 'unknown'
  // 로그인한 사람: 원장(owner) 또는 직원. Cloudflare Access 로 들어오면 원장으로 봅니다
  const role = async (): Promise<Role | null> => ((await isAdmin(req, env)) ? 'owner' : sessionRole(req, env))
  const staff = async () => (await role()) !== null
  // 다른 사이트에서 보낸 쓰기 요청은 거절
  const origin = req.headers.get('Origin')
  if (m !== 'GET' && origin && new URL(origin).host !== url.host) return fail('허용되지 않은 요청이에요.', 403)

  if (a === 'login' && m === 'POST') {
    const body = await readJson<{ password?: string; remember?: boolean }>(req)
    const r = await login(env, ip, String(body?.password ?? '').slice(0, 200), body?.remember !== false)
    if (r.error) return fail(r.error, r.status)
    const res = json({ ok: true })
    res.headers.append('Set-Cookie', r.cookie!)
    return res
  }
  if (a === 'logout' && m === 'POST') {
    const res = json({ ok: true })
    res.headers.append('Set-Cookie', logoutCookie())
    return res
  }
  if (a === 'session' && m === 'GET') {
    const who = await role()
    return json({ admin: who !== null, role: who, ready: passwordReady(env) })
  }
  if (a === 'booking-status' && m === 'GET') {
    const open = env.BOOKING_OPEN === 'on'
    return json({ open, preview: !open && (await staff()) })
  }

  const admin = a === 'admin'
  if (admin) {
    const who = await role()
    if (!who) return fail('관리자 로그인이 필요해요.', 403)
    // 직원은 예약 업무만 할 수 있습니다
    if (who !== 'owner' && b !== 'reservations') return fail('원장님 계정으로만 할 수 있어요.', 403)
  }
  // 이름·전화번호로 예약을 찾는 요청도 횟수를 제한합니다
  if (a === 'reservations' && b && !c && m === 'GET' && (await limited(db, req, 'lookup'))) return fail('요청이 너무 많아요. 잠시 후 다시 시도해 주세요.', 429)
  if (!admin && m !== 'GET' && (await limited(db, req))) return fail('요청이 너무 많아요. 잠시 후 다시 시도해 주세요.', 429)

  // ───── 공개 ─────
  if (a === 'closed-days' && m === 'GET') {
    const rows = (await db.prepare('SELECT date, reason FROM closed_days ORDER BY date').all<{ date: string; reason: string }>()).results
    return json(Object.fromEntries(rows.map((r) => [r.date, r.reason])))
  }
  if (a === 'availability' && m === 'GET') {
    const date = url.searchParams.get('date')
    if (!isISO(date)) return fail('날짜가 올바르지 않아요.')
    if (await db.prepare('SELECT 1 AS x FROM closed_days WHERE date=?').bind(date).first()) return json({})
    const rows = (await db.prepare("SELECT time, COUNT(*) AS n FROM reservations WHERE status='confirmed' AND date=? GROUP BY time").bind(date).all<{ time: string; n: number }>()).results
    const out: Record<string, number> = {}
    // 15분에 확정한 예약은 앞 30분 칸에 함께 셉니다
    for (const t of daySlots(date)) {
      const n = rows.filter((r) => toMin(r.time) >= toMin(t) && toMin(r.time) < toMin(t) + clinic.slotMinutes).reduce((sum, r) => sum + r.n, 0)
      out[t] = Math.max(0, clinic.capacityPerSlot - n)
    }
    return json(out)
  }
  if (a === 'reservations' && !b && m === 'POST') {
    if (env.BOOKING_OPEN !== 'on' && !(await staff())) return fail('지금은 온라인 예약을 받지 않아요. 전화로 문의해 주세요.', 403)
    const body = await readJson<{ name?: string; phone?: string; date?: string; time?: string; service?: string }>(req)
    const name = str(body?.name, 30)
    const phone = normPhone(body?.phone)
    if (!name) return fail('이름을 입력해 주세요.')
    if (/[,，、/&+ㆍ·\s]|그리고/.test(name)) return fail('이름 칸에는 한 분만 적어 주세요. 함께 오시는 경우 한 분씩 따로 예약 부탁드립니다.')
    if (!validPhone(phone)) return fail('전화번호를 확인해 주세요.')
    if (!isISO(body?.date) || !isTime(body?.time)) return fail('날짜와 시간을 확인해 주세요.')
    const pending = await db.prepare("SELECT COUNT(*) AS n FROM reservations WHERE phone=? AND status<>'cancelled' AND date>=?").bind(phone, kstParts()).first<{ n: number }>()
    if ((pending?.n ?? 0) >= 10) return fail('예정된 예약이 너무 많아요. 전화로 문의해 주세요.')
    const err = await slotError(db, body.date, body.time)
    if (err) return fail(err, 409)
    const dup = await db.prepare("SELECT 1 AS x FROM reservations WHERE phone=? AND name=? AND date=? AND time=? AND status<>'cancelled'").bind(phone, name, body.date, body.time).first()
    if (dup) return fail('같은 분이 이미 같은 시간에 신청하셨어요.', 409)
    const row: ResRow = { id: uid(), name, phone, date: body.date, time: body.time, status: 'pending', created_at: new Date().toISOString(), care_label: null, care_end: null, service: serviceName(body.service) }
    await db.prepare('INSERT INTO reservations (id,name,phone,date,time,status,created_at,service) VALUES (?,?,?,?,?,?,?,?)').bind(row.id, name, phone, row.date, row.time, row.status, row.created_at, row.service).run()
    await purge(db)
    tell('🔔 새 예약 신청', row.date, row.time)
    return json(toRes(row))
  }
  if (a === 'reservations' && b === 'lookup' && m === 'GET') {
    const name = str(url.searchParams.get('name'), 30)
    const phone = normPhone(url.searchParams.get('phone'))
    if (!name || !validPhone(phone)) return json([])
    const rows = (await db.prepare('SELECT * FROM reservations WHERE phone=? AND name=? ORDER BY date, time').bind(phone, name).all<ResRow>()).results
    return json(rows.map(toRes))
  }
  // 안내 메시지의 링크로 예약 한 건 보기. 전화번호는 보내지 않고 이름은 가립니다
  if (a === 'reservations' && b && !c && m === 'GET') {
    const r = await db.prepare('SELECT * FROM reservations WHERE id=?').bind(b).first<ResRow>()
    if (!r) return fail('예약을 찾을 수 없어요.', 404)
    const next = await db.prepare("SELECT * FROM reservations WHERE replaces=? AND status='pending'").bind(b).first<ResRow>()
    return json({
      id: r.id, name: maskName(r.name), date: r.date, time: r.time, status: r.status, service: r.service ?? undefined,
      past: startsAt(r) < Date.now(), canChange: r.status !== 'cancelled' && canChange(r),
      next: next ? { date: next.date, time: next.time } : undefined,
      offer: offerOf(r) ? { ...offerOf(r)!, id: r.id } : next && offerOf(next) ? { ...offerOf(next)!, id: next.id } : undefined
    })
  }
  // 환자의 시간 변경 신청. 확정된 예약은 병원이 새 시간을 확정할 때까지 그대로 둡니다
  if (a === 'reservations' && b && c === 'change' && m === 'POST') {
    const body = await readJson<{ date?: string; time?: string }>(req)
    if (!isISO(body?.date) || !isTime(body?.time)) return fail('날짜와 시간을 확인해 주세요.')
    const r = await db.prepare('SELECT * FROM reservations WHERE id=?').bind(b).first<ResRow>()
    if (!r || r.status === 'cancelled') return fail('바꿀 수 있는 예약을 찾을 수 없어요.', 404)
    if (!canChange(r)) return fail(tooLate, 409)
    if (startsAt({ date: body.date, time: body.time }) < Date.now()) return fail('지난 시간은 고를 수 없어요.', 409)
    if (body.date === r.date && body.time === r.time) return fail('지금 예약과 같은 시간이에요.', 409)
    const old = await db.prepare("SELECT * FROM reservations WHERE replaces=? AND status='pending'").bind(b).first<ResRow>()
    const err = await slotError(db, body.date, body.time, old?.id ?? r.id)
    if (err) return fail(err, 409)
    const dup = await db.prepare("SELECT 1 AS x FROM reservations WHERE phone=? AND name=? AND date=? AND time=? AND status<>'cancelled' AND id<>? AND id<>?").bind(r.phone, r.name, body.date, body.time, r.id, old?.id ?? '').first()
    if (dup && r.phone) return fail('이미 같은 시간에 예약이 있어요.', 409)
    // 환자가 다른 시간을 직접 고르면 병원의 제안은 지웁니다
    await db.prepare('UPDATE reservations SET offer=NULL WHERE id=? OR replaces=?').bind(r.id, r.id).run()
    if (r.status === 'pending') await db.prepare('UPDATE reservations SET date=?, time=? WHERE id=?').bind(body.date, body.time, r.id).run()
    else if (old) await db.prepare('UPDATE reservations SET date=?, time=? WHERE id=?').bind(body.date, body.time, old.id).run()
    else {
      await db.prepare('INSERT INTO reservations (id,name,phone,date,time,status,created_at,service,replaces) VALUES (?,?,?,?,?,?,?,?,?)')
        .bind(uid(), r.name, r.phone, body.date, body.time, 'pending', new Date().toISOString(), r.service ?? null, r.id).run()
    }
    tell('🔁 예약 시간 변경 신청', body.date, body.time)
    return json({ ok: true, kept: r.status === 'confirmed' })
  }
  // 병원이 제안한 시간을 환자가 누르면 바로 확정합니다 (병원이 확인하고 보낸 시간)
  if (a === 'reservations' && b && c === 'accept' && m === 'POST') {
    const body = await readJson<{ time?: string }>(req)
    const r = await db.prepare('SELECT * FROM reservations WHERE id=?').bind(b).first<ResRow>()
    const offer = r ? offerOf(r) : undefined
    if (!r || !offer || !isTime(body?.time) || !offer.times.includes(body.time)) return fail(`이미 지난 안내입니다. ${clinic.phone}로 전화해 주세요.`, 409)
    await db.prepare("UPDATE reservations SET date=?, time=?, status='confirmed', offer=NULL WHERE id=?").bind(offer.date, body.time, r.id).run()
    if (r.replaces) await db.prepare("UPDATE reservations SET status='cancelled' WHERE id=?").bind(r.replaces).run()
    tell('✅ 환자가 제안 시간을 선택해 확정됐습니다', offer.date, body.time)
    await sendAlimtalk(env, 'confirm', { ...r, date: offer.date, time: body.time })
    return json({ ok: true })
  }
  if (a === 'reservations' && b && c === 'cancel' && m === 'POST') {
    const r = await db.prepare('SELECT * FROM reservations WHERE id=?').bind(b).first<ResRow>()
    if (!r) return fail('예약을 찾을 수 없어요.', 404)
    if (r.status !== 'cancelled' && !canChange(r) && !(await staff())) return fail(tooLate, 409)
    // 이 예약에 걸린 변경 신청도 함께 취소합니다
    await db.prepare("UPDATE reservations SET status='cancelled' WHERE id=? OR (replaces=? AND status='pending')").bind(b, b).run()
    if (r.status !== 'cancelled') tell('❌ 환자가 예약을 취소했습니다', r.date, r.time)
    return json(toRes({ ...r, status: 'cancelled' }))
  }
  if (a === 'reservations' && b && !c && m === 'PATCH') {
    const body = await readJson<{ date?: string; time?: string }>(req)
    if (!isISO(body?.date) || !isTime(body?.time)) return fail('날짜와 시간을 확인해 주세요.')
    const r = await db.prepare('SELECT * FROM reservations WHERE id=?').bind(b).first<ResRow>()
    if (!r) return fail('예약을 찾을 수 없어요.', 404)
    if (!canChange(r) && !(await staff())) return fail(tooLate, 409)
    const err = await slotError(db, body.date, body.time, b)
    if (err) return fail(err, 409)
    await db.prepare("UPDATE reservations SET date=?, time=?, status='pending' WHERE id=?").bind(body.date, body.time, b).run()
    return json(toRes({ ...r, date: body.date, time: body.time, status: 'pending' }))
  }
  if (a === 'notices' && m === 'GET') {
    const rows = (await db.prepare('SELECT * FROM notices ORDER BY created_at DESC LIMIT 20').all<{ id: string; text: string; created_at: string }>()).results
    return json(rows.map((r) => ({ id: r.id, text: r.text, createdAt: r.created_at })))
  }
  // 손님에게는 게시 날짜가 된 글만 보여 줍니다 (예약 글은 숨김)
  if (a === 'columns' && m === 'GET') {
    const rows = (await db.prepare('SELECT * FROM columns WHERE date <= ? ORDER BY date DESC, created_at DESC LIMIT 200').bind(kstParts()).all<ColRow>()).results
    return json(rows.map(toCol))
  }
  if (a === 'notify' && m === 'GET') {
    const phone = normPhone(url.searchParams.get('phone'))
    const off = await db.prepare('SELECT 1 AS x FROM notify_off WHERE phone=?').bind(phone).first()
    return json({ on: !off })
  }
  if (a === 'notify' && m === 'PUT') {
    const body = await readJson<{ phone?: string; on?: boolean }>(req)
    const phone = normPhone(body?.phone)
    if (!validPhone(phone)) return fail('전화번호를 확인해 주세요.')
    if (body?.on) await db.prepare('DELETE FROM notify_off WHERE phone=?').bind(phone).run()
    else await db.prepare('INSERT OR IGNORE INTO notify_off (phone) VALUES (?)').bind(phone).run()
    return json({ ok: true })
  }
  if (a === 'outbox' && m === 'POST') {
    const body = await readJson<{ key?: string; kind?: string; to?: string; channel?: string; text?: string; status?: string }>(req)
    const to = normPhone(body?.to)
    if (!validPhone(to) || !body?.text) return fail('보낼 내용을 확인해 주세요.')
    await db.prepare('INSERT INTO outbox (id,key,kind,to_phone,channel,text,at,status) VALUES (?,?,?,?,?,?,?,?)')
      .bind(uid(), str(body.key, 100), str(body.kind, 20), to, str(body.channel, 20) || 'alimtalk', str(body.text, 500), new Date().toISOString(), 'preview').run()
    return json({ ok: true })
  }

  // ───── 관리자 (로그인 필요, 권한은 위에서 확인) ─────
  if (admin) {
    const [, x, y, z] = parts
    if (x === 'logout-all' && m === 'POST') {
      await logoutAll(db)
      const res = json({ ok: true })
      res.headers.append('Set-Cookie', logoutCookie())
      return res
    }
    // 직원이 직접 추가 (전화·방문 예약). 시간 제한 없이 넣되 '확인 전' 으로 두고, 직원이 확정 버튼을 눌러야 확정
    if (x === 'reservations' && !y && m === 'POST') {
      const body = await readJson<{ name?: string; phone?: string; date?: string; time?: string; service?: string }>(req)
      const name = str(body?.name, 30)
      if (!name) return fail('이름을 입력해 주세요.')
      if (!isISO(body?.date) || !isTime(body?.time)) return fail('날짜와 시간을 확인해 주세요.')
      await db.prepare('INSERT INTO reservations (id,name,phone,date,time,status,created_at,service) VALUES (?,?,?,?,?,?,?,?)')
        .bind(uid(), name, normPhone(body.phone).slice(0, 11), body.date, body.time, 'pending', new Date().toISOString(), serviceName(body.service)).run()
      return json({ ok: true })
    }
    // 다른 시간 제안 (확정은 환자가 누를 때). times 가 비면 제안 취소
    if (x === 'reservations' && y && z === 'offer' && m === 'POST') {
      const body = await readJson<{ date?: string; times?: unknown; reason?: string }>(req)
      const r = await db.prepare('SELECT * FROM reservations WHERE id=?').bind(y).first<ResRow>()
      if (!r || r.status === 'cancelled') return fail('예약을 찾을 수 없어요.', 404)
      const times = Array.isArray(body?.times) ? body.times.filter(isTime).sort().slice(0, 2) : []
      if (!times.length) {
        await db.prepare('UPDATE reservations SET offer=NULL WHERE id=?').bind(y).run()
        return json(toRes({ ...r, offer: null }))
      }
      if (!isISO(body?.date) || times.some((t) => startsAt({ date: body.date!, time: t }) < Date.now())) return fail('지난 시간은 보낼 수 없어요.')
      const reason = body.reason === 'taken' ? 'taken' : 'full'
      // 같은 제안의 알림톡이 이미 나갔으면 다시 보내지 않습니다 (직원 여럿이 동시에 눌러도 한 번만)
      const prev = r.offer ? (JSON.parse(r.offer) as Offer) : undefined
      if (prev?.alim === 'sent' && offerOf(r)) return json({ ...toRes(r), alimtalk: 'duplicate' })
      const offer = JSON.stringify({ date: body.date, times, reason, at: new Date().toISOString() })
      // 내가 본 제안 그대로일 때만 저장합니다. 그 사이 다른 사람이 먼저 눌렀으면 멈춥니다.
      const claim = await db.prepare('UPDATE reservations SET offer=? WHERE id=? AND offer IS ?').bind(offer, y, r.offer ?? null).run()
      if (!claim.meta?.changes) return json({ ...toRes(r), alimtalk: 'duplicate' })
      const alimtalk = await sendAlimtalk(env, 'offer', r, { '#{사유}': OFFER_REASON[reason], '#{제안}': `${prettyDate(body.date)} ${times.map(prettyTime).join(' 또는 ')}` })
      // 발송 결과와 시각을 남겨 화면에 보여 줍니다
      const saved = alimtalk ? JSON.stringify({ ...JSON.parse(offer), alim: alimtalk, at: new Date().toISOString() }) : offer
      if (alimtalk) await db.prepare('UPDATE reservations SET offer=? WHERE id=? AND offer=?').bind(saved, y, offer).run()
      return json({ ...toRes({ ...r, offer: saved }), alimtalk })
    }
    // 확정, 취소, 시간 변경
    if (x === 'reservations' && y && !z && m === 'PATCH') {
      const body = await readJson<{ status?: string; date?: string; time?: string; visit?: string }>(req)
      const r = await db.prepare('SELECT * FROM reservations WHERE id=?').bind(y).first<ResRow>()
      if (!r) return fail('예약을 찾을 수 없어요.', 404)
      // 오심/안 오심 표시만 바꾸는 요청: 예약 내용·알림톡은 건드리지 않습니다
      if (body && typeof body.visit === 'string' && body.status === undefined && body.date === undefined && body.time === undefined) {
        const visit = body.visit === 'came' || body.visit === 'absent' ? body.visit : null
        await db.prepare('UPDATE reservations SET visit=? WHERE id=?').bind(visit, y).run()
        return json(toRes({ ...r, visit }))
      }
      const status = ['pending', 'confirmed', 'cancelled'].includes(body?.status ?? '') ? body!.status! : r.status
      const date = isISO(body?.date) ? body.date : r.date
      const time = isTime(body?.time) ? body.time : r.time
      await db.prepare('UPDATE reservations SET status=?, date=?, time=?, offer=NULL WHERE id=?').bind(status, date, time, y).run()
      // 변경 신청을 확정하면 기존 예약은 취소됩니다
      if (status === 'confirmed' && r.replaces) await db.prepare("UPDATE reservations SET status='cancelled' WHERE id=?").bind(r.replaces).run()
      // 환자에게 알림톡: 새로 확정(시간을 바꿔 확정 포함)하거나 취소했을 때. 지난 예약과 변경 신청 거절은 보내지 않습니다
      const next = { ...r, status, date, time, offer: null }
      const moved = date !== r.date || time !== r.time
      const kind = status === 'confirmed' && (r.status !== 'confirmed' || moved) ? 'confirm'
        : status === 'cancelled' && r.status !== 'cancelled' && !(r.replaces && r.status === 'pending') ? 'cancel'
        : null
      const alimtalk = kind && startsAt(next) > Date.now() ? await sendAlimtalk(env, kind, next) : undefined
      return json({ ...toRes(next), alimtalk })
    }
    // 취소된 예약 기록 지우기 (취소 상태인 것만, 되살릴 수 없음)
    if (x === 'reservations' && y && !z && m === 'DELETE') {
      const r = await db.prepare('SELECT status FROM reservations WHERE id=?').bind(y).first<{ status: string }>()
      if (!r) return fail('예약을 찾을 수 없어요.', 404)
      if (r.status !== 'cancelled') return fail('취소된 예약만 지울 수 있어요.', 409)
      await db.prepare("DELETE FROM reservations WHERE id=? AND status='cancelled'").bind(y).run()
      return json({ ok: true })
    }
    if (x === 'reservations' && !y && m === 'GET') {
      await purge(db)
      const rows = (await db.prepare('SELECT * FROM reservations ORDER BY date, time').all<ResRow>()).results
      return json(rows.map(toRes))
    }
    if (x === 'reservations' && y && z === 'next-care' && m === 'PUT') {
      const care = await readJson<{ label?: string; endDate?: string } | null>(req)
      if (care && isISO(care.endDate)) await db.prepare('UPDATE reservations SET care_label=?, care_end=? WHERE id=?').bind(str(care.label, 50), care.endDate, y).run()
      else await db.prepare('UPDATE reservations SET care_label=NULL, care_end=NULL WHERE id=?').bind(y).run()
      return json({ ok: true })
    }
    if (x === 'closed-days' && !y && m === 'POST') {
      const body = await readJson<{ date?: string; reason?: string }>(req)
      if (!isISO(body?.date)) return fail('날짜가 올바르지 않아요.')
      await db.prepare('INSERT OR REPLACE INTO closed_days (date, reason) VALUES (?, ?)').bind(body.date, str(body.reason, 50)).run()
      return json({ ok: true })
    }
    if (x === 'closed-days' && y && m === 'DELETE') {
      await db.prepare('DELETE FROM closed_days WHERE date=?').bind(y).run()
      return json({ ok: true })
    }
    if (x === 'notices' && !y && m === 'POST') {
      const body = await readJson<{ id?: string; text?: string }>(req)
      const text = str(body?.text, 300)
      if (!text) return fail('공지 내용을 입력해 주세요.')
      if (body?.id) await db.prepare('UPDATE notices SET text=? WHERE id=?').bind(text, body.id).run()
      else await db.prepare('INSERT INTO notices (id,text,created_at) VALUES (?,?,?)').bind(uid(), text, new Date().toISOString()).run()
      return json({ ok: true })
    }
    if (x === 'notices' && y && m === 'DELETE') {
      await db.prepare('DELETE FROM notices WHERE id=?').bind(y).run()
      return json({ ok: true })
    }
    // 관리자에게는 예약 글까지 모두 보여 줍니다
    if (x === 'columns' && !y && m === 'GET') {
      const rows = (await db.prepare('SELECT * FROM columns ORDER BY date DESC, created_at DESC LIMIT 200').all<ColRow>()).results
      return json(rows.map(toCol))
    }
    if (x === 'columns' && !y && m === 'POST') {
      const body = await readJson<{ id?: string; title?: string; body?: string; date?: string }>(req)
      const title = str(body?.title, 100)
      const text = str(body?.body, 10000)
      if (!title || !text) return fail('제목과 내용을 입력해 주세요.')
      const date = isISO(body?.date) ? body.date : null
      if (body?.id) await db.prepare('UPDATE columns SET title=?, body=?, date=COALESCE(?, date) WHERE id=?').bind(title, text, date, body.id).run()
      else await db.prepare('INSERT INTO columns (id,title,body,date,created_at) VALUES (?,?,?,?,?)').bind(uid(), title, text, date ?? kstParts(), new Date().toISOString()).run()
      return json({ ok: true })
    }
    if (x === 'columns' && y && m === 'DELETE') {
      await db.prepare('DELETE FROM columns WHERE id=?').bind(y).run()
      return json({ ok: true })
    }
    if (x === 'outbox' && m === 'GET') {
      const rows = (await db.prepare('SELECT * FROM outbox ORDER BY at DESC LIMIT 200').all<{ id: string; key: string; kind: string; to_phone: string; channel: string; text: string; at: string; status: string }>()).results
      return json(rows.map((r) => ({ id: r.id, key: r.key, kind: r.kind, to: r.to_phone, channel: r.channel, text: r.text, at: r.at, status: r.status })))
    }
  }
  return fail('찾을 수 없어요.', 404)
}
