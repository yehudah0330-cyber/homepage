// 안내 메시지의 버튼으로 여는 "내 예약" 한 건 화면: 확인 · 시간 변경 · 취소
// 예약 시각 2시간 전부터는 화면에서 바꿀 수 없고 전화로 안내합니다 (서버에서도 막습니다).
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { clinic } from '../config/clinic'
import { booking, type OneReservation } from '../data/booking'
import { DAY_NAMES, addDays, fromISO, prettyDate, prettyTime, toISO, toMin } from '../lib/date'
import { OFFER_REASON } from '../data/types'
import { daySlots } from '../lib/schedule'
import { Icon } from '../site/Icon'
import { useToday } from './useToday'

const tel = `tel:${clinic.phone.replace(/\D/g, '')}`
const STATUS = { pending: '예약 신청을 확인 중입니다.', confirmed: '예약이 확정되었습니다.', cancelled: '예약이 취소되었습니다.' } as const

export default function AppReservation() {
  const { id = '' } = useParams()
  const { closed } = useToday()
  const navigate = useNavigate()
  const [r, setR] = useState<OneReservation | null>(null)
  const [missing, setMissing] = useState('')
  const [changing, setChanging] = useState(false)
  const [date, setDate] = useState('')
  const [time, setTime] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [info, setInfo] = useState('')

  const load = useCallback(() => booking.one(id).then(setR).catch((e: Error) => setMissing(e.message)), [id])
  useEffect(() => { load() }, [load])
  useEffect(() => { window.scrollTo(0, 0) }, [id])

  const slotsOf = (iso: string) => {
    if (closed[iso] !== undefined) return []
    const now = new Date()
    const min = iso === toISO(now) ? now.getHours() * 60 + now.getMinutes() + 10 : -1
    return daySlots(iso).filter((t) => toMin(t) > min)
  }
  const days = useMemo(() => Array.from({ length: clinic.bookingDays }, (_, i) => toISO(addDays(new Date(), i))), [])
  const slots = date ? slotsOf(date) : []

  const run = async (job: () => Promise<string>) => {
    setBusy(true)
    setErr('')
    try {
      const message = await job()
      setChanging(false)
      setDate('')
      setTime('')
      await load()
      setInfo(message)
      window.scrollTo(0, 0)
    } catch (e) {
      setErr((e as Error).message)
      await load()
    } finally {
      setBusy(false)
    }
  }
  const accept = (t: string) => {
    const offer = r?.offer
    if (!offer || !window.confirm(`${prettyDate(offer.date)} ${prettyTime(t)}
이 시간으로 예약할까요?`)) return
    run(async () => {
      await booking.accept(offer.id, t)
      // 변경 신청에 걸린 제안이었으면 이 화면의 예약은 취소되고 새 예약이 확정됩니다
      if (offer.id !== id) navigate(`/r/${offer.id}`, { replace: true })
      return `${prettyDate(offer.date)} ${prettyTime(t)} 예약이 확정되었습니다.`
    })
  }
  const cancel = () => {
    if (!r || !window.confirm(`${prettyDate(r.date)} ${prettyTime(r.time)} 예약을 취소할까요?`)) return
    run(async () => {
      await booking.cancel(r.id)
      return '예약이 취소되었습니다.'
    })
  }
  const change = () => {
    if (!r || !date || !time) return
    run(async () => {
      const done = await booking.change(r.id, date, time)
      return done.kept
        ? '변경 신청이 접수되었습니다. 아직 확정은 아닙니다. 병원이 확정하기 전까지는 기존 예약이 그대로입니다.'
        : '신청 시간이 바뀌었습니다. 아직 확정은 아닙니다. 병원에서 확인한 뒤 알려드리겠습니다.'
    })
  }

  return (
    <div className="ap">
      <div className="ap-page">
        <main className="ap-body top">
          <h1>내 예약</h1>
          <Link to="/reserve">‹ 예약 화면으로</Link>
          {info && <div className="ap-done" role="status"><p><b>{info}</b></p></div>}
          {missing ? (
            <section className="ap-card"><p>{missing}</p></section>
          ) : !r ? (
            <p>불러오는 중…</p>
          ) : (
            <section className="ap-card">
              <p className="ap-sum-when">{prettyDate(r.date)}<br />{prettyTime(r.time)}{r.status === 'confirmed' ? '에' : ''}</p>
              <p className={`ap-sum-when ap-state ${r.status}`}>{STATUS[r.status]}</p>
              <p className="ap-sum-when">{r.name}님{r.service ? ` · ${r.service}` : ''}</p>
              {r.offer && !changing && (
                <div className="ap-notice ap-offer">
                  <p><b>{r.status === 'pending' ? '신청하신' : '예약하신'} 시간은 {OFFER_REASON[r.offer.reason ?? 'full']}.</b><br />아래 시간으로 옮겨도 될까요?</p>
                  {r.offer.times.map((t) => (
                    <button key={t} type="button" className="ap-btn gold" disabled={busy} onClick={() => accept(t)}>{prettyDate(r.offer!.date)} {prettyTime(t)} 선택</button>
                  ))}
                </div>
              )}
              {r.next && <p className="ap-notice"><b>변경 신청 중</b><br />{prettyDate(r.next.date)} {prettyTime(r.next.time)}<br />병원이 확정하기 전까지는 위 예약이 그대로입니다.</p>}
              {r.status === 'cancelled' ? (
                <Link className="ap-btn gold" to="/reserve">다시 예약하기</Link>
              ) : r.past ? (
                <p>지난 예약입니다.</p>
              ) : !r.canChange ? (
                <p className="ap-notice"><b>예약 {clinic.changeCutoffHours}시간 전부터는 전화로만 변경·취소할 수 있습니다.</b></p>
              ) : !changing ? (
                <>
                  <button type="button" className={`ap-btn ${r.offer ? 'line' : 'gold'}`} disabled={busy} onClick={() => { setChanging(true); setInfo(''); setErr('') }}>{r.offer ? '다른 날·시간 고르기' : '시간 변경'}</button>
                  <button type="button" className="ap-btn line" disabled={busy} onClick={cancel}>예약 취소</button>
                  <p>변경·취소는 예약 {clinic.changeCutoffHours}시간 전까지 할 수 있습니다.</p>
                </>
              ) : null}
              {err && <p className="ap-err" role="alert">{err}</p>}
            </section>
          )}

          {r && changing && r.canChange && (
            <>
              <h2 className="ap-label ap-step now"><i>1</i><span>새 날짜를 누르세요</span></h2>
              <div className="ap-days">
                {days.map((d, i) => {
                  const dt = fromISO(d)
                  const off = slotsOf(d).length === 0
                  return (
                    <button key={d} type="button" disabled={off} aria-pressed={date === d} onClick={() => { setDate(d); setTime(''); setErr('') }}>
                      <small>{i === 0 ? '오늘' : DAY_NAMES[dt.getDay()]}</small>
                      <b>{dt.getDate()}</b>
                      <small>{off ? '마감' : `${dt.getMonth() + 1}월`}</small>
                    </button>
                  )
                })}
              </div>
              <h2 className="ap-label ap-step now"><i>2</i><span>새 시간을 누르세요</span></h2>
              {!date ? <p className="ap-how-to">날짜를 먼저 눌러 주세요.</p> : (
                <div className="ap-slots">
                  {slots.map((t) => <button key={t} type="button" aria-pressed={time === t} onClick={() => { setTime(t); setErr('') }}>{t}</button>)}
                </div>
              )}
              <section className="ap-summary" aria-live="polite">
                {date && time && <p className="ap-sum-when">{prettyDate(date)}<br />{prettyTime(time)}</p>}
                {err && <p className="ap-err" role="alert">{err}</p>}
                <button type="button" className="ap-btn gold ap-go" disabled={busy || !date || !time} onClick={change}>{busy ? '보내는 중…' : '이 시간으로 변경 신청'}</button>
                <button type="button" className="ap-btn line" onClick={() => { setChanging(false); setDate(''); setTime('') }}>그만두기</button>
              </section>
            </>
          )}

          <a className="ap-btn line" href={tel}><Icon name="phone" />전화하기 {clinic.phone}</a>
          {clinic.kakaoChat && <a className="ap-btn kakao" href={clinic.kakaoChat} target="_blank" rel="noopener noreferrer">카카오톡으로 문의</a>}
        </main>
      </div>
    </div>
  )
}
