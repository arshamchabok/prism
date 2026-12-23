import { useEffect, useRef, useState } from 'react'
import { askPanel } from '../panel-client.js'
import { MAX_PANEL_QUESTIONS } from '../../shared/panel.js'
import { QUESTION_LIMIT } from '../../shared/interview.js'
import CopyButton from './CopyButton.jsx'
import ErrorNotice from './ErrorNotice.jsx'
import Sigil from './Sigil.jsx'
import Spectrum from './Spectrum.jsx'

// Questions people tend to answer differently, for any kind of business.
const IDEAS = ['What would make you say no straight away?', 'What do you use today, and what does it cost you?', 'Who else has a say before you pay for this?']
const firstName = persona => persona.name.split(/\s+/)[0]

/** One question, three answers, then the chance to disagree out loud. */
export default function GroupInterview({ kind, personas, description }) {
  const [question, setQuestion] = useState('')
  const [rounds, setRounds] = useState([])
  // The pass being written now: { question, answers, reactions, reacting }.
  const [live, setLive] = useState(null)
  const [failure, setFailure] = useState(null)
  const active = useRef(null)
  const field = useRef(null)
  useEffect(() => () => { active.current?.abort(); active.current = null }, [])

  const left = MAX_PANEL_QUESTIONS - rounds.length
  const asked = new Set(rounds.map(round => round.question))
  const ideas = IDEAS.filter(item => !asked.has(item))

  const run = async (round, reacting) => {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    const key = reacting ? 'reactions' : 'answers'
    const history = rounds.filter(item => item !== round)
    setFailure(null)
    setLive({ ...round, [key]: ['', '', ''], reacting })
    try {
      const result = await askPanel(
        { kind, personas, description, history, question: round.question, ...(reacting ? { answers: round.answers } : {}) },
        controller.signal,
        { onText: (index, text) => { if (active.current === controller) setLive(now => ({ ...now, [key]: now[key].map((old, i) => i === index ? text : old) })) } },
      )
      if (active.current !== controller) return
      const done = { ...round, [key]: result }
      setRounds(all => reacting ? all.map(item => item === round ? done : item) : [...all, done])
    } catch (error) {
      if (active.current !== controller || controller.signal.aborted) return
      if (!reacting) setQuestion(round.question)
      setFailure({ message: error.message, retryAt: error.retryAfter > 0 ? Date.now() + error.retryAfter * 1000 : 0 })
    } finally {
      if (active.current === controller) { active.current = null; setLive(null) }
    }
  }
  const ask = text => {
    const asking = text.trim()
    if (!asking || active.current || left <= 0) return
    setQuestion('')
    run({ question: asking, answers: null, reactions: null }, false)
  }
  const transcript = () => ['# Group interview', '_Fictional, AI-generated people. Practice, not evidence._', ...rounds.flatMap(round => [
    `## ${round.question}`,
    ...personas.map((persona, i) => [
      `**${persona.name}:** ${round.answers[i] ?? '(no answer)'}`,
      ...(round.reactions?.[i] ? [`**${persona.name}, after hearing the others:** ${round.reactions[i]}`] : []),
    ].join('\n\n')),
  ])].join('\n\n') + '\n'

  // Newest first, so an answer appears next to the question that asked for it.
  const settled = rounds.filter(round => !(live?.reacting && live.question === round.question))
  return (
    <div className="group">
      {left > 0 ? (
        <form className="group-form" onSubmit={event => { event.preventDefault(); ask(question) }}>
          <label className="visually-hidden" htmlFor="group-question">Question for all three</label>
          <input ref={field} id="group-question" autoComplete="off" value={question} maxLength={QUESTION_LIMIT} placeholder="Ask all three at once" onChange={event => setQuestion(event.target.value)} />
          <button className="generate-btn" disabled={!question.trim() || !!live}>Ask all three</button>
        </form>
      ) : <p className="group-done">That’s all {MAX_PANEL_QUESTIONS} group questions. You can still interview each person on their own.</p>}
      {left > 0 && ideas.length > 0 && (
        <div className="group-ideas" role="group" aria-label="Suggested questions">
          {ideas.map(item => <button type="button" key={item} className="example-pill" disabled={!!live} onClick={() => ask(item)}>{item}</button>)}
        </div>
      )}
      <ErrorNotice message={failure?.message} retryAt={failure?.retryAt} />
      <div className="group-rounds" role="log" aria-label="Group interview">
        {live && <Round round={live} personas={personas} live />}
        {[...settled].reverse().map(round => (
          <Round key={round.question + rounds.indexOf(round)} round={round} personas={personas} onReact={live || round.reactions || round.answers.filter(Boolean).length < 2 ? undefined : () => run(round, true)} />
        ))}
      </div>
      <p className="group-foot">
        <span>AI playing three fictional people. {left > 0 && `${left} group ${left === 1 ? 'question' : 'questions'} left.`}</span>
        {rounds.length > 0 && <CopyButton text={transcript} label="Copy group interview">Copy group interview</CopyButton>}
      </p>
    </div>
  )
}

function Round({ round, personas, live = false, onReact }) {
  const writing = round.reacting ? round.reactions : round.answers
  return (
    <section className="round">
      <h2 className="round-question">{round.question}</h2>
      <Spectrum arrived={live && !round.reacting ? [0, 1, 2].filter(i => writing[i]) : 3} />
      <div className="round-answers">
        {personas.map((persona, i) => (
          <article key={i} className={`round-answer tone-${i + 1}`} aria-label={persona.name}>
            <header><span className="persona-avatar"><Sigil name={persona.name} /></span><h3>{persona.name}</h3></header>
            {round.answers[i] ? <p className="turn-answer">{round.answers[i]}</p> : live && !round.reacting ? <Waiting /> : <p className="round-silent">{firstName(persona)} couldn’t answer this time.</p>}
            {round.reactions && (round.reactions[i] || live) && (
              <div className="round-reaction">
                <h4>After hearing the others</h4>
                {round.reactions[i] ? <p>{round.reactions[i]}</p> : <Waiting />}
              </div>
            )}
          </article>
        ))}
      </div>
      {onReact && <button type="button" className="reset-btn round-react" onClick={onReact}>Let them respond to each other</button>}
    </section>
  )
}

const Waiting = () => <p className="turn-waiting" aria-label="Thinking"><i /><i /><i /></p>
