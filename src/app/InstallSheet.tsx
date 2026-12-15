// QR 등으로 앱에 들어오면 아래에서 올라오는 큰 설치 안내창.
// 설치는 휴대폰 규칙상 사용자가 직접 눌러야 합니다. 닫아도 다음에 들어오면 다시 뜹니다(설치했다 지운 분도 다시 설치할 수 있게). 이미 앱으로 연 화면에서는 안 뜹니다.
import { useEffect, useRef, useState } from 'react'
import { useInstall } from './install'

function ShareIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 15V3 M8 7l4-4 4 4 M7 11H5v10h14V11h-2" />
    </svg>
  )
}

export default function InstallSheet() {
  const { state, install } = useInstall()
  const [open, setOpen] = useState(false)
  const [wait, setWait] = useState(true) // 안드로이드 설치 신호를 기다리는 동안(최대 8초)은 '준비 중'만 보여 줍니다
  const [grow, setGrow] = useState(false) // 삼성 인터넷: 안내를 작게 보여 주다 설치가 안 되면 원래 크기로 키웁니다
  const first = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const forced = new URLSearchParams(window.location.search).get('install') === '1'
    const phone = window.matchMedia('(pointer: coarse)').matches
    // 예약하러 온 사람(예약 QR 등)·오시는 길을 보러 온 사람에게는 설치창으로 가리지 않습니다
    const booking = ['/reserve', '/directions'].includes(window.location.pathname) // 카톡 메뉴로 온 사람에게도 설치창을 띄우지 않음
    if (!forced && (!phone || booking)) return
    // 바로 띄웁니다. 안드로이드의 설치 신호가 나중에 도착하면 창 안의 안내가 '설치하기' 버튼으로 바뀝니다
    setOpen(true)
  }, [])

  useEffect(() => {
    const t = setTimeout(() => setWait(false), 8000)
    const g = setTimeout(() => setGrow(true), 30000)
    return () => { clearTimeout(t); clearTimeout(g) }
  }, [])

  const close = () => {
    setOpen(false)
  }

  const shown = open && state !== null && state !== 'app'
  useEffect(() => {
    if (!shown) return
    first.current?.focus()
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && close()
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [shown])

  if (!shown) return null
  const kakao = /KAKAOTALK/i.test(navigator.userAgent)
  const samsung = /SamsungBrowser/i.test(navigator.userAgent)
  const android = /Android/i.test(navigator.userAgent)
  // 안드로이드의 네이버·인스타 같은 앱 안 화면: 크롬으로 바로 넘겨 줍니다(크롬이 없으면 이 화면 그대로)
  const waiting = state === 'manual' && android && wait // 크롬·삼성 인터넷 모두 설치가 저절로 끝나기도 하므로 먼저 기다립니다(최대 8초)
  const toChrome = 'intent://bubuhani.com/app?install=1#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=' + encodeURIComponent('https://bubuhani.com/app?install=1') + ';end'

  return (
    <div className="ap-sheet-back" onClick={(e) => e.target === e.currentTarget && close()}>
      <div className="ap-sheet" role="dialog" aria-modal="true" aria-labelledby="ap-sheet-title" ref={first} tabIndex={-1}>
        <img src="/icons/icon-192.png" alt="" width="72" height="72" />
        <h2 id="ap-sheet-title">{state === 'done' ? '설치했습니다' : '앱으로 설치하세요'}</h2>

        {state === 'done' && <p>휴대폰 홈 화면의 <b>부부</b> 아이콘을 눌러 열어 주세요.</p>}

        {state === 'prompt' && (
          <>
            <p>아래 버튼을 누른 뒤, 확인 창에서 <b>설치</b>를 눌러 주세요.</p>
            <button type="button" className="ap-sheet-go" onClick={install}>설치하기</button>
          </>
        )}

        {state === 'ios' && (
          <>
            <ol>
              <li><span>화면 아래의 <b>공유</b> 버튼<i className="ap-share"><ShareIcon /></i>을 누르세요<small>안 보이면 <b>···</b> 을 먼저 누르세요</small></span></li>
              <li><span><b>홈 화면에 추가</b>를 누르세요<small>안 보이면 위로 밀어 보세요</small></span></li>
              <li><span>오른쪽 위 <b>추가</b>를 누르세요</span></li>
            </ol>
            <p className="ap-arrow" aria-hidden="true">↓</p>
          </>
        )}

        {state === 'inapp' && (
          <>
            <p>지금 화면에서는 설치할 수 없습니다. <b>다른 브라우저로 열어</b> 주세요.</p>
            {kakao
              ? <a className="ap-sheet-go" href={`kakaotalk://web/openExternal?url=${encodeURIComponent('https://bubuhani.com/app?install=1')}`}>다른 브라우저로 열기</a>
              : android
                ? <a className="ap-sheet-go" href={toChrome}>크롬으로 열어 설치하기</a>
                : <p>오른쪽 위(또는 아래)의 <b>점 세 개</b> → <b>다른 브라우저로 열기</b>를 누르세요. 또는 <b>사파리</b>에서 <b>bubuhani.com/app</b> 을 열어 주세요.</p>}
          </>
        )}

        {waiting && (
          <>
            <p><b>설치 준비 중입니다.</b><br />잠시만 기다려 주세요.</p>
            <div className="ap-wait" aria-hidden="true" />
          </>
        )}

        {state === 'manual' && !waiting && samsung && (
          <>
            <ol className={grow ? undefined : 'ap-mini'}>
              <li><span>화면 아래의 <b>메뉴(≡)</b>를 누르세요</span></li>
              <li><span><b>현재 페이지 추가</b> → <b>홈 화면</b>을 누르세요</span></li>
              <li><span>마지막으로 <b>추가</b>를 누르세요</span></li>
            </ol>
          </>
        )}

        {state === 'manual' && !waiting && !samsung && (
          <ol>
            <li><span><b>크롬</b>에서 오른쪽 위 <b>점 세 개</b>를 누르세요</span></li>
            <li><span><b>앱 설치</b> 또는 <b>홈 화면에 추가</b>를 누르세요</span></li>
            <li><span><b>설치</b>를 누르세요</span></li>
          </ol>
        )}

        {state === 'manual' && !waiting && <p className="ap-sheet-note">이미 설치하셨거나 설치가 끝났다면 아래 <b>닫기</b>를 눌러 주세요.</p>}

        {!waiting && <button type="button" className="ap-sheet-close" onClick={close}>{state === 'done' ? '확인' : '닫기'}</button>}
      </div>
    </div>
  )
}
