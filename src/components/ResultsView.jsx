import { useEffect, useRef, useState } from 'react'
import PersonaCard from './PersonaCard.jsx'
import FashionPersonaCard from './FashionPersonaCard.jsx'
import DeployPersonaCard from './DeployPersonaCard.jsx'
import PlatePersonaCard from './PlatePersonaCard.jsx'
import FitnessPersonaCard from './FitnessPersonaCard.jsx'
import CompareTable from './CompareTable.jsx'
import CopyButton from './CopyButton.jsx'
import ErrorNotice from './ErrorNotice.jsx'
import Interview from './Interview.jsx'
import Spectrum from './Spectrum.jsx'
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
const NOTE = 'These are AI-generated hypotheses, not research. Test them in a real customer conversation before you build or spend against them.'

/** Three profiles and everything you can do with them. While `pending`, it
    shows the ones that have arrived and holds a place for the rest. */
export default function ResultsView({ kind, personas, description, pending = false, note = NOTE, error, retryAt, actions, title }) {
  const { Card, title: ownTitle } = VIEWS[kind]
  const [openCard, setOpenCard] = useState(-1)
  const [comparing, setComparing] = useState(false)
  const [exportError, setExportError] = useState('')
  const [exporting, setExporting] = useState(false)
  const [guest, setGuest] = useState(-1)
  // Conversations live as long as the profiles they are with.
  const [talks, setTalks] = useState({})
  const heading = useRef(null)

  useEffect(() => { heading.current?.focus({ preventScroll: true }) }, [pending])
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
      await downloadPersonasPdf(personas, description, kind)
    } catch { setExportError('The PDF could not be created. Please try again.') }
    finally { setExporting(false) }
  }
  const shareLink = async () => `${window.location.href.split('#')[0]}#/s/${await encodeShare({ kind, description, personas })}`

  return (
    <section className={`results-section${pending ? ' is-pending' : ''}`} aria-busy={pending}>
      <div className="results-header">
        <div>
          <h1 className="results-title" ref={heading} tabIndex={-1}>{title || ownTitle}</h1>
          <p className="results-subtitle">Generated for: <em title={description}>{truncate(description, 90)}</em></p>
        </div>
        <div className="results-actions">{actions}</div>
      </div>
      <ErrorNotice message={error} retryAt={retryAt} />
      <div className="results-bar">
        <p className="results-note" role={pending ? 'status' : undefined}>{pending ? `${personas.length} of 3 people written…` : note}</p>
        {!pending && (
          <div className="view-switch" role="group" aria-label="View">
            <button type="button" aria-pressed={!comparing} onClick={() => setComparing(false)}>Profiles</button>
            <button type="button" aria-pressed={comparing} onClick={() => setComparing(true)}>Compare</button>
          </div>
        )}
      </div>
      {comparing ? <CompareTable personas={personas} kind={kind} /> : <>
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
            <div key={`wait-${i}`} className="persona-wait" aria-hidden="true"><i /><i /><i /><i /><i /></div>
          ))}
        </div>
      </>}
      {!pending && (
        <div className="generation-actions">
          <CopyButton className="download-pdf-btn" text={shareLink} label="Copy share link">Copy share link</CopyButton>
          <CopyButton className="download-pdf-btn" text={() => profilesToMarkdown(personas, kind, description)} label="Copy all as text">Copy all as text</CopyButton>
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
          description={description}
          talk={talks[guest] || []}
          onTalk={next => setTalks(all => ({ ...all, [guest]: next }))}
          onClose={() => setGuest(-1)}
        />
      )}
    </section>
  )
}
