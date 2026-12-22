import { PROFILE_FIELDS, profileSections } from '../data/profileFields.js'
import { profileToMarkdown } from '../utils/profileText.js'
import CopyButton from './CopyButton.jsx'
import Sigil from './Sigil.jsx'

function SectionBody({ type, value }) {
  if (type === 'tags') return <ul className="tag-list">{value.map((item, i) => <li key={i} className="tag">{item}</li>)}</ul>
  if (type === 'list') return <ul className="list-items">{value.map((item, i) => <li key={i} className="list-item">{item}</li>)}</ul>
  if (type === 'questions') return <ol className="question-list">{value.map((item, i) => <li key={i}>{item}</li>)}</ol>
  if (type === 'facts') return (
    <dl className="fact-list">
      {value.map(([label, text]) => <div key={label}><dt>{label}</dt><dd>{text}</dd></div>)}
    </dl>
  )
  return <p className="section-text">{value}</p>
}

/** Every tool's card. `tones` maps a badge value to one of the badge colours. */
export default function ProfileCard({ persona, kind, tones = {}, onInterview }) {
  const { intro, badges } = PROFILE_FIELDS[kind]
  const shown = badges.filter(key => persona[key])
  return (
    <article className="persona-card" aria-label={persona.name}>
      <header className="card-header">
        <div className="persona-meta">
          <div className="persona-avatar"><Sigil name={persona.name} /></div>
          <div>
            <h2 className="persona-name">{persona.name}</h2>
            <p className="persona-title">{persona.jobTitle}</p>
            <p className="persona-location">{persona.location}</p>
          </div>
          <div className="persona-age-badge"><span className="visually-hidden">Age </span>{persona.age}</div>
        </div>
        {shown.length > 0 && (
          <div className="profile-badges">
            {shown.map(key => <span key={key} className={`badge ${tones[persona[key]] || tones[key] || ''}`}>{persona[key]}</span>)}
          </div>
        )}
        {intro && persona[intro] && <p className="persona-summary">{persona[intro]}</p>}
      </header>

      <div className="card-body">
        <blockquote className="persona-quote">“{persona.quote}”</blockquote>
        {profileSections(kind, persona).map(({ label, type, value }) => (
          <section key={label} className={type === 'note' ? 'note-box' : type === 'questions' ? 'question-box' : undefined}>
            <h3 className="section-label">{label}</h3>
            <SectionBody type={type} value={value} />
          </section>
        ))}
        <section className="hook-box">
          <div className="hook-head">
            <h3 className="section-label">Messaging Hook</h3>
            <CopyButton text={persona.messagingHook} label={`Copy messaging hook for ${persona.name}`} />
          </div>
          <p className="hook-text">“{persona.messagingHook}”</p>
        </section>
        <div className="card-actions">
          {onInterview && <button type="button" className="interview-btn" onClick={event => { event.stopPropagation(); onInterview() }}>Interview {persona.name.split(/\s+/)[0]}</button>}
          <CopyButton text={() => profileToMarkdown(persona, kind)} label={`Copy profile of ${persona.name}`}>Copy profile</CopyButton>
        </div>
      </div>
    </article>
  )
}
