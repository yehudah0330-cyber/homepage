import { useCallback, useEffect, useState } from 'react'
import { Msg } from '../../components/ui'
import { api } from '../../data/api'
import type { Column } from '../../data/types'
import { todayISO } from '../../lib/date'

export default function Columns() {
  const [list, setList] = useState<Column[]>([])
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [editId, setEditId] = useState('')
  const [date, setDate] = useState(todayISO())
  const [done, setDone] = useState('')
  const load = useCallback(() => api.getAllColumns().then(setList), [])
  useEffect(() => { load() }, [load])

  const reset = () => { setEditId(''); setTitle(''); setBody(''); setDate(todayISO()) }
  const later = date > todayISO()
  const save = async () => {
    if (!title.trim() || !body.trim()) return
    await api.saveColumn({ id: editId || undefined, title: title.trim(), body: body.trim(), date: date || todayISO() })
    setDone(later ? `예약했어요. ${date} 에 자동으로 공개됩니다.` : editId ? '수정했어요.' : '홈페이지에 올렸어요.')
    reset()
    load()
  }
  return (
    <>
      <h2>원장 칼럼 {editId ? '수정' : '새로 쓰기'}</h2>
      <p className="muted">올린 글은 홈페이지의 "원장 칼럼"에 최신순으로 나옵니다. 게시 날짜를 뒤로 정하면 그날부터 자동으로 보입니다. 문단을 나누려면 빈 줄을 한 줄 넣어 주세요.</p>
      <label className="field">제목
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="예: 환절기 건강 관리법" />
      </label>
      <label className="field">게시 날짜
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      <label className="field">내용
        <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={10} placeholder="글을 써 주세요." />
      </label>
      <div className="two">
        <button type="button" className="btn primary" onClick={save} disabled={!title.trim() || !body.trim()}>{later ? '이 날짜로 예약하기' : editId ? '수정 저장' : '홈페이지에 올리기'}</button>
        {editId && <button type="button" className="btn ghost" onClick={reset}>취소</button>}
      </div>
      {done && <Msg kind="ok">{done}</Msg>}
      {list.length === 0 && <Msg kind="info">올린 글이 없어요.</Msg>}
      {list.map((c) => (
        <article key={c.id} className="card">
          <span className="muted">{c.date}{c.date > todayISO() ? ' · 예약 (아직 안 보임)' : ''}</span>
          <h3>{c.title}</h3>
          <p className="muted">{c.body.slice(0, 80)}{c.body.length > 80 ? '…' : ''}</p>
          <div className="rowbtns">
            <button type="button" className="btn ghost" onClick={() => { setEditId(c.id); setTitle(c.title); setBody(c.body); setDate(c.date); setDone(''); window.scrollTo(0, 0) }}>수정</button>
            <button type="button" className="btn danger" onClick={async () => { if (window.confirm('이 글을 삭제할까요?')) { await api.deleteColumn(c.id); load() } }}>삭제</button>
          </div>
        </article>
      ))}
    </>
  )
}
