import { useEffect, useRef, useState } from 'react'
import PersonaCard from './PersonaCard.jsx'
import FashionPersonaCard from './FashionPersonaCard.jsx'
import DeployPersonaCard from './DeployPersonaCard.jsx'
import PlatePersonaCard from './PlatePersonaCard.jsx'
import FitnessPersonaCard from './FitnessPersonaCard.jsx'
import CompareTable from './CompareTable.jsx'
import CopyButton from './CopyButton.jsx'
import ErrorNotice from './ErrorNotice.jsx'
import GroupInterview from './GroupInterview.jsx'
import Interview from './Interview.jsx'
import RealityCheck from './RealityCheck.jsx'
import Sigil from './Sigil.jsx'
import Spectrum from './Spectrum.jsx'
import { contextOf } from '../../shared/personas.js'
import { profilesToMarkdown } from '../utils/profileText.js'
import { encodeShare } from '../utils/shareLink.js'
import { truncate } from '../utils/helpers.js'

const VIEWS = {
  main: { Card: PersonaCard, title: 'Your customer personas' },
  fashion: { Card: FashionPersonaCard, title: 'Your fashion personas' },
  deploy: { Card: DeployPersonaCard, title: 'Your buyer profiles' },
  plate: { Card: PlatePersonaCard, title: 'Your dining personas' },
  fitness: { Card: FitnessPersonaCard, title: 'Your fitness personas' },
}
const TABS = [['profiles', 'Profiles'], ['compare', 'Compare'], ['group', 'Ask all three'], ['check', 'Reality check']]
const NOTE = 'These are AI-generated hypotheses, not research. Test them in a real customer conversation before you build or spend against them.'

/** Holds a place for someone still being written, by name once it is known. */
function Waiting({ sketch, tone }) {
  return (
    <div className={`persona-wait tone-${tone}`}>
      {sketch ? (
        <div className="persona-meta">
          <div className="persona-avatar"><Sigil name={sketch.name} /></div>
          <div>
            <p className="persona-name">{sketch.name}</p>
            <p className="persona-title">{sketch.jobTitle}</p>
          </div>
        </div>
      ) : <><i /><i /></>}
      <i /><i /><i />
    </div>
  )
}

/** Three profiles and everything you can do with them. While `pending`, it
    shows the ones that have arrived and holds a place for the rest. */
export default function ResultsView({ kind, personas, sketches = [], description, basis = '', picture = '', pending = false, hidden = false, note = NOTE, error, retryAt, actions, title }) {
  const { Card, title: ownTitle } = VIEWS[kind]
  // Everything known about the business, for whatever is made from the results.
  const context = contextOf(description, basis)
  const [openCard, setOpenCard] = useState(-1)
  const [tab, setTab] = useState('profiles')
  // A conversation keeps going, and keeps its place, while you look elsewhere.
  const [visited, setVisited] = useState({})
  const show = next => { setTab(next); setVisited(all => ({ ...all, [next]: true })) }
  const [exportError, setExportError] = useState('')
  const [exporting, setExporting] = useState(false)
  const [guest, setGuest] = useState(-1)
  // Conversations live as long as the profiles they are with.
  const [talks, setTalks] = useState({})
  const heading = useRef(null)

  useEffect(() => { if (!hidden) heading.current?.focus({ preventScroll: true }) }, [pending, hidden])
  useEffect(() => {
    if (openCard < 0) return
    document.querySelector('.persona-slot.is-open')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [openCard])

  const download = async () => {
    if (exporting) return
    setExporting(true)
    setExportError('')
    try {
      const { downloadPersonasPdf } = await import('../utils/downloadPdf.js')
      await downloadPersonasPdf(personas, context, kind)
    } catch { setExportError('The PDF could not be created. Please try again.') }
    finally { setExporting(false) }
  }
  const shareLink = async () => `${window.location.href.split('#')[0]}#/s/${await encodeShare({ kind, description, basis, personas })}`

  return (
    <section className={`results-section${pending ? ' is-pending' : ''}`} aria-busy={pending} hidden={hidden}>
      <div className="results-header">
        <div>
          <h1 className="results-title" ref={heading} tabIndex={-1}>{title || ownTitle}</h1>
          <p className="results-subtitle">Generated for: <em title={description}>{truncate(description, 90)}</em></p>
          {(basis || picture) && (
            <div className="results-basis">
              {picture && <img src={picture} alt="The photo you sent" />}
              {basis && <p>{basis}</p>}
            </div>
          )}
        </div>
        <div className="results-actions">{actions}</div>
      </div>
      <ErrorNotice message={error} retryAt={retryAt} />
      <div className="results-bar">
        <p className="results-note" role={pending ? 'status' : undefined}>{pending ? `${personas.length} of 3 people written…` : note}</p>
        {!pending && (
          <div className="view-switch" role="group" aria-label="View">
            {TABS.map(([id, label]) => <button type="button" key={id} aria-pressed={tab === id} onClick={() => show(id)}>{label}</button>)}
          </div>
        )}
      </div>
      {tab === 'compare' && <CompareTable personas={personas} kind={kind} />}
      {visited.group && <div hidden={tab !== 'group'}><GroupInterview kind={kind} personas={personas} description={context} /></div>}
      {visited.check && <div hidden={tab !== 'check'}><RealityCheck kind={kind} personas={personas} /></div>}
      {tab === 'profiles' && <>
        {openCard < 0 && <Spectrum arrived={personas.length} />}
        <div className={`personas-grid${openCard >= 0 ? ' has-open' : ''}`}>
          {personas.map((persona, index) => {
            const open = openCard === index
            const toggle = () => setOpenCard(open ? -1 : index)
            return (
              <div
                key={index}
                className={`persona-slot${open ? ' is-open' : ''}`}
                // Selecting text to copy it is not a request to open the card.
                onClick={() => { if (!window.getSelection()?.toString()) toggle() }}
              >
                <Card persona={persona} onInterview={pending ? undefined : () => setGuest(index)} />
                <button
                  type="button"
                  className="persona-toggle"
                  aria-expanded={open}
                  onClick={event => { event.stopPropagation(); toggle() }}
                >
                  {open ? 'Collapse' : 'Open'} {persona.name}
                  <svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                    <path d={open ? 'M2 7.5 6 3.5 10 7.5' : 'M2 4.5 6 8.5 10 4.5'} stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              </div>
            )
          })}
          {pending && Array.from({ length: 3 - personas.length }, (_, i) => (
            <Waiting key={`wait-${personas.length + i}`} sketch={sketches[personas.length + i]} tone={personas.length + i + 1} />
          ))}
        </div>
      </>}
      {!pending && ['profiles', 'compare'].includes(tab) && (
        <div className="generation-actions">
          <CopyButton className="download-pdf-btn" text={shareLink} label="Copy share link">Copy share link</CopyButton>
          <CopyButton className="download-pdf-btn" text={() => profilesToMarkdown(personas, kind, context)} label="Copy all as text">Copy all as text</CopyButton>
          <button type="button" className="download-pdf-btn" disabled={exporting} onClick={download}>{exporting ? 'Preparing PDF…' : '↓ Download as PDF'}</button>
        </div>
      )}
      {exportError && <p className="error-box" role="alert">{exportError}</p>}
      {guest >= 0 && (
        <Interview
          key={guest}
          kind={kind}
          persona={personas[guest]}
          tone={guest}
          description={context}
          talk={talks[guest] || []}
          onTalk={next => setTalks(all => ({ ...all, [guest]: next }))}
          onClose={() => setGuest(-1)}
        />
      )}
    </section>
  )
}
