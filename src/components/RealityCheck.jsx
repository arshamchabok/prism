import { useEffect, useRef, useState } from 'react'
import { checkPersona } from '../check-client.js'
import { NOTES_LIMIT, NOTES_MINIMUM } from '../../shared/check.js'
import CopyButton from './CopyButton.jsx'
import ErrorNotice from './ErrorNotice.jsx'
import Sigil from './Sigil.jsx'

const VERDICTS = {
  contradicted: { title: 'Wrong', empty: 'Nothing in your notes contradicted the profile.' },
  supported: { title: 'Held up', empty: 'Nothing in your notes backed the profile up.' },
  untested: { title: 'Still a guess', empty: 'Your notes touched on everything.' },
}

/** Holds a profile up against what a real person actually said. */
export default function RealityCheck({ kind, personas }) {
  const [who, setWho] = useState(0)
  const [notes, setNotes] = useState('')
  const [results, setResults] = useState({})
  const [checking, setChecking] = useState(false)
  const [failure, setFailure] = useState(null)
  const active = useRef(null)
  const report = useRef(null)
  useEffect(() => () => { active.current?.abort(); active.current = null }, [])
  // After the new report is on the page, not before.
  useEffect(() => { report.current?.focus() }, [results])
  const persona = personas[who]
  const result = results[who]
  const ready = notes.trim().length >= NOTES_MINIMUM && !checking

  const check = async () => {
    if (!ready || active.current) return
    const controller = new AbortController()
    active.current = controller
    setChecking(true)
    setFailure(null)
    try {
      const found = await checkPersona({ kind, persona, notes: notes.trim() }, controller.signal)
      if (active.current !== controller) return
      setResults(all => ({ ...all, [who]: found }))
    } catch (error) {
      if (active.current !== controller || controller.signal.aborted) return
      setFailure({ message: error.message, retryAt: error.retryAfter > 0 ? Date.now() + error.retryAfter * 1000 : 0 })
    } finally {
      if (active.current === controller) { active.current = null; setChecking(false) }
    }
  }
  const asText = () => [
    `# Reality check: ${persona.name}`,
    ...Object.entries(VERDICTS).map(([key, { title }]) => [`## ${title}`, ...result.findings.filter(item => item.verdict === key).map(item => `- ${item.claim}${item.quote ? ` (“${item.quote}”)` : ''}${item.note ? `: ${item.note}` : ''}`)].join('\n')),
    ['## Ask next', ...result.nextQuestions.map((item, i) => `${i + 1}. ${item}`)].join('\n'),
  ].join('\n\n') + '\n'

  return (
    <div className="check">
      <div className="check-input">
        <h2>Talked to someone real?</h2>
        <p>Paste your notes and see which guesses in the profile held up. Take out names and contact details first: the notes are sent to Anthropic’s AI, and Prism doesn’t keep them.</p>
        <div className="check-people" role="group" aria-label="Profile to check">
          {personas.map((item, i) => (
            <button type="button" key={i} className={`tone-${i + 1}`} aria-pressed={who === i} disabled={checking} onClick={() => { setWho(i); setFailure(null) }}>
              <span className="persona-avatar"><Sigil name={item.name} /></span>{item.name}
            </button>
          ))}
        </div>
        <label className="visually-hidden" htmlFor="check-notes">Interview notes</label>
        <textarea id="check-notes" value={notes} maxLength={NOTES_LIMIT} onChange={event => setNotes(event.target.value)} placeholder="Paste rough notes or a transcript. What did they do last time, what did they pay, what made them stop?" />
        <div className="check-actions">
          <span className="group-foot">{notes.length > NOTES_LIMIT - 500 ? `${NOTES_LIMIT - notes.length} characters left` : ''}</span>
          <button type="button" className="generate-btn" disabled={!ready} onClick={check}>{checking ? 'Checking…' : 'Check the profile'}</button>
        </div>
        <ErrorNotice message={failure?.message} retryAt={failure?.retryAt} />
      </div>
      {result && (
        <section className="check-report" aria-labelledby="check-title">
          <header>
            <h2 id="check-title" ref={report} tabIndex={-1}>{persona.name}, against your notes</h2>
            <CopyButton text={asText} label="Copy reality check">Copy reality check</CopyButton>
          </header>
          {Object.entries(VERDICTS).map(([key, { title, empty }]) => {
            const found = result.findings.filter(item => item.verdict === key)
            return (
              <div key={key} className={`verdict verdict-${key}`}>
                <h3>{title} <span>{found.length}</span></h3>
                {found.length ? <ul>{found.map((item, i) => (
                  <li key={i}>
                    <p className="verdict-claim">{item.claim}</p>
                    {item.quote && <blockquote>“{item.quote}”</blockquote>}
                    {item.note && <p>{item.note}</p>}
                  </li>
                ))}</ul> : <p className="verdict-empty">{empty}</p>}
              </div>
            )
          })}
          <div className="check-next">
            <h3>Ask next</h3>
            <ol className="question-list">{result.nextQuestions.map((item, i) => <li key={i}>{item}</li>)}</ol>
          </div>
        </section>
      )}
    </div>
  )
}
