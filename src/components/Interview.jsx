import { useEffect, useRef, useState } from 'react'
import { askPersona } from '../interview-client.js'
import { MAX_QUESTIONS, QUESTION_LIMIT } from '../../shared/interview.js'
import CopyButton from './CopyButton.jsx'
import ErrorNotice from './ErrorNotice.jsx'
import Sigil from './Sigil.jsx'

/** A conversation with one profile, in a drawer beside the results. */
export default function Interview({ kind, persona, tone, description, talk, onTalk, onClose }) {
  const [question, setQuestion] = useState('')
  const [live, setLive] = useState(null)
  const [failure, setFailure] = useState(null)
  const dialog = useRef(null)
  const log = useRef(null)
  const field = useRef(null)
  const active = useRef(null)
  const first = persona.name.split(/\s+/)[0]
  const left = MAX_QUESTIONS - talk.length
  const asked = new Set(talk.map(turn => turn.question))
  const ideas = (persona.interviewQuestions || []).filter(item => !asked.has(item))

  useEffect(() => {
    const el = dialog.current
    if (!el.open) el.showModal()
    // showModal focuses the first control, which is Close.
    field.current?.focus()
    return () => active.current?.abort()
  }, [])
  useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight }) }, [live, talk])

  const ask = async text => {
    const asking = text.trim()
    if (!asking || active.current || left <= 0) return
    const controller = new AbortController()
    active.current = controller
    setFailure(null)
    setQuestion('')
    setLive({ question: asking, answer: '' })
    try {
      const answer = await askPersona({ kind, persona, description, history: talk, question: asking }, controller.signal, {
        onText: answer => { if (active.current === controller) setLive({ question: asking, answer }) },
      })
      if (active.current !== controller) return
      onTalk([...talk, { question: asking, answer }])
    } catch (error) {
      if (active.current !== controller || controller.signal.aborted) return
      // Give the question back so it can be sent again.
      setQuestion(asking)
      setFailure({ message: error.message, retryAt: error.retryAfter > 0 ? Date.now() + error.retryAfter * 1000 : 0 })
    } finally {
      if (active.current === controller) { active.current = null; setLive(null); field.current?.focus() }
    }
  }
  const transcript = () => [`# Interview with ${persona.name}`, '_A fictional, AI-generated person. Practice, not evidence._', ...talk.map(turn => `**You:** ${turn.question}\n\n**${first}:** ${turn.answer}`)].join('\n\n') + '\n'

  return (
    <dialog
      ref={dialog}
      className={`interview tone-${tone + 1}`}
      aria-labelledby="interview-title"
      onClose={onClose}
      onClick={event => { event.stopPropagation(); if (event.target === dialog.current) dialog.current.close() }}
    >
      <div className="interview-body">
        <header className="interview-head">
          <div className="persona-avatar"><Sigil name={persona.name} /></div>
          <div>
            <h2 id="interview-title">{persona.name}</h2>
            <p>{persona.jobTitle}</p>
          </div>
          <button type="button" className="upload-clear" aria-label="Close interview" onClick={() => dialog.current.close()}>×</button>
        </header>

        <div className="interview-log" ref={log} role="log" aria-label={`Conversation with ${persona.name}`} tabIndex={0}>
          {!talk.length && !live && <p className="interview-intro">Practise the interview before the real one. {first} answers in character and doesn’t have to like your product.</p>}
          {talk.map((turn, i) => <Turn key={i} {...turn} />)}
          {live && <Turn {...live} waiting={!live.answer} />}
        </div>

        {!live && left > 0 && ideas.length > 0 && (
          <div className="interview-ideas" role="group" aria-label="Suggested questions">
            {ideas.map(item => <button type="button" key={item} onClick={() => ask(item)}>{item}</button>)}
          </div>
        )}
        <ErrorNotice message={failure?.message} retryAt={failure?.retryAt} />
        {left > 0 ? (
          <form className="interview-form" onSubmit={event => { event.preventDefault(); ask(question) }}>
            <label className="visually-hidden" htmlFor="interview-question">Your question</label>
            <input ref={field} id="interview-question" autoComplete="off" value={question} maxLength={QUESTION_LIMIT} placeholder={`Ask ${first} anything`} onChange={event => setQuestion(event.target.value)} />
            <button className="generate-btn" disabled={!question.trim() || !!live}>Ask</button>
          </form>
        ) : <p className="interview-intro">That’s all {MAX_QUESTIONS} questions. Now try them on someone real.</p>}
        <footer className="interview-foot">
          <span>AI playing a fictional person. {left > 0 && `${left} ${left === 1 ? 'question' : 'questions'} left.`}</span>
          {talk.length > 0 && <CopyButton text={transcript} label="Copy interview">Copy interview</CopyButton>}
        </footer>
      </div>
    </dialog>
  )
}

function Turn({ question, answer, waiting }) {
  return (
    <div className="turn">
      <p className="turn-question"><span className="visually-hidden">You: </span>{question}</p>
      {waiting ? <p className="turn-waiting" aria-label="Thinking"><i /><i /><i /></p> : <p className="turn-answer">{answer}</p>}
    </div>
  )
}
