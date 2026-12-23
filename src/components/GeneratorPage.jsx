import { useState } from 'react'
import InputPanel from './InputPanel.jsx'
import FashionInputPanel from './FashionInputPanel.jsx'
import DeployInputPanel from './DeployInputPanel.jsx'
import PlateInputPanel from './PlateInputPanel.jsx'
import FitnessInputPanel from './FitnessInputPanel.jsx'
import ErrorNotice from './ErrorNotice.jsx'
import ResultsView from './ResultsView.jsx'
import LoadingPanel from './LoadingPanel.jsx'
import Footer from './Footer.jsx'
import { useGeneration } from '../hooks/useGeneration.js'

const settings = {
  main: {
    title: 'Know your customer before they know',
    emphasis: 'you.',
    subtitle: 'Describe what you sell. Meet the three people who buy it.',
    accent: '#fb7185',
    Panel: InputPanel,
  },
  fashion: {
    title: 'Know your shopper before they know',
    emphasis: 'yours.',
    subtitle: 'Describe your label. Meet the three shoppers who wear it.',
    accent: '#60a5fa',
    Panel: FashionInputPanel,
  },
  deploy: {
    title: 'Know your buyer before they',
    emphasis: 'sign.',
    subtitle: 'Describe your product. Meet the three people who sign for it.',
    accent: '#a78bfa',
    Panel: DeployInputPanel,
  },
  plate: {
    title: 'Know your diners before they',
    emphasis: 'walk in.',
    subtitle: 'Describe your restaurant. Meet the three people who book it.',
    accent: '#fbbf24',
    Panel: PlateInputPanel,
  },
  fitness: {
    title: 'Know your members before they',
    emphasis: 'commit.',
    subtitle: 'Describe your gym. Meet the three members who show up for it.',
    accent: '#34d399',
    Panel: FitnessInputPanel,
  },
}

const NOUNS = { main: 'product', fashion: 'brand', deploy: 'product', plate: 'restaurant', fitness: 'gym' }

export default function GeneratorPage({ kind, examples }) {
  const {
    view, personas, description, error, retryAt, arriving, sketches, running, basis, runningBasis, picture, runningPicture, reading, runId, resultId, isSample,
    handleGenerate, regenerate, edit, backToResults, reset, cancel, showSample,
  } = useGeneration(kind)
  const [input, setInput] = useState('')
  const [extra, setExtra] = useState(null)
  const config = settings[kind]
  const { Panel } = config
  // An example would replace what was typed, or sit beside a photo or link of
  // something else. A fitness goal goes with any of them.
  const drafting = (extra && kind !== 'fitness') || (input.trim() && !examples.some(example => example.text === input))
  const streaming = view === 'loading' && (arriving.length > 0 || sketches.length > 0)
  // Finished profiles stay mounted while hidden, so a detour through the
  // description or a failed re-run does not lose the conversations with them.
  const sets = [
    ...(personas.length > 0 ? [{ id: resultId, pending: false, hidden: view !== 'results' }] : []),
    ...(streaming ? [{ id: runId, pending: true, hidden: false }] : []),
  ]

  const newProduct = () => { reset(); setInput(''); setExtra(null) }
  const openSample = async () => {
    const { SAMPLES } = await import('../data/samples.js')
    // Only fills an empty box: looking around must not cost anyone their draft.
    if (!input.trim() && !extra) setInput(SAMPLES[kind].description)
    showSample(SAMPLES[kind])
  }

  return (
    <div id="app" className={`page-${kind}`}>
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
                    <button type="button" className="example-pill sample-pill" onPointerEnter={() => { import('../data/samples.js').catch(() => {}) }} onClick={openSample}>See a finished example</button>
                    {!drafting && <span className="examples-row-label">or try one:</span>}
                    {!drafting && examples.map(example => (
                      <button type="button" key={example.label} className="example-pill" onClick={() => setInput(example.text)}>{example.label}</button>
                    ))}
                  </>}
              </div>
            </div>
          </section>
        )}

        {view === 'loading' && !streaming && <>
          <LoadingPanel accentColor={config.accent} reading={reading} />
          <div className="generation-actions"><button type="button" className="reset-btn" onClick={cancel}>Cancel generation</button></div>
        </>}

        {sets.map(({ id, pending, hidden }) => (
          <ResultsView
            key={id}
            kind={kind}
            personas={pending ? arriving : personas}
            sketches={pending ? sketches : undefined}
            description={pending ? running : description}
            basis={pending ? runningBasis : basis}
            picture={pending ? runningPicture : picture}
            pending={pending}
            hidden={hidden}
            error={hidden ? '' : error}
            retryAt={retryAt}
            note={isSample && !pending ? 'A prepared example, so you can look around. Describe your own to generate three new people.' : undefined}
            actions={pending
              ? <button type="button" className="reset-btn" onClick={cancel}>Cancel generation</button>
              : <>
                <button type="button" className="reset-btn" onClick={edit}>Edit description</button>
                {!isSample && <button type="button" className="reset-btn" onClick={regenerate}>Generate again</button>}
                <button type="button" className="reset-btn" onClick={newProduct}>← New {NOUNS[kind]}</button>
              </>}
          />
        ))}
      </main>
      {view !== 'input' && <Footer />}
    </div>
  )
}
