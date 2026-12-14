// 예약
// - 온라인 예약이 열려 있으면: 이름·전화번호를 넣고 "예약 신청" → 병원이 확인해 확정합니다.
// - 닫혀 있으면: 카카오톡 채팅이나 전화로 신청합니다. (로그인한 직원에게는 시험용 신청 화면이 보입니다)
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { PrivacyText } from '../components/ui'
import { clinic } from '../config/clinic'
import { booking } from '../data/booking'
import type { Reservation } from '../data/types'
import { DAY_NAMES, addDays, fromISO, normPhone, prettyDate, prettyPhone, prettyTime, toISO, toMin, todayISO, validPhone } from '../lib/date'
import { getMe, setMe } from '../lib/prefs'
import { daySlots } from '../lib/schedule'
import { Icon } from '../site/Icon'
import { useToday } from './useToday'

const tel = `tel:${clinic.phone.replace(/\D/g, '')}`
const STATUS = { pending: '확인 중', confirmed: '확정', cancelled: '취소' } as const

// 신청한 시각(한국 시간)이 진료시간 안인지 봅니다. 점심시간은 진료시간으로 칩니다.
const inClinicHours = (createdAt: string, closed: Record<string, string>) => {
  const k = new Date(Date.parse(createdAt) + 9 * 3_600_000)
  const iso = k.toISOString().slice(0, 10)
  const hours = clinic.hours[k.getUTCDay()]
  if (!hours || closed[iso] !== undefined || clinic.closedHolidays[iso] !== undefined) return false
  const min = k.getUTCHours() * 60 + k.getUTCMinutes()
  return min >= toMin(hours.open) && min < toMin(hours.close)
}

export default function AppBook() {
  const [params] = useSearchParams()
  const { closed } = useToday()
  const [mode, setMode] = useState({ open: false, preview: false })
  const [cares, setCares] = useState<string[]>(() => clinic.services.filter((s) => s.id === params.get('care')).map((s) => s.id))
  const [date, setDate] = useState('')
  const [time, setTime] = useState('')
  const [copied, setCopied] = useState(false)
  const [name, setName] = useState(getMe().name)
  const [phone, setPhone] = useState(getMe().phone)
  const [agree, setAgree] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [done, setDone] = useState<Reservation | null>(null)
  const [mine, setMine] = useState<Reservation[]>([])
  const [avail, setAvail] = useState<Record<string, number>>({})
  const online = mode.open || mode.preview

  useEffect(() => { booking.status().then(setMode).catch(() => undefined) }, [])
  useEffect(() => {
    setAvail({})
    if (date && online) booking.availability(date).then(setAvail).catch(() => undefined)
  }, [date, online])

  const loadMine = useCallback(() => {
    const me = getMe()
    if (!me.name || !me.phone) return
    booking.mine(me.name, me.phone).then((l) => setMine(l.filter((r) => r.date >= todayISO()))).catch(() => undefined)
  }, [])
  useEffect(() => { if (online) loadMine() }, [online, loadMine])

  const slotsOf = (iso: string) => {
    if (closed[iso] !== undefined) return []
    const now = new Date()
    const min = iso === toISO(now) ? now.getHours() * 60 + now.getMinutes() + 10 : -1
    return daySlots(iso).filter((t) => toMin(t) > min)
  }
  const days = useMemo(() => Array.from({ length: clinic.bookingDays }, (_, i) => toISO(addDays(new Date(), i))), [])
  // 달력: 오늘이 든 주의 일요일부터, 마지막 예약 가능일이 든 주의 토요일까지
  const calDays = useMemo(() => {
    const first = fromISO(days[0]); first.setDate(first.getDate() - first.getDay())
    const last = fromISO(days[days.length - 1]); last.setDate(last.getDate() + (6 - last.getDay()))
    const out: string[] = []
    for (const d = new Date(first); d <= last; d.setDate(d.getDate() + 1)) out.push(toISO(d))
    return out
  }, [days])
  const calTitle = (() => {
    const a = fromISO(days[0]); const b = fromISO(days[days.length - 1])
    return a.getMonth() === b.getMonth() ? `${a.getFullYear()}년 ${a.getMonth() + 1}월` : `${a.getFullYear()}년 ${a.getMonth() + 1}월 ~ ${b.getMonth() + 1}월`
  })()
  const slots = date ? slotsOf(date) : []
  const picked = clinic.services.filter((s) => cares.includes(s.id)).map((s) => s.title).join(', ')
  const ready = !!(date && time && slots.includes(time)) // 진료 선택은 하지 않아도 예약 가능
  const message = ready ? `[${clinic.name} 예약 요청]\n날짜: ${prettyDate(date)}\n시간: ${prettyTime(time)}\n진료: ${picked || '(선택 안 함)'}\n성함: ` : ''
  const reset = () => { setCopied(false); setErr(''); setDone(null) }
  // 지금 눌러야 할 단계 (신청이 끝났으면 표시하지 않음)
  const step = done ? 0 : !date ? 1 : !ready ? 2 : 3
  const head = (n: number, text: string) => (
    <h2 className={`ap-label ap-step${step === n ? ' now' : ''}${step > n ? ' ok' : ''}`}>
      <i>{step > n ? '✓' : n}</i><span>{text}</span>
    </h2>
  )
  // 신청이 끝나면 안내가 바로 보이도록 옮겨 줍니다
  const doneRef = useRef<HTMLDivElement>(null)
  useEffect(() => { if (done) doneRef.current?.scrollIntoView({ block: 'start' }) }, [done])
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }

  const submit = async () => {
    if (!ready) return
    if (!name.trim()) return setErr('이름을 입력해 주세요.')
    if (/[,，、/&+ㆍ·\s]|그리고/.test(name.trim())) return setErr('한 번에 한 분만 예약할 수 있습니다. 함께 오시면 각각 따로 예약해 주세요.')
    if (!validPhone(phone)) return setErr('휴대전화 번호를 확인해 주세요. (예: 010-1234-5678)')
    if (!agree) return setErr('개인정보 수집에 동의해 주세요.')
    setBusy(true)
    setErr('')
    try {
      const r = await booking.request({ name: name.trim(), phone: normPhone(phone), date, time, service: picked })
      setMe({ name: name.trim(), phone: normPhone(phone) })
      setDone(r)
      setTime('')
      loadMine()
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const cancel = async (r: Reservation) => {
    if (!window.confirm(`${prettyDate(r.date)} ${prettyTime(r.time)} 예약을 취소할까요?`)) return
    try {
      await booking.cancel(r.id)
      loadMine()
    } catch (e) {
      window.alert((e as Error).message)
    }
  }

  return (
    <main className="ap-body top">
      <h1>진료 예약</h1>
      {mode.preview && <p className="ap-notice"><b>시험 모드</b> 로그인한 직원에게만 보이는 신청 화면입니다. 환자에게는 아직 열리지 않았습니다.</p>}
      <div className="ap-guide">
        <p>아래 순서대로 눌러 주세요</p>
        <ol>
          <li><i>1</i>날짜 누르기</li>
          <li><i>2</i>시간 누르기</li>
          <li><i>3</i>원하시는 진료 누르기</li>
          <li><i>4</i>{online ? '이름·전화번호 넣고 예약 신청' : '카카오톡이나 전화로 신청'}</li>
        </ol>
      </div>
      <p className="ap-hours-line">
        <b>진료시간</b>
        <br />월·수·금 {clinic.hours[1]?.open}~{clinic.hours[1]?.close}
        <br />화·목 {clinic.hours[2]?.open}~{clinic.hours[2]?.close}
        <br />토 {clinic.hours[6]?.open}~{clinic.hours[6]?.close} (점심시간 없음)
        <br />점심시간 {clinic.hours[1]?.lunchStart}~{clinic.hours[1]?.lunchEnd}
        <br />일요일 휴진
      </p>

      {head(1, '날짜를 누르세요')}
      <div className="ap-cal" role="group" aria-label="날짜">
        <p className="ap-cal-title">{calTitle}</p>
        <div className="ap-cal-grid">
          {DAY_NAMES.map((n, k) => <span key={n} className={`ap-cal-dow${k === 0 ? ' sun' : ''}`}>{n}</span>)}
          {calDays.map((d) => {
            const dt = fromISO(d)
            const inRange = d >= days[0] && d <= days[days.length - 1]
            const off = !inRange || slotsOf(d).length === 0
            const rest = closed[d] !== undefined || clinic.closedHolidays[d] !== undefined || !clinic.hours[dt.getDay()]
            return (
              <button key={d} type="button" disabled={off} aria-pressed={date === d} aria-label={`${prettyDate(d)}${off ? (inRange ? (rest ? ' 휴진' : ' 마감') : ' 예약 불가') : ''}`} className={dt.getDay() === 0 ? 'sun' : ''} onClick={() => { setDate(d); setTime(''); reset() }}>
                <b>{dt.getDate() === 1 ? `${dt.getMonth() + 1}/1` : dt.getDate()}</b>
                <small>{d === days[0] ? '오늘' : !inRange ? '' : rest ? '휴진' : off ? '마감' : clinic.openHolidays[d] ? '진료' : ''}</small>
              </button>
            )
          })}
        </div>
        <p className="ap-cal-note">오늘부터 {clinic.bookingDays}일 동안 예약할 수 있습니다. 흐린 날짜는 누를 수 없습니다.</p>
      </div>

      {head(2, '시간을 누르세요')}
      <p className="ap-how-to">{date ? '원하시는 시간을 누르세요.' : '날짜를 먼저 눌러 주세요.'}</p>
      {date && (
        <div className="ap-slots">
          {slots.map((t) => (
            <button key={t} type="button" aria-pressed={time === t} onClick={() => { setTime(t); reset() }}>
              {t}{avail[t] === 0 && <small>붐빔</small>}
            </button>
          ))}
        </div>
      )}

      {head(3, '원하시는 진료를 누르세요')}
      <p className="ap-how-to">아래 진료 중 원하시는 진료를 눌러 주세요.</p>
      <div className="ap-chips multi">
        {clinic.services.map((s) => (
          <button key={s.id} type="button" aria-pressed={cares.includes(s.id)} onClick={() => { setCares((c) => (c.includes(s.id) ? c.filter((x) => x !== s.id) : [...c, s.id])); reset() }}>{s.title}</button>
        ))}
      </div>
      <p className="ap-multi">2개 이상 선택도 가능합니다.</p>


      <section className="ap-summary" aria-live="polite">
        {done && (
          <div className="ap-done" role="status" ref={doneRef}>
            <p className="ap-sum-when">예약 신청이 접수되었습니다</p>
            <p>{prettyDate(done.date)} {prettyTime(done.time)}</p>
            {inClinicHours(done.createdAt, closed)
              ? <p><b>아직 확정은 아닙니다.</b><br />병원에서 확인한 뒤 확정 여부를 알려드리겠습니다.</p>
              : <p><b>접수되었으나 아직 확정은 아닙니다.</b><br />지금은 진료시간이 아니어서, 다음 진료시간에 확인한 뒤 확정 여부를 알려드리겠습니다.</p>}
            <p>아래 "내 예약"에서도 확인하실 수 있습니다.</p>
          </div>
        )}
        {ready ? (
          <>
            <p className="ap-sum-when">{prettyDate(date)}<br />{prettyTime(time)}{picked ? ` · ${picked}` : ""}</p>
            {online ? (
              <>
                {avail[time] === 0 && <p>예약이 많은 시간입니다. 병원에서 다른 시간을 안내드릴 수 있습니다.</p>}
                <label className="ap-field">이름<input autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} /></label>
                <p className="ap-hint">한 분씩 따로 예약해 주세요. 함께 오시면 각자 예약해 주세요.</p>
                <label className="ap-field">휴대전화<input inputMode="tel" autoComplete="tel" placeholder="010-0000-0000" value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
                <label className="ap-agree"><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} /> 개인정보 수집·이용에 동의합니다 (필수)</label>
                <details className="ap-msg"><summary>수집·이용 내용 보기</summary><PrivacyText /></details>
                {err && <p className="ap-err" role="alert">{err}</p>}
                <button type="button" className="ap-btn gold ap-go" disabled={busy} onClick={submit}>{busy ? '보내는 중…' : '예약 신청'}</button>
              </>
            ) : (
              <>
                <p><b>아직 예약이 확정되지 않았습니다.</b> 병원의 답을 받으면 확정됩니다.</p>
                {clinic.kakaoChat && (
                  <>
                    <a className="ap-btn kakao" href={clinic.kakaoChat} target="_blank" rel="noopener noreferrer" onClick={() => copy(message)}>카카오톡으로 보내기</a>
                    <ol className="ap-how">
                      <li>위 버튼을 누르면 <b>예약 내용이 복사</b>되고 병원 채팅창이 열립니다.</li>
                      <li>입력칸을 <b>길게 눌러 붙여넣기</b>를 하세요.</li>
                      <li><b>성함을 적고 보내기</b>를 누르세요.</li>
                    </ol>
                    {copied && <p className="ap-copied" role="status">예약 내용을 복사했습니다.</p>}
                    <details className="ap-msg"><summary>복사되는 내용 보기</summary><pre>{message}</pre></details>
                  </>
                )}
              </>
            )}
          </>
        ) : (
          !done && (
            <>
              <p>진료 종류, 날짜, 시간을 고르면 <b>{online ? '신청 칸이 여기에 나타납니다' : '예약 내용이 여기에 정리됩니다'}</b>.</p>
              {!online && clinic.kakaoChat && <a className="ap-btn kakao" href={clinic.kakaoChat} target="_blank" rel="noopener noreferrer">카카오톡으로 문의하기</a>}
            </>
          )
        )}
        <a className="ap-btn line" href={tel}><Icon name="phone" />전화하기 {clinic.phone}</a>
        {online && clinic.kakaoChat && <a className="ap-ask" href={clinic.kakaoChat} target="_blank" rel="noopener noreferrer">궁금한 점은 카카오톡으로 문의</a>}
      </section>

      {online && mine.length > 0 && (
        <section className="ap-card">
          <h2>내 예약</h2>
          {mine.map((r) => (
            <div key={r.id} className={`ap-mine ${r.status}`}>
              <p><b>{prettyDate(r.date)} {prettyTime(r.time)}</b> <span>{STATUS[r.status]}</span></p>
              <p>{r.name}님 · {prettyPhone(r.phone)}{r.service ? ` · ${r.service}` : ''}</p>
              {r.status !== 'cancelled' && <Link className="ap-btn line" to={`/r/${r.id}`}>시간 변경</Link>}
              {r.status !== 'cancelled' && <button type="button" onClick={() => cancel(r)}>예약 취소</button>}
            </div>
          ))}
        </section>
      )}
      <p className="ap-foot"><Link to="/privacy">개인정보 처리 안내</Link></p>
    </main>
  )
}
