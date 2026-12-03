import { Page } from '../components/ui'
import { clinic } from '../config/clinic'

export default function Doctor() {
  const d = clinic.doctor
  return (
    <Page title="한의사 소개">
      <div className="card center">
        <img className="doc-half" src={d.photo} alt={`${d.name} ${d.title}`} width={900} height={1205} />
        <h2>{d.name}</h2>
        {d.title && <p>{d.title}</p>}
      </div>
      {d.career.length > 0 && (
        <section className="card">
          <h2>약력</h2>
          <ul>{d.career.map((c) => <li key={c}>{c}</li>)}</ul>
        </section>
      )}
      {d.societies.length > 0 && (
        <section className="card">
          <h2>학회 활동</h2>
          <ul>{d.societies.map((c) => <li key={c}>{c}</li>)}</ul>
        </section>
      )}
      {d.papers.length > 0 && (
        <section className="card">
          <h2>주요 논문</h2>
          <ul>{d.papers.map((c) => <li key={c}>{c}</li>)}</ul>
        </section>
      )}
      {d.philosophy && (
        <section className="card">
          <h2>진료 철학</h2>
          <p className="big quote">“{d.philosophy}”</p>
        </section>
      )}
      {!d.philosophy && d.career.length === 0 && <p className="card">약력과 진료 철학은 곧 안내해 드리겠습니다.</p>}
    </Page>
  )
}
