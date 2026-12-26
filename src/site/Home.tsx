import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { Link } from 'react-router-dom'
import { HolidayNote, Photo } from '../components/ui'
import { clinic } from '../config/clinic'
import { faq } from '../config/faq'
import { api } from '../data/api'
import blogPosts from '../data/blog.json'
import type { Column, Notice } from '../data/types'
import { DAY_NAMES, prettyTime } from '../lib/date'
import { todayState, type TodayState } from '../lib/schedule'
import { useHeroScene, useJourney, usePointerFx, useScrollFx } from './fx'
import { Icon } from './Icon'
import { tel } from './SiteLayout'

const HERO = '/images/hero.jpg'
const ORDER = [1, 2, 3, 4, 5, 6, 0]
const FLOW = [
  { name: '상담', text: '불편한 곳과 생활 습관을 충분히 듣습니다.', image: '/images/hero.jpg' },
  { name: '진단', text: '증상과 체질을 살펴 필요한 치료를 정합니다.', image: '/images/herb.jpg' },
  { name: '치료', text: '치료 내용과 주의할 점을 설명드리고 진행합니다.', image: '/images/acu.jpg' },
  { name: '관리', text: '치료 뒤 생활 관리와 다음 진료를 안내합니다.', image: '/images/diet.jpg' }
]
const WORDS = `“${clinic.doctor.philosophy}”`.split(' ')
const nth = (i: number) => ({ '--i': i }) as CSSProperties

// 몸 그림: 불편한 곳을 누르면 관련 진료를 보여 줍니다. 문구는 진료 안내(clinic.services)에 있는 내용만 씁니다. x·y 는 그림 위 위치(%)
const SPOTS: { name: string; text: string; care: string[]; x?: number; y?: number }[] = [
  { name: '머리', text: '두통이나 어지럼이 있을 때', care: ['acu'], x: 50, y: 9 },
  { name: '목·어깨', text: '어깨가 아프거나 근육이 뭉칠 때', care: ['acu', 'yakchim'], x: 66, y: 23 },
  { name: '속', text: '소화가 불편할 때', care: ['herb'], x: 50, y: 37 },
  { name: '허리', text: '허리가 아플 때', care: ['acu', 'yakchim'], x: 50, y: 49 },
  { name: '무릎', text: '무릎이 아플 때', care: ['acu', 'yakchim'], x: 60, y: 74 },
  { name: '피로·수면', text: '피로하거나 잠이 불편할 때', care: ['herb'] },
  { name: '체중', text: '체질에 맞춰 천천히 관리하고 싶을 때', care: ['diet'] }
]
// 약초 줄기의 잎: [가로%, 세로%, 기울기]
const LEAVES = [[50, 6, -35], [50, 18, 215], [50, 30, -20], [80, 39, 25], [50, 52, 200], [20, 63, 165], [50, 76, -30], [80, 87, 35], [50, 97, 205]]

export default function SiteHome() {
  const [state, setState] = useState<TodayState | null>(null)
  const [today, setToday] = useState<number | null>(null)
  const closedRef = useRef<Record<string, string>>({})
  const [notice, setNotice] = useState<Notice | null>(null)
  const [columns, setColumns] = useState<Column[]>([])
  const [spot, setSpot] = useState(1)
  const root = useRef<HTMLElement>(null)
  const hero = useRef<HTMLElement>(null)
  const steam = useRef<HTMLCanvasElement>(null)
  const journey = useRef<HTMLElement>(null)

  useHeroScene(hero, steam)
  const goStep = useJourney(journey)
  usePointerFx(root)
  useScrollFx(root, [columns.length])

  useEffect(() => {
    const t = setInterval(() => setState((s) => (s ? todayState(new Date(), closedRef.current) : s)), 60000)
    return () => clearInterval(t)
  }, [])
  useEffect(() => {
    setToday(new Date().getDay())
    api.getClosedDays().then((c) => {
      closedRef.current = c
      setState(todayState(new Date(), c))
    })
    api.getNotices().then((n) => setNotice(n[0] ?? null))
    api.getColumns().then((c) => setColumns(c.slice(0, 3)))
  }, [])

  const q = encodeURIComponent(clinic.mapQuery)
  const lunch = clinic.hours[1]

  return (
    <main ref={root} className="cx">
      <section ref={hero} className="cx-hero">
        <div className="cx-scene" aria-hidden="true">
          <img className="cx-photo" src={HERO} alt="" />
        </div>
        <div className="cx-shade" aria-hidden="true" />
        <div className="cx-sun" aria-hidden="true">
          <i /><i /><i />
          {Array.from({ length: 22 }, (_, i) => <b key={i} style={{ left: `${30 + ((i * 37) % 66)}%`, top: `${8 + ((i * 53) % 70)}%`, animationDelay: `${-(i * 0.7)}s`, animationDuration: `${8 + (i % 5) * 2}s` }} />)}
        </div>
        <canvas ref={steam} className="cx-steam" aria-hidden="true" />
        <div className="cx-glow" aria-hidden="true" />

        <div className="site-wrap cx-hero-in">
          <div className="cx-hero-text">
            {state && <p className={`cx-today ${state.kind}`} aria-live="polite"><span className="dot" aria-hidden="true" />{state.text}</p>}
            <h1 className="cx-name" aria-label={clinic.name}>
              {[...clinic.name].map((ch, i) => <span key={i} aria-hidden="true" style={nth(i)}>{ch}</span>)}
            </h1>
            <p className="cx-line">충분히 듣고,<br />필요한 치료만 합니다.</p>
            <p className="cx-sub">수원시 영통구 망포동에서 침, 약침, 한약, 체중 관리를 진료합니다.</p>
            <div className="cx-btns">
              <Link className="cx-btn gold cx-magnet" to="/reserve"><Icon name="calendar" />진료 예약</Link>
              <a className="cx-btn glass cx-magnet" href={tel}><Icon name="phone" />전화 {clinic.phone}</a>
            </div>
          </div>
          {/* PC에서만: 휴대폰으로 찍어 예약 */}
          <figure className="cx-qr">
            <img src="/images/reserve-qr.svg" alt="진료 예약 화면으로 가는 QR 코드" width="148" height="148" />
            <figcaption><b>휴대폰으로 예약</b><span>카메라로 비추고<br />화면에 뜨는 주소를<br /><em>👆 꼭 눌러 주세요</em></span></figcaption>
          </figure>
        </div>

        <div className="site-wrap cx-facts-wrap">
          <dl className="cx-facts">
            <div><dt>야간진료</dt><dd>월·수·금 저녁 8시까지</dd></div>
            <div><dt>점심시간</dt><dd>{lunch?.lunchStart}~{lunch?.lunchEnd}<small>토요일은 점심시간 없이 진료</small></dd></div>
            <div><dt>전화</dt><dd><a href={tel}>{clinic.phone}</a></dd></div>
            <div><dt>위치</dt><dd>{clinic.address}</dd></div>
          </dl>
        </div>
      </section>

      {notice && <div className="site-wrap"><p className="notice cx-notice"><b>공지</b> {notice.text}</p></div>}

      <section className="cx-sec cx-dark cx-body">
        <div className="site-wrap">
          <div className="cx-head" data-reveal>
            <h2>어디가 불편하세요?</h2>
            <p>그림의 점이나 아래 단추를 눌러 보세요.</p>
          </div>
          <div className="cx-body-in" data-reveal>
            <div className="cx-figure">
              <svg viewBox="0 0 200 420" aria-hidden="true">
                <circle cx="100" cy="40" r="30" />
                <path d="M88 68h24v12q38 2 48 22l22 108q2 12-8 14t-14-9l-24-92-3 60 8 62-8 162q-1 11-11 11t-11-11l-9-132h-4l-9 132q-1 11-11 11t-11-11l-8-162 8-62-3-60-24 92q-4 11-14 9t-8-14l22-108q10-20 48-22z" />
              </svg>
              {SPOTS.map((s, i) => s.x !== undefined && (
                <button key={s.name} type="button" className="cx-spot" style={{ left: `${s.x}%`, top: `${s.y}%` }} aria-label={s.name} aria-pressed={spot === i} onClick={(e) => {
                  setSpot(i)
                  // 휴대폰에서는 설명이 그림 아래에 있어, 누르면 설명이 보이도록 살짝 내려 줍니다
                  const card = e.currentTarget.closest('.cx-body-in')?.querySelector('.cx-answer')
                  requestAnimationFrame(() => card?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
                }} />
              ))}
            </div>
            <div className="cx-answer">
              <div className="cx-chips" role="group" aria-label="불편한 곳 고르기">
                {SPOTS.map((s, i) => <button key={s.name} type="button" aria-pressed={spot === i} onClick={() => setSpot(i)}>{s.name}</button>)}
              </div>
              <div className="cx-answer-card" key={spot} aria-live="polite">
                <h3>{SPOTS[spot].name}</h3>
                <p>{SPOTS[spot].text}</p>
                <ul>
                  {clinic.services.filter((s) => SPOTS[spot].care.includes(s.id)).map((s) => (
                    <li key={s.id}><Link to={`/treatment/${s.id}`}>{s.title} 안내 <Icon name="arrow" /></Link></li>
                  ))}
                </ul>
                <Link className="cx-btn gold" to="/reserve"><Icon name="calendar" />진료 예약</Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="cx-sec cx-care">
        <div className="site-wrap">
          <div className="cx-vine" data-scrub aria-hidden="true">
            <svg viewBox="0 0 100 1000" preserveAspectRatio="none"><path d="M50 0C90 90 10 170 50 250S90 420 50 500S10 670 50 750S90 920 50 1000" /></svg>
            {LEAVES.map(([x, y, r]) => <i key={y} style={{ left: `${x}%`, top: `${y}%`, rotate: `${r}deg`, '--t': y / 100 } as CSSProperties} />)}
          </div>
          <div className="cx-head" data-reveal>
            <h2>진료 안내</h2>
            <p>어디가 불편하신지 먼저 듣고, 필요한 치료를 함께 정합니다.</p>
          </div>
          <ul className="cx-cards">
            {clinic.services.map((s, i) => (
              <li key={s.id} data-reveal style={nth(i % 2)}>
                <Link className={`cx-card cx-tilt ${s.id}`} to={`/treatment/${s.id}`}>
                  <span className="cx-card-img"><span data-parallax="-34"><Photo src={s.image} label={s.title} /></span></span>
                  <span className="cx-card-body">
                    <b>{s.title}</b>
                    <span>{s.summary}</span>
                    <em>자세히 보기 <Icon name="arrow" /></em>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* 진료 과정: 화면이 멈춘 채 스크롤에 따라 사진과 글이 바뀝니다. 움직임을 줄인 기기나 자리가 모자란 화면에서는 보통 목록으로 보입니다 */}
      <section ref={journey} className="cx-sec cx-dark cx-journey">
        <div className="cx-stage">
          <div className="site-wrap cx-stage-in">
            <div className="cx-head" data-reveal>
              <h2>진료는 이렇게 진행됩니다</h2>
              <p>한 분 한 분의 이야기를 충분히 듣고 진료합니다.</p>
            </div>
            <div className="cx-flow" data-scrub>
              <span className="cx-flow-line" aria-hidden="true"><i /></span>
              <ol>
                {FLOW.map((f, i) => (
                  <li key={f.name} data-step>
                    <span className="cx-no" aria-hidden="true">{i + 1}</span>
                    <b>{f.name}</b>
                    <p>{f.text}</p>
                  </li>
                ))}
              </ol>
            </div>
            <div className="cx-moon" aria-hidden="true">
              {FLOW.map((f) => <img key={f.name} src={f.image} alt="" loading="lazy" />)}
            </div>
            <div className="cx-rail" role="group" aria-label="진료 과정 단계">
              {FLOW.map((f, i) => <button key={f.name} type="button" onClick={() => goStep(i)}>{f.name}</button>)}
            </div>
          </div>
        </div>
      </section>

      <section className="cx-sec cx-doctor">
        <div className="site-wrap cx-doctor-in" data-reveal>
          <img src={clinic.doctor.standPhoto} alt={`${clinic.doctor.name} ${clinic.doctor.title}`} width={800} height={972} loading="lazy" />
          <div>
            <p className="cx-doctor-quote cx-words" data-scrub style={{ '--n': WORDS.length } as CSSProperties}>
              {WORDS.map((w, i) => <span key={i} style={nth(i)}>{w}{i < WORDS.length - 1 && ' '}</span>)}
            </p>
            <p className="cx-doctor-name"><b>{clinic.doctor.name}</b> {clinic.doctor.title}</p>
            <Link className="more-link" to="/about/doctor">의료진 소개 보기</Link>
          </div>
        </div>
      </section>

      <section className="cx-sec cx-time">
        <div className="site-wrap">
          <div className="cx-head" data-reveal>
            <h2>진료시간</h2>
            <p><HolidayNote note={clinic.holidayNote} bold={clinic.holidayBold} /></p>
          </div>
          <ul className="cx-week">
            {ORDER.map((d, i) => {
              const h = clinic.hours[d]
              return (
                <li key={d} data-reveal style={nth(i)}>
                  <div className={`cx-day cx-tilt${d === today ? ' now' : ''}${h ? '' : ' off'}${h?.night ? ' night' : ''}`}>
                    <b>{DAY_NAMES[d]}요일</b>
                    {h ? (
                      <>
                        <strong>{prettyTime(h.close)}<small>까지</small></strong>
                        <span>{h.open} 시작</span>
                      </>
                    ) : <strong>휴진</strong>}
                    {h?.night && <em>야간진료</em>}
                    {d === today && <i>오늘</i>}
                  </div>
                </li>
              )
            })}
          </ul>
        </div>
      </section>

      <section className="cx-sec cx-read">
        <div className="site-wrap">
          {/* 칼럼이 하나도 없으면 이 칸은 보이지 않습니다 */}
          {columns.length > 0 && <>
            <div className="cx-head row" data-reveal>
              <h2>원장 칼럼</h2>
              <Link className="more-link" to="/column">전체 보기 <Icon name="arrow" /></Link>
            </div>
            <ul className="cx-posts">
              {columns.map((c, i) => (
                <li key={c.id} data-reveal style={nth(i)}>
                  <Link className="cx-post cx-tilt" to={`/column/${c.id}`}>
                    <h3>{c.title}</h3>
                    <time dateTime={c.date}>{c.date.replace(/-/g, '.')}</time>
                  </Link>
                </li>
              ))}
            </ul>
          </>}

          <div className="cx-head row" data-reveal>
            <h2>블로그 새 글</h2>
            <a className="more-link" href="https://blog.naver.com/caccactus" target="_blank" rel="noreferrer">블로그 가기 <Icon name="arrow" /></a>
          </div>
          <ul className="cx-posts">
            {blogPosts.map((p, i) => (
              <li key={p.url} data-reveal style={nth(i)}>
                <a className="cx-post cx-tilt" href={p.url} target="_blank" rel="noreferrer">
                  <h3>{p.title}</h3>
                  <time dateTime={p.date}>{p.date.replace(/-/g, '.')}</time>
                </a>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="cx-sec cx-faq">
        <div className="site-wrap">
          <div className="cx-head" data-reveal>
            <h2>자주 묻는 질문</h2>
          </div>
          <div className="cx-qa">
            {faq.map((f, i) => (
              <details key={f.q} data-reveal style={nth(i % 2)}>
                <summary><h3>{f.q}</h3></summary>
                <p>{f.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <section className="cx-sec cx-dark cx-visit">
        <img className="cx-visit-bg" src={HERO} alt="" loading="lazy" data-parallax="-90" />
        <div className="site-wrap">
          <div className="cx-panel" data-reveal>
            <h2>오시는 길</h2>
            <p className="cx-addr">{clinic.address}</p>
            {[...clinic.directions.subway, ...clinic.directions.parking].map((t) => <p key={t}>{t}</p>)}
            <div className="cx-btns">
              <a className="cx-btn gold cx-magnet" href={`https://map.naver.com/p/search/${q}`} target="_blank" rel="noopener noreferrer"><Icon name="pin" />네이버지도로 보기</a>
              <Link className="cx-btn glass cx-magnet" to="/about/location">교통 안내</Link>
              <a className="cx-btn glass cx-magnet" href={tel}><Icon name="phone" />{clinic.phone}</a>
            </div>
          </div>
        </div>
      </section>
    </main>
  )
}

export function HoursTable() {
  return (
    <table className="hours">
      <tbody>
        {ORDER.map((i) => {
          const h = clinic.hours[i]
          return (
            <tr key={i} className={i === new Date().getDay() ? 'now' : ''}>
              <th scope="row">{DAY_NAMES[i]}요일{h?.night && <em>야간진료</em>}</th>
              <td>{h ? <>{h.open} ~ {h.close}{h.lunchStart && <small>점심 {h.lunchStart}~{h.lunchEnd}</small>}</> : '휴진'}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
