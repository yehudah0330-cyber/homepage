// 예약 현황: 확인할 신청이 맨 위, 그 아래 달력(기본) 또는 목록. 1분마다 새로 불러옵니다.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type DragEvent, type FormEvent } from 'react'
import { Msg } from '../../components/ui'
import { clinic } from '../../config/clinic'
import { booking } from '../../data/booking'
import { OFFER_REASON, type OfferReason, type Reservation } from '../../data/types'
import { DAY_NAMES, addDays, fromISO, fromMin, normPhone, toMin, prettyDate, prettyPhone, prettyTime, toISO, todayISO } from '../../lib/date'
import { daySlots } from '../../lib/schedule'

const offerText = (date: string, times: string[]) => `${prettyDate(date)} ${times.map(prettyTime).join(' 또는 ')}`
// 다른 시간 제안 문구 (알림톡 검수를 받을 문구와 같게 유지합니다)
const proposal = (r: Reservation, date: string, times: string[], reason: OfferReason = 'full') => [
  `[${clinic.name}]`,
  `${r.name}님, ${prettyDate(r.date)} ${prettyTime(r.time)} 예약 시간은 ${OFFER_REASON[reason]}.`,
  '아래 시간으로 옮겨도 될까요?', '', `■ ${offerText(date, times)}`,
  '', '아래에서 원하시는 시간을 골라 주세요.', '다른 날이나 시간도 고를 수 있습니다.',
  `${location.origin}/r/${r.id}`, `문의: ${clinic.phone}`
].join('\n')
// 큰 글씨 달력 (크롬 기본 달력이 작아서 직접 만듦)
function DatePick({ value, onChange }: { value: string; onChange: (iso: string) => void }) {
  const [open, setOpen] = useState(false)
  const [ym, setYm] = useState(() => { const d = fromISO(value || todayISO()); return { y: d.getFullYear(), m: d.getMonth() } })
  const first = new Date(ym.y, ym.m, 1)
  const days = new Date(ym.y, ym.m + 1, 0).getDate()
  const cells: (number | null)[] = [...Array(first.getDay()).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)]
  const move = (n: number) => { const d = new Date(ym.y, ym.m + n, 1); setYm({ y: d.getFullYear(), m: d.getMonth() }) }
  return (
    <div className="adm-datepick">
      <button type="button" className="adm-datebtn" aria-expanded={open} onClick={() => { if (!open) { const d = fromISO(value || todayISO()); setYm({ y: d.getFullYear(), m: d.getMonth() }) } setOpen(!open) }}>
        <span>{prettyDate(value)}</span><span aria-hidden="true">📅</span>
      </button>
      {open && (
        <div className="adm-dp-pop" role="dialog" aria-label="날짜 고르기">
          <div className="adm-dp-head">
            <button type="button" aria-label="이전 달" onClick={() => move(-1)}>‹</button>
            <b>{ym.y}년 {ym.m + 1}월</b>
            <button type="button" aria-label="다음 달" onClick={() => move(1)}>›</button>
          </div>
          <div className="adm-dp-grid">
            {DAY_NAMES.map((n) => <span key={n} className="adm-dp-dow">{n}</span>)}
            {cells.map((d, i) => {
              if (!d) return <span key={i} />
              const iso = toISO(new Date(ym.y, ym.m, d))
              const closed = !clinic.hours[new Date(ym.y, ym.m, d).getDay()]
              return <button key={i} type="button" className={closed ? 'closed' : ''} aria-pressed={iso === value} onClick={() => { onChange(iso); setOpen(false) }}>{d}</button>
            })}
          </div>
        </div>
      )}
    </div>
  )
}

// 15분 간격 시각 (점심시간 제외)
function quarterSlots(iso: string) {
  const h = clinic.hours[fromISO(iso || todayISO()).getDay()]
  if (!h) return []
  const out: string[] = []
  for (let t = toMin(h.open); t <= toMin(h.close) - 15; t += 15) {
    if (h.lunchStart && h.lunchEnd && t >= toMin(h.lunchStart) && t < toMin(h.lunchEnd)) continue
    out.push(fromMin(t))
  }
  return out
}

// 환자에게 보내는 안내 문구 (카톡 붙여넣기와 문자에 같이 씁니다)
// 지난 예약인지, 오심/안 오심 표시 글자
const isPast = (r: { date: string; time: string }) => Date.parse(`${r.date}T${r.time}:00+09:00`) < Date.now()
// 일찍 오신 분을 위해 예약 당일에는 시간 전에도 '오셨음'을 누를 수 있습니다. '안 오심'은 시간이 지난 뒤에만.
const canMark = (r: Reservation) => r.status === 'confirmed' && (isPast(r) || r.date === todayISO())
const visitMark = (r: Reservation) => (r.visit === 'came' ? '✓ ' : r.visit === 'absent' ? '✗ ' : '')
const stateCls = (r: Reservation) => `${r.status}${isPast(r) ? ' past' : ''}${r.visit ? ` ${r.visit}` : ''}`

const KIND = { confirmed: '예약 확정', pending: '시간 조정 안내', cancelled: '예약 취소' } as const
const notice = (r: Reservation) => {
  if (r.offer) return proposal(r, r.offer.date, r.offer.times, r.offer.reason)
  const when = `${prettyDate(r.date)} ${prettyTime(r.time)}`
  const lines = {
    confirmed: [`${r.name}님, 예약이 확정되었습니다.`, '', `■ 일시: ${when}`, '■ 위치: 수원시 영통구 태장로 84 망포프라자 2층', `■ 변경·취소: ${clinic.phone}`, '', '감사합니다.'],
    pending: [`${r.name}님, 신청하신 ${when}은`, '예약이 많아 다른 시간을 안내드립니다.', '', '■ 가능한 시간: ', '', '편하신 시간을 답장해 주세요.', `문의: ${clinic.phone}`],
    cancelled: [`${r.name}님, ${when} 예약이 취소되었습니다.`, '', `다시 예약하시려면 ${clinic.phone}로 연락 주세요.`, '감사합니다.']
  }[r.status]
  return [`[${clinic.name}]`, ...lines].join('\n')
}

// 확정·취소 때 서버가 알림톡을 보낸 결과
const ALIM = {
  sent: { kind: 'ok', text: '환자에게 알림톡을 보냈습니다.' },
  failed: { kind: 'error', text: '알림톡을 보내지 못했습니다. 전화나 "직접 안내"로 알려 주세요.' },
  nophone: { kind: 'info', text: '휴대전화 번호가 없어 알림톡을 보내지 않았습니다.' },
  notemplate: { kind: 'info', text: '제안을 저장했습니다. 제안 알림톡은 카카오 심사 전이라 아직 가지 않습니다.' },
  duplicate: { kind: 'info', text: '같은 제안의 알림톡이 이미 나갔습니다. 다시 보내지 않았습니다.' }
} as const

// 넓은 PC 화면에서는 왼쪽 달력, 오른쪽 예약 내용. 화면 크기가 바뀌면 다시 맞춥니다.
function useViewport() {
  const read = () => ({ wide: window.matchMedia('(min-width: 1100px)').matches, height: window.innerHeight })
  const [size, setSize] = useState(read)
  useEffect(() => {
    const on = () => setSize(read())
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  }, [])
  return size
}
// 달력 한 칸에 글자가 잘리지 않고 들어가는 줄 수
function nameLines(height: number, weeks: number) {
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
  const calendar = Math.min(Math.max(height - 8 * rem, Math.min(23 * rem, 380)), 52 * rem)
  const cell = (calendar - 4.4 * rem) / weeks - 3
  // 글자 크기는 화면이 낮으면 함께 작아집니다 (theme.css 와 같은 기준)
  const line = Math.min(0.8 * rem, 0.024 * height) * 1.25 + 0.5
  return Math.max(1, Math.floor((cell - Math.min(rem, 0.024 * height) * 1.5 - 6) / line))
}
// 끌어 옮기기는 마우스를 쓰는 PC에서만 (휴대폰은 화면 스크롤과 겹칩니다)
const canDrag = window.matchMedia('(hover: hover) and (pointer: fine)').matches
const byTime = (a: Reservation, b: Reservation) => (a.date + a.time).localeCompare(b.date + b.time)

export default function Reservations() {
  const { wide, height } = useViewport()
  const [all, setAll] = useState<Reservation[] | null>(null)
  const [closed, setClosed] = useState<Record<string, string>>({})
  const [err, setErr] = useState('')
  const [alim, setAlim] = useState<{ name: string; result: keyof typeof ALIM } | null>(null)
  const [view, setView] = useState<'cal' | 'list'>('cal')
  const [day, setDay] = useState(todayISO())
  const [month, setMonth] = useState(todayISO().slice(0, 7))
  const [picked, setPicked] = useState('')
  const [pop, setPop] = useState('') // 달력에서 펼쳐 놓은 날짜
  const popRef = useRef<HTMLDivElement>(null)
  const [edit, setEdit] = useState('')
  const [cxlPicked, setCxlPicked] = useState<string[]>([]) // 취소 목록에서 체크한 예약 번호
  const [date, setDate] = useState('')
  const [times2, setTimes2] = useState<string[]>([]) // 제안할 시간 (최대 2개)
  const [why, setWhy] = useState<OfferReason>('full')
  const [dragging, setDragging] = useState('') // 끌고 있는 예약 번호
  const [moving, setMoving] = useState('') // 끌어다 놓고 확인을 기다리는 예약 번호
  const [adding, setAdding] = useState(false)
  const [form, setForm] = useState({ name: '', phone: '', date: todayISO(), time: '10:00', service: '' })
  const [copied, setCopied] = useState<{ id: string; ok: boolean } | null>(null)
  const dayRef = useRef<HTMLElement>(null)
  const formRef = useRef<HTMLFormElement>(null)
  const hover = useRef<{ date: string; timer?: number }>({ date: '' }) // 끄는 중 달력 날짜 위에 머문 시간

  const load = useCallback(
    () => Promise.all([booking.list(), booking.closedDays()]).then(([l, c]) => { setAll(l); setClosed(c); setErr('') }).catch((e: Error) => setErr(e.message)),
    []
  )
  useEffect(() => {
    load()
    const id = setInterval(load, 60_000)
    // 다른 창을 보다가 돌아오면 바로 새로 불러옵니다
    const back = () => { if (!document.hidden) load() }
    document.addEventListener('visibilitychange', back)
    window.addEventListener('focus', back)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', back)
      window.removeEventListener('focus', back)
    }
  }, [load])
  // 직접 넣는 중에는 달력에서 누른 날짜가 그대로 입력됩니다
  useEffect(() => { if (adding) setForm((f) => (f.date === day ? f : { ...f, date: day })) }, [adding, day])
  useEffect(() => { if (adding) formRef.current?.scrollIntoView({ block: 'nearest' }) }, [adding, form.date, form.time])

  // 펼친 창: 누른 날짜 칸 자리에서 아래로 길어지고, 화면 밖으로 나가면 위로 당깁니다
  useLayoutEffect(() => {
    const box = popRef.current
    const main = box?.parentElement
    const cell = main?.querySelector<HTMLElement>(`.cal-day[data-d="${pop}"]`)
    if (!box || !main || !cell) return
    const m = main.getBoundingClientRect()
    const c = cell.getBoundingClientRect()
    box.style.minHeight = `${c.height}px`
    const left = Math.min(Math.max(c.left - m.left + (c.width - box.offsetWidth) / 2, 0), m.width - box.offsetWidth)
    const top = Math.max(Math.min(c.top, window.innerHeight - box.offsetHeight - 8), 8) - m.top
    box.style.left = `${left}px`
    box.style.top = `${top}px`
  }, [pop, all, wide, height])
  // 바깥을 누르거나 Esc 를 누르면 닫습니다
  useEffect(() => {
    if (!pop) return
    const down = (e: PointerEvent) => { if (!(e.target as Element).closest('.cal-pop, .cal-day')) setPop('') }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setPop('') }
    document.addEventListener('pointerdown', down)
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('pointerdown', down); document.removeEventListener('keydown', key) }
  }, [pop])

  const run = async (job: () => Promise<unknown>) => {
    try {
      setAlim(null)
      const done = (await job()) as { name?: string; alimtalk?: keyof typeof ALIM } | undefined
      if (done?.alimtalk) setAlim({ name: done.name ?? '', result: done.alimtalk })
      setEdit('')
      setMoving('')
      await load()
    } catch (e) {
      setErr((e as Error).message)
    }
  }

  const copy = async (r: Reservation) => {
    const ok = await navigator.clipboard.writeText(notice(r)).then(() => true, () => false)
    setCopied({ id: r.id + r.status, ok })
  }

  const list = [...(all ?? [])].sort(byTime)
  const coming = list.filter((r) => r.date >= todayISO())
  const waiting = coming.filter((r) => r.status === 'pending')
  const confirmed = coming.filter((r) => r.status === 'confirmed')
  // 취소 목록: 일주일 전 예약까지 보여 줘서 지울 수 있게 합니다
  const weekAgo = toISO(addDays(new Date(), -7))
  const cancelled = list.filter((r) => r.status === 'cancelled' && r.date >= weekAgo)
  const live = (d: string) => list.filter((r) => r.date === d && r.status !== 'cancelled')
  // 취소된 예약은 달력 칸에는 나오지 않고, 날짜를 누르면 아래에 이름이 취소선으로 보입니다
  const dead = (d: string) => list.filter((r) => r.date === d && r.status === 'cancelled').sort((a, b) => a.time.localeCompare(b.time))
  const inHour = (d: string, t: string) => live(d).filter((x) => x.time.slice(0, 2) === t.slice(0, 2)).length
  const toggleTime = (t: string) => setTimes2((now) => (now.includes(t) ? now.filter((x) => x !== t) : [...now, t].slice(-2).sort()))
  const offReason = (d: string) => closed[d] ?? clinic.closedHolidays[d] ?? (clinic.hours[fromISO(d).getDay()] ? undefined : '휴진')

  const startPanel = (r: Reservation, d: string, picks: string[]) => {
    setDate(d)
    setTimes2(picks)
    setWhy(inHour(r.date, r.time) >= clinic.busyPerHour ? 'full' : 'taken')
  }
  // ── 끌어 옮기기: 놓아도 바로 바뀌지 않고 확인창을 엽니다 ──
  const drag = (r: Reservation) => !canDrag || r.date < todayISO() ? {} : {
    draggable: true,
    onDragStart: (e: DragEvent) => {
      e.dataTransfer.setData('text/plain', r.id)
      e.dataTransfer.effectAllowed = 'move'
      // 끌기 시작하는 순간에 화면을 바꾸면 크롬이 끌기를 멈춰서 한 박자 뒤에 표시합니다
      setTimeout(() => {
        setDragging(r.id)
        setPop('')
        // 오른쪽 시간표를 그 예약의 날짜·시간으로 맞춥니다
        if (r.date !== day) { setDay(r.date); setPicked('') }
        setTimeout(() => {
          const box = document.querySelector('.side-scroll')
          const row = box?.querySelector(`li[data-time="${r.time}"]`)
          if (box && row) box.scrollTop += row.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientHeight / 2
        }, 60)
      }, 0)
    },
    onDragEnd: () => { stopHover(); setDragging('') }
  }
  const stopHover = () => { window.clearTimeout(hover.current.timer); hover.current = { date: '' } }
  // 끄는 채로 달력의 다른 날짜에 잠깐 머물면 오른쪽 시간표가 그 날짜로 바뀝니다
  const peek = (d: string) => {
    if (!dragging || hover.current.date === d) return
    stopHover()
    hover.current = { date: d, timer: window.setTimeout(() => { setDay(d); setPicked('') }, 600) }
  }
  // 오른쪽 칸 위·아래 끝에 가져가면 저절로 스크롤합니다
  const edgeScroll = (e: DragEvent) => {
    stopHover()
    const box = e.currentTarget
    const { top, bottom } = box.getBoundingClientRect()
    if (e.clientY < top + 45) box.scrollTop -= 14
    else if (e.clientY > bottom - 45) box.scrollTop += 14
  }
  const dropOn = (d: string, t?: string) => ({
    onDragOver: (e: DragEvent) => {
      if (!dragging || d < todayISO() || offReason(d) !== undefined) return
      e.preventDefault()
      e.currentTarget.classList.add('over')
      if (t === undefined) peek(d)
    },
    onDragLeave: (e: DragEvent) => e.currentTarget.classList.remove('over'),
    onDrop: (e: DragEvent) => {
      e.preventDefault()
      e.currentTarget.classList.remove('over')
      stopHover()
      const r = (all ?? []).find((x) => x.id === dragging)
      setDragging('')
      if (!r || (d === r.date && (t === undefined || t === r.time))) return
      startPanel(r, d, t ? [t] : [])
      setEdit('')
      setMoving(r.id)
    }
  })

  // 날짜·15분 버튼을 고르고 제안하거나 확정하는 칸
  const panel = (r: Reservation) => (
    <div className="adm-edit">
      <div className="adm-sendbar">
        {times2.length === 0 ? <p><b>① 아래에서 시간을 1~2개 누르세요 → ② 여기 보내기 버튼이 나옵니다</b></p> : (
          <>
            <p className="adm-preview">{proposal(r, date, times2, why)}</p>
            <button type="button" className="btn primary" onClick={() => run(() => booking.offer(r.id, date, times2, why))}>환자에게 제안 보내기 ({times2.join(' · ')})</button>
            {times2.length === 1 && <button type="button" className="btn ghost" onClick={() => { if (window.confirm('전화 등으로 환자 동의를 받으셨나요? 바로 확정합니다.')) run(() => booking.update(r.id, { date, time: times2[0], status: 'confirmed' })) }}>카톡·전화로 동의받음 · 바로 확정</button>}
          </>
        )}
      </div>
      <input type="date" aria-label="새 날짜" min={todayISO()} value={date} onChange={(e) => { setDate(e.target.value); setTimes2([]) }} />
      <div className="adm-why" role="group" aria-label="안내 사유">
        <button type="button" aria-pressed={why === 'taken'} onClick={() => setWhy('taken')}>먼저 예약한 분 있음</button>
        <button type="button" aria-pressed={why === 'full'} onClick={() => setWhy('full')}>예약 꽉 참</button>
      </div>
      {date === r.date && (() => {
        // 신청 시간 15분 전·후 (진료시간 안에서)
        const near = quarterSlots(date).filter((t) => Math.abs(toMin(t) - toMin(r.time)) === 15)
        return near.length > 0 && <button type="button" className="btn ghost" onClick={() => setTimes2(near)}>15분 전·후 고르기 ({near.join(' · ')})</button>
      })()}
      <p><small>시간을 1~2개 누르세요. 아래 숫자는 이미 잡힌 인원입니다.</small></p>
      <div className="adm-quarters">
        {quarterSlots(date).map((t) => {
          const n = live(date).filter((x) => x.time === t && x.id !== r.id).length
          return <button key={t} type="button" className={inHour(date, t) >= clinic.busyPerHour ? 'busy' : ''} aria-pressed={times2.includes(t)} onClick={() => toggleTime(t)}>{t}<small>{n ? `${n}명` : '빔'}</small></button>
        })}
      </div>
    </div>
  )

  // 카톡·문자로 직접 안내하는 버튼
  const manual = (r: Reservation) => (
    <>
      {/* PC: 한 번에 복사하고 채팅 목록 열기 */}
      <a className="btn kakao adm-onego" href={clinic.kakaoManager} target="_blank" rel="noopener noreferrer" onClick={() => copy(r)}>{r.status === 'pending' ? '시간 변경 안내: 복사하고 채팅 열기' : '복사하고 채팅 열기'}</a>
      <button type="button" className="btn kakao adm-copy" onClick={() => copy(r)}><span className="adm-copy-pc">{r.status === 'pending' ? '시간 변경 안내 복사' : '문구만 복사'}</span><span className="adm-copy-phone">{r.status === 'pending' ? '시간 변경 안내 카톡 복사' : '카톡 문구 복사'}</span></button>
      {r.phone && <a className="btn ghost adm-sms" href={`sms:${r.phone}?body=${encodeURIComponent(notice(r))}`}>{r.status === 'pending' ? '시간 변경 안내 문자' : '문자 보내기'}</a>}
    </>
  )

  const card = (r: Reservation) => (
    <article key={r.id} className={`adm-card ${r.status}`}>
      {r.status === 'cancelled' && (
        <label className="cxl-pick"><input type="checkbox" checked={cxlPicked.includes(r.id)} onChange={(e) => setCxlPicked(e.target.checked ? [...cxlPicked, r.id] : cxlPicked.filter((x) => x !== r.id))} /> 선택</label>
      )}
      <p className="adm-when">
        {prettyDate(r.date)} <b>{prettyTime(r.time)}</b>
        {r.status !== 'cancelled' && inHour(r.date, r.time) >= clinic.busyPerHour && <span className="adm-busy">몰림 {Number(r.time.slice(0, 2))}시대 {inHour(r.date, r.time)}명</span>}
      </p>
      {r.replaces && r.status === 'pending' && (() => {
        const old = (all ?? []).find((x) => x.id === r.replaces)
        return <p><b>시간 변경 신청</b>{old && <> (기존 {prettyDate(old.date)} {prettyTime(old.time)} · 확정하면 기존 예약은 취소)</>}</p>
      })()}
      <p><b>{r.name}</b>{r.service && <> · {r.service}</>} <small>{r.status === 'pending' ? '확인 전' : r.status === 'confirmed' ? '확정' : '취소'}</small></p>
      {r.phone && <p><a href={`tel:${r.phone}`}>{prettyPhone(r.phone)}</a></p>}
      {r.offer && (
        <p className="adm-offer">
          {r.offer.alim === 'sent' && <span className="adm-alim-line adm-alim-ok">✓ 알림톡 발송됨 · {new Date(r.offer.at).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' })}</span>}
          {r.offer.alim === 'failed' && <span className="adm-alim-line adm-alim-bad">✗ 알림톡 실패 · 전화로 안내해 주세요</span>}
          {r.offer.alim === 'nophone' && <span className="adm-alim-line">번호가 없어 알림톡 안 감</span>}
          {r.offer.alim === 'notemplate' && <span className="adm-alim-line">알림톡 안 감 (카카오 심사 전)</span>}
          {!r.offer.alim && <span className="adm-alim-line">알림톡 발송 기록 없음</span>}
          <b>답변 대기</b> {offerText(r.offer.date, r.offer.times)} 제안함{' '}
          <button type="button" className="linkbtn" onClick={() => run(() => booking.offer(r.id, r.offer!.date, []))}>제안 취소</button>
          {' '}<a href={`/r/${r.id}`} target="_blank" rel="noopener noreferrer">환자 화면 보기</a>
        </p>
      )}
      <div className="adm-btns">
        {r.status === 'pending' && <button type="button" className="btn primary" onClick={() => run(() => booking.update(r.id, { status: 'confirmed' }))}>확정</button>}
        {canMark(r) && (
          <>
            <button type="button" className={`btn ${r.visit === 'came' ? 'primary' : 'ghost'}`} aria-pressed={r.visit === 'came'} onClick={() => run(() => booking.update(r.id, { visit: r.visit === 'came' ? '' : 'came' }))}>{r.visit === 'came' ? '✓ 오셨음' : '오셨음'}</button>
            {isPast(r) && <button type="button" className={`btn ${r.visit === 'absent' ? 'primary' : 'ghost'}`} aria-pressed={r.visit === 'absent'} onClick={() => run(() => booking.update(r.id, { visit: r.visit === 'absent' ? '' : 'absent' }))}>{r.visit === 'absent' ? '✗ 안 오심' : '안 오심'}</button>}
          </>
        )}
        {r.status !== 'cancelled' && (r.offer?.alim === 'sent'
          ? <button type="button" className="btn ghost" disabled title="알림톡을 보냈습니다. 환자 답을 기다리거나 '제안 취소' 후 다시 하세요.">시간 변경 (답변 대기 중)</button>
          : <button type="button" className="btn ghost" onClick={() => { setEdit(edit === r.id ? '' : r.id); startPanel(r, r.date, []) }}>시간 변경</button>)}
        {r.status === 'cancelled' && <button type="button" className="btn ghost" onClick={() => { if (window.confirm(`${r.name}님 취소 기록을 완전히 지울까요?\n지우면 되살릴 수 없어요.`)) run(() => booking.removeCancelled(r.id)) }}>✕ 기록 지우기</button>}
        {r.status !== 'cancelled' && <button type="button" className="btn ghost" onClick={() => { if (window.confirm(`${r.name}님 예약을 취소할까요?`)) run(() => booking.update(r.id, { status: 'cancelled' })) }}>취소</button>}
        {/* 확정·취소는 알림톡이 자동으로 가므로 직접 안내 버튼은 접어 둡니다 */}
        {r.status === 'cancelled' ? null : r.status === 'pending' ? manual(r) : (
          <details className="adm-manual">
            <summary>직접 안내</summary>
            <div className="adm-btns">{manual(r)}</div>
          </details>
        )}
      </div>
      {copied?.id === r.id + r.status && (
        <div className="adm-copied" role="status">
          {copied.ok
            ? (
              <>
                <p><b>"{KIND[r.status]}" 문구를 복사했습니다.</b> <b>한의원 채널 관리자</b>의 {r.name}님 대화방에 붙여넣어(PC는 Ctrl+V) 보내세요.</p>
                <a className="btn primary adm-chat-pc" href={clinic.kakaoManager} target="_blank" rel="noopener noreferrer">채널 관리자 채팅 열기</a>
                <p className="adm-chat-phone">휴대폰은 <b>카카오비즈니스</b> 앱 → 채팅에서 여세요.</p>
              </>
            )
            : <><p>자동 복사가 안 됐습니다. 아래 글을 직접 복사해 주세요.</p><textarea readOnly rows={8} value={notice(r)} onFocus={(e) => e.target.select()} /></>}
        </div>
      )}
      {edit === r.id && r.offer?.alim !== 'sent' && panel(r)}
    </article>
  )

  const add = (e: FormEvent) => {
    e.preventDefault()
    if (!quarterSlots(form.date).includes(form.time)) { window.alert('시간 버튼을 눌러 시간을 골라 주세요.'); return }
    run(async () => {
      await booking.add({ ...form, phone: normPhone(form.phone) })
      setForm({ ...form, name: '', phone: '' })
      setAdding(false)
    })
  }
  const addAt = (d: string, t: string) => {
    setForm({ ...form, date: d, time: t })
    setAdding(true)
  }

  // ── 달력 ──
  const first = fromISO(`${month}-01`)
  const length = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()
  const cells: (string | null)[] = [
    ...Array<null>(first.getDay()).fill(null),
    ...Array.from({ length }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)
  ]
  const move = (n: number) => { setPop(''); setMonth(toISO(new Date(first.getFullYear(), first.getMonth() + n, 1)).slice(0, 7)) }
  const choose = (d: string) => {
    setDay(d)
    setPicked('')
    setEdit('')
    // 예약이 있는 날은 그 자리에서 펼치고(한 번 더 누르면 닫힘), 없는 날은 아래 시간표로 갑니다
    if (live(d).length > 0) { setPop(pop === d ? '' : d); return }
    setPop('')
    requestAnimationFrame(() => dayRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }))
  }
  const dayLive = live(day)
  const times = [...new Set([...(offReason(day) === undefined ? daySlots(day) : []), ...dayLive.map((r) => r.time)])].sort()
  const chosen = dayLive.find((r) => r.id === picked)

  const addForm = adding && (
        <form className="adm-card" onSubmit={add} ref={formRef}>
          <p className="adm-form-title">전화 예약 또는 방문 예약한 분 직접 넣기</p>
          <input required placeholder="이름" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <input inputMode="tel" placeholder="전화번호 (선택)" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          <p className="adm-time-label">날짜 (누르면 큰 달력이 나옵니다)</p>
          <DatePick value={form.date} onChange={(d) => { setForm({ ...form, date: d }); setDay(d) }} />
          <p className="adm-time-label">시간 (누르면 바뀝니다)</p>
          <div className="adm-quarters" role="group" aria-label="시간">
            {quarterSlots(form.date).length === 0 && <small>이 날은 진료하지 않는 날입니다.</small>}
            {quarterSlots(form.date).map((t) => {
              const n = live(form.date).filter((x) => x.time === t).length
              return <button key={t} type="button" className={inHour(form.date, t) >= clinic.busyPerHour ? 'busy' : ''} aria-pressed={form.time === t} onClick={() => setForm({ ...form, time: t })}>{t}<small>{n ? `${n}명` : '빔'}</small></button>
            })}
          </div>
          <fieldset className="adm-services">
            <legend>진료 항목 (선택, 여러 개 가능)</legend>
            {clinic.services.map((s) => {
              const on = form.service.split(', ').includes(s.title)
              const toggle = () => setForm({ ...form, service: clinic.services.filter((x) => (x.id === s.id ? !on : form.service.split(', ').includes(x.title))).map((x) => x.title).join(', ') })
              return <label key={s.id}><input type="checkbox" checked={on} onChange={toggle} />{s.title}</label>
            })}
          </fieldset>
          <button type="submit" className="btn primary">추가</button>
          <button type="button" className="btn ghost" onClick={() => setAdding(false)}>닫기</button>
        </form>
      )
  // 신청이 있는 달로 옮겨 가서 그 예약을 펼칩니다
  const jump = (r: Reservation) => {
    setView('cal')
    setMonth(r.date.slice(0, 7))
    setDay(r.date)
    setPicked(r.id)
    setEdit('')
    setTimeout(() => document.querySelector('.slot-card')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 50)
  }
  const waitingTitle = <h2 className="adm-h">확인할 신청 {waiting.length}건</h2>
  const noWaiting = <p className="muted">새 신청이 없습니다.</p>
  const waitingList = (
    <>
      {waitingTitle}
      {waiting.length === 0 ? noWaiting : waiting.map((r) => (
        <div key={r.id}>
          {card(r)}
          <button type="button" className="linkbtn adm-jump" onClick={() => jump(r)}>달력에서 보기</button>
        </div>
      ))}
    </>
  )
  // PC 오른쪽 칸 맨 위: 한 줄씩 짧게
  const waitingRows = (
    <div className={`side-wait${waiting.length ? ' has' : ''}`}>
      {waitingTitle}
      {waiting.length === 0 ? noWaiting : (
        <ul>
          {waiting.map((r) => (
            <li key={r.id}>
              <button type="button" className="wait-go" onClick={() => jump(r)} {...drag(r)}><span>{prettyDate(r.date)} {prettyTime(r.time)}</span><b>{r.name}</b>{(r.offer || r.replaces || r.service) && <small>{r.offer ? '답변 대기' : r.replaces ? '시간 변경 신청' : r.service}</small>}</button>
              <button type="button" className="btn primary" aria-label={`${r.name}님 예약 확정`} onClick={() => run(() => booking.update(r.id, { status: 'confirmed' }))}>확정</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
  const toggle = (
    <div className="adm-view" role="group" aria-label="보기 방식">
      <button type="button" aria-pressed={view === 'cal'} onClick={() => setView('cal')}>달력</button>
      <button type="button" aria-pressed={view === 'list'} onClick={() => setView('list')}>목록</button>
    </div>
  )
  const lines = wide ? nameLines(height, Math.ceil(cells.length / 7)) : 4
  const calendar = (
    <div className="cal-main">
    <div className="cal-head">
      <button type="button" aria-label="이전 달" onClick={() => move(-1)}>‹</button>
      <h2>{first.getFullYear()}년 {first.getMonth() + 1}월</h2>
      <button type="button" aria-label="다음 달" onClick={() => move(1)}>›</button>
      <button type="button" className="cal-today" onClick={() => { setMonth(todayISO().slice(0, 7)); choose(todayISO()) }}>오늘</button>
    </div>
    <div className="cal">
      {DAY_NAMES.map((n) => <span key={n} className="cal-dow">{n}</span>)}
      {cells.map((d, i) => {
        if (!d) return <span key={`e${i}`} />
        const rows = live(d)
        const ok = rows.filter((r) => r.status === 'confirmed').length
        const wait = rows.length - ok
        const off = offReason(d)
          // 다 못 들어가면 마지막 줄은 "외 ○명"
          const shown = rows.length <= lines ? rows.length : lines - 1
        return (
          <button key={d} data-d={d} type="button" className={`cal-day${d === day ? ' sel' : ''}${d === todayISO() ? ' today' : ''}${off !== undefined ? ' off' : ''}`}
            aria-pressed={d === day} aria-label={`${prettyDate(d)}, 확정 ${ok}명, 확인 전 ${wait}명${off !== undefined ? ', 휴진' : ''}`} onClick={() => choose(d)} {...dropOn(d)}>
            <b>{Number(d.slice(8))}</b>
            {ok > 0 && <em className="ok">{ok}<i>명</i></em>}
            {wait > 0 && <em className="wait">{wait}<i>대기</i></em>}
            {off !== undefined && rows.length === 0 && <small>휴</small>}
            <span className="cal-names" aria-hidden="true">{rows.slice(0, shown).map((r) => <span key={r.id} className={stateCls(r)} {...drag(r)}>{canMark(r) ? <u className="vmark" role="button" title={isPast(r) ? '눌러서 표시: 오심 → 안 오심 → 지우기' : '눌러서 표시: 오심 → 지우기'} onClick={(e) => { e.stopPropagation(); run(() => booking.update(r.id, { visit: r.visit === 'came' ? (isPast(r) ? 'absent' : '') : r.visit === 'absent' ? '' : 'came' })) }}>{r.visit === 'came' ? '✓' : r.visit === 'absent' ? '✗' : '○'}</u> : visitMark(r)} {r.time} {r.name}</span>)}{rows.length > shown && <span>{shown > 0 ? `외 ${rows.length - shown}명` : `${rows.length}명`}</span>}</span>
          </button>
        )
      })}
    </div>
    <p className="cal-help">날짜를 누르면 그날 예약이 펼쳐집니다. <span className="key ok">확정</span> <span className="key wait">확인 전</span></p>
    {pop && live(pop).length > 0 && (
      <div className="cal-pop" ref={popRef} role="dialog" aria-label={`${prettyDate(pop)} 예약`}>
        <div className="cal-pop-head">
          <b>{prettyDate(pop)} · {live(pop).length}명</b>
          <button type="button" aria-label="닫기" onClick={() => setPop('')}>✕</button>
        </div>
        <ul>
          {live(pop).map((r) => (
            <li key={r.id} className={stateCls(r)}>
              {/* 이름을 누르면 시간표에서 그 예약을 펼칩니다 (전화·시간 변경·취소) */}
              <button type="button" className="cal-pop-name" onClick={() => { setPop(''); jump(r) }}><span>{r.time}</span><b>{r.name}</b>{r.service && <small>{r.service}</small>}</button>
              {canMark(r) ? (
                <span className="cal-pop-marks">
                  <button type="button" aria-label={`${r.name}님 오셨음`} aria-pressed={r.visit === 'came'} onClick={() => run(() => booking.update(r.id, { visit: r.visit === 'came' ? '' : 'came' }))}>✓</button>
                  {isPast(r) && <button type="button" aria-label={`${r.name}님 안 오심`} aria-pressed={r.visit === 'absent'} onClick={() => run(() => booking.update(r.id, { visit: r.visit === 'absent' ? '' : 'absent' }))}>✗</button>}
                </span>
              ) : <em>{r.status === 'pending' ? '확인 전' : '확정'}</em>}
            </li>
          ))}
        </ul>
        {dead(pop).length > 0 && <p className="cxl-list">취소: {dead(pop).map((r) => <s key={r.id}>{r.time} {r.name}</s>)}</p>}
      </div>
    )}

    </div>
  )
  const detail = (
    <section className="cal-detail" ref={dayRef} aria-live="polite">
      <h2 className="adm-h">{prettyDate(day)}{day === todayISO() ? ' · 오늘' : ''} — {dayLive.length}명</h2>
      {offReason(day) !== undefined && <p className="muted">쉬는 날입니다{offReason(day) && offReason(day) !== '휴진' ? ` (${offReason(day)})` : ''}.</p>}
      <ul className="slots">
        {times.map((t) => {
          const rows = dayLive.filter((r) => r.time === t)
          return (
            <li key={t} data-time={t} className={rows.length > 0 && inHour(day, t) >= clinic.busyPerHour ? 'busy' : ''}>
              <span className="slot-time">{t}</span>
              <span className="slot-names">
                {rows.map((r) => <button key={r.id} type="button" className={`chip ${stateCls(r)}`} aria-pressed={picked === r.id} onClick={() => { setPicked(picked === r.id ? '' : r.id); setEdit('') }} {...drag(r)}>{visitMark(r)}{r.name}{r.service && <small>{r.service}</small>}</button>)}
              </span>
              {day >= todayISO() && <button type="button" className="slot-add" aria-label={`${t}에 예약 추가`} onClick={() => addAt(day, t)}>＋</button>}
              {dragging && day >= todayISO() && offReason(day) === undefined && (
                // 끄는 동안: 이 줄 위에 정각·15분 놓는 칸
                <div className="slot-drops">
                  {(daySlots(day).includes(t) ? [t, fromMin(toMin(t) + 15)].filter((q) => q === t || !times.includes(q)) : [t]).map((q) => <span key={q} {...dropOn(day, q)}>{q}에 놓기</span>)}
                </div>
              )}
              {chosen && chosen.time === t && <div className="slot-card">{card(chosen)}</div>}
            </li>
          )
        })}
      </ul>
    </section>
  )
  const side = wide && view === 'cal'
  const target = (all ?? []).find((x) => x.id === moving)

  return (
    <div className={wide ? 'res res-wide' : 'res'}>
      <div className="adm-top">
        {wide && toggle}
        <button type="button" className="btn ghost" onClick={load}>새로고침</button>
        <button type="button" className="btn ghost" onClick={() => { if (!adding) setForm({ ...form, date: day }); setAdding(!adding) }}>{adding ? '닫기' : '＋ 직접 추가'}</button>
      </div>
      {err && <Msg kind="error">{err}</Msg>}
      {target && (
        <div className="adm-modal" role="dialog" aria-modal="true" aria-label="예약 시간 옮기기">
          <div className="adm-card">
            <p><b>{target.name}님 시간 옮기기</b><br />지금: {prettyDate(target.date)} {prettyTime(target.time)}</p>
            {panel(target)}
            <button type="button" className="btn ghost" onClick={() => setMoving('')}>닫기 (바꾸지 않음)</button>
          </div>
        </div>
      )}
      {alim && <Msg kind={ALIM[alim.result].kind}><b>{alim.name}님</b> · {ALIM[alim.result].text}</Msg>}
      {!side && addForm}
      {!all ? <p className="muted">불러오는 중…</p> : side ? (
        <div className="cal-wrap">
          {calendar}
          <div className="cal-side">
            {waitingRows}
            <div className="side-scroll" onDragOver={edgeScroll}>
              {addForm}
              {detail}
            </div>
          </div>
        </div>
      ) : (
        <>
          {waitingList}
          {!wide && toggle}
          {view === 'cal' ? (
            <>
              {calendar}
              {detail}
            </>
          ) : (
            <>
              <h2 className="adm-h">확정된 예약</h2>
              {confirmed.length === 0 && <p className="muted">확정된 예약이 없습니다.</p>}
              {[...new Set(confirmed.map((r) => r.date))].map((d) => (
                <section key={d}>
                  <h3 className="adm-day">{d === todayISO() ? '오늘 · ' : ''}{prettyDate(d)} ({confirmed.filter((r) => r.date === d).length}명)</h3>
                  {confirmed.filter((r) => r.date === d).map(card)}
                </section>
              ))}
              {cancelled.length > 0 && (
                <details>
                  <summary className="adm-h">취소 {cancelled.length}건</summary>
                  <div className="adm-btns cxl-bulk">
                    <button type="button" className="btn ghost" onClick={() => setCxlPicked(cancelled.every((r) => cxlPicked.includes(r.id)) ? [] : cancelled.map((r) => r.id))}>{cancelled.every((r) => cxlPicked.includes(r.id)) ? '선택 해제' : '전체 선택'}</button>
                    {cxlPicked.filter((id) => cancelled.some((r) => r.id === id)).length > 0 && (
                      <button type="button" className="btn primary" onClick={() => {
                        const ids = cxlPicked.filter((id) => cancelled.some((r) => r.id === id))
                        if (window.confirm(`${ids.length}건의 취소 기록을 완전히 지울까요?\n지우면 되살릴 수 없어요.`)) run(async () => { await Promise.all(ids.map((id) => booking.removeCancelled(id))); setCxlPicked([]) })
                      }}>선택한 {cxlPicked.filter((id) => cancelled.some((r) => r.id === id)).length}건 지우기</button>
                    )}
                  </div>
                  {cancelled.map(card)}
                  <div className="adm-btns cxl-bulk cxl-bulk-end">
                    <button type="button" className="btn ghost" onClick={() => setCxlPicked(cancelled.every((r) => cxlPicked.includes(r.id)) ? [] : cancelled.map((r) => r.id))}>{cancelled.every((r) => cxlPicked.includes(r.id)) ? '선택 해제' : '전체 선택'}</button>
                    {cxlPicked.filter((id) => cancelled.some((r) => r.id === id)).length > 0 && (
                      <button type="button" className="btn primary" onClick={() => {
                        const ids = cxlPicked.filter((id) => cancelled.some((r) => r.id === id))
                        if (window.confirm(`${ids.length}건의 취소 기록을 완전히 지울까요?\n지우면 되살릴 수 없어요.`)) run(async () => { await Promise.all(ids.map((id) => booking.removeCancelled(id))); setCxlPicked([]) })
                      }}>선택한 {cxlPicked.filter((id) => cancelled.some((r) => r.id === id)).length}건 지우기</button>
                    )}
                  </div>
                </details>
              )}
            </>
          )}
        </>
      )}
    </div>
  )
}
