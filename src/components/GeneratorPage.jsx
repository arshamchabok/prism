import { useEffect, useRef, useState } from 'react'
import CardNav from './CardNav.jsx'
import InputPanel from './InputPanel.jsx'
import FashionInputPanel from './FashionInputPanel.jsx'
import DeployInputPanel from './DeployInputPanel.jsx'
import PlateInputPanel from './PlateInputPanel.jsx'
import FitnessInputPanel from './FitnessInputPanel.jsx'
import PersonaCard from './PersonaCard.jsx'
import FashionPersonaCard from './FashionPersonaCard.jsx'
import DeployPersonaCard from './DeployPersonaCard.jsx'
import PlatePersonaCard from './PlatePersonaCard.jsx'
import FitnessPersonaCard from './FitnessPersonaCard.jsx'
import CompareTable from './CompareTable.jsx'
import CopyButton from './CopyButton.jsx'
import RetryCountdown from './RetryCountdown.jsx'
import LoadingPanel from './LoadingPanel.jsx'
import Footer from './Footer.jsx'
import { useGeneration } from '../hooks/useGeneration.js'
import { profilesToMarkdown } from '../utils/profileText.js'
import { truncate } from '../utils/helpers.js'

const settings = {
  main: {
    title: 'Know your customer before they know',
    emphasis: 'you.',
    subtitle: 'Describe what you sell. Meet the three people who buy it.',
    accent: '#fb7185',
    Panel: InputPanel,
    Card: PersonaCard,
    results: 'Your customer personas',
  },
  fashion: {
    title: 'Know your shopper before they know',
    emphasis: 'yours.',
    subtitle: 'Describe your label. Meet the three shoppers who wear it.',
    accent: '#60a5fa',
    Panel: FashionInputPanel,
    Card: FashionPersonaCard,
    results: 'Your fashion personas',
  },
  deploy: {
    title: 'Know your buyer before they',
    emphasis: 'sign.',
    subtitle: 'Describe your product. Meet the three people who sign for it.',
    accent: '#a78bfa',
    Panel: DeployInputPanel,
    Card: DeployPersonaCard,
    results: 'Your buyer profiles',
  },
  plate: {
    title: 'Know your diners before they',
    emphasis: 'walk in.',
    subtitle: 'Describe your restaurant. Meet the three people who book it.',
    accent: '#fbbf24',
    Panel: PlateInputPanel,
    Card: PlatePersonaCard,
    results: 'Your dining personas',
  },
  fitness: {
    title: 'Know your members before they',
    emphasis: 'commit.',
    subtitle: 'Pick a goal. Meet the three members who show up for it.',
    accent: '#34d399',
    Panel: FitnessInputPanel,
    Card: FitnessPersonaCard,
    results: 'Your fitness personas',
  },
}

function ErrorNotice({ message, retryAt }) {
  if (!message) return null
  return (
    <div className="error-box">
      <span role="alert">{message}</span>
      {retryAt > 0 && <RetryCountdown until={retryAt} />}
    </div>
  )
}

export default function GeneratorPage({ kind, examples }) {
  const {
    view, personas, description, error, retryAt,
    handleGenerate, regenerate, edit, backToResults, reset, cancel,
  } = useGeneration(kind)
  const [input, setInput] = useState('')
  const [extra, setExtra] = useState(null)
  const [pdfError, setPdfError] = useState('')
  const [exporting, setExporting] = useState(false)
  const [openCard, setOpenCard] = useState(-1)
  const [comparing, setComparing] = useState(false)
  const resultsRef = useRef(null)
  const config = settings[kind]
  const { Panel, Card } = config

  useEffect(() => {
    if (view === 'results') resultsRef.current?.focus({ preventScroll: true })
  }, [view])
  // A new set of profiles starts closed; coming back to the same set does not.
  useEffect(() => { setOpenCard(-1) }, [personas])

  // An opened profile moves in the grid — bring it back into view if it left.
  useEffect(() => {
    if (openCard < 0) return
    document.querySelector('.persona-slot.is-open')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [openCard])

  const newProduct = () => { reset(); setInput(''); setExtra(null); setPdfError(''); setComparing(false) }

  const download = async () => {
    if (exporting) return
    setExporting(true)
    setPdfError('')
    try {
      const { downloadPersonasPdf } = await import('../utils/downloadPdf.js')
      await downloadPersonasPdf(personas, description, kind)
    } catch { setPdfError('The PDF could not be created. Please try again.') }
    finally { setExporting(false) }
  }

  return (
    <div id="app" className={`page-${kind}`}>
      <CardNav />
      <main id="main-content">
        {view === 'input' && (
          <section className="stage" aria-labelledby="generator-title">
            <header className="stage-head">
              <h1 className="hero-title" id="generator-title">{config.title} <em>{config.emphasis}</em></h1>
              <p className="hero-sub">{config.subtitle}</p>
            </header>
            <div className="stage-console">
              <ErrorNotice message={error} retryAt={retryAt} />
              <Panel
                value={input}
                onChange={setInput}
                image={extra}
                onImageChange={setExtra}
                url={extra || ''}
                onUrlChange={setExtra}
                goalType={extra}
                onGoalTypeChange={setExtra}
                onGenerate={handleGenerate}
              />
              <div className="examples-row">
                {personas.length > 0
                  ? <button type="button" className="example-pill" onClick={backToResults}>← Back to your profiles</button>
                  : <>
                    <span className="examples-row-label">Try one:</span>
                    {examples.map(example => (
                      <button type="button" key={example.label} className="example-pill" onClick={() => setInput(example.text)}>{example.label}</button>
                    ))}
                  </>}
              </div>
            </div>
          </section>
        )}

        {view === 'loading' && <>
          <LoadingPanel accentColor={config.accent} />
          <div className="generation-actions"><button type="button" className="reset-btn" onClick={cancel}>Cancel generation</button></div>
        </>}

        {view === 'results' && <section className={`results-section${comparing ? ' is-comparing' : ''}`}>
          <div className="results-header">
            <div>
              <h1 className="results-title" ref={resultsRef} tabIndex={-1}>{config.results}</h1>
              <p className="results-subtitle">Generated for: <em title={description}>{truncate(description, 90)}</em></p>
            </div>
            <div className="results-actions">
              <button type="button" className="reset-btn" onClick={edit}>Edit description</button>
              <button type="button" className="reset-btn" onClick={regenerate}>Generate again</button>
              <button type="button" className="reset-btn" onClick={newProduct}>← New {kind === 'main' || kind === 'deploy' ? 'product' : 'brand'}</button>
            </div>
          </div>
          <ErrorNotice message={error} retryAt={retryAt} />
          <div className="results-bar">
            <p className="results-note">These are AI-generated hypotheses, not research. Test them in a real customer conversation before you build or spend against them.</p>
            <div className="view-switch" role="group" aria-label="View">
              <button type="button" aria-pressed={!comparing} onClick={() => setComparing(false)}>Profiles</button>
              <button type="button" aria-pressed={comparing} onClick={() => setComparing(true)}>Compare</button>
            </div>
          </div>
          {comparing ? <CompareTable personas={personas} kind={kind} /> : (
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
                    <Card persona={persona} />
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
            </div>
          )}
          <div className="generation-actions">
            <CopyButton className="download-pdf-btn" text={() => profilesToMarkdown(personas, kind, description)} label="Copy all as text">Copy all as text</CopyButton>
            <button type="button" className="download-pdf-btn" disabled={exporting} onClick={download}>{exporting ? 'Preparing PDF…' : '↓ Download as PDF'}</button>
          </div>
          {pdfError && <p className="error-box" role="alert">{pdfError}</p>}
        </section>}
      </main>
      {view !== 'input' && <Footer />}
    </div>
  )
}
