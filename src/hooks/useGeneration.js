import { useEffect, useRef, useState } from 'react'
import { BASIS_LIMIT, cleanUrl } from '../../shared/personas.js'
import { requestPersonas } from '../persona-client.js'

const toTop = () => window.scrollTo({ top: 0, behavior: 'instant' })

// The extra input in words, as the results show it and interviews hear it.
function basisOf(kind, extra, seen) {
  if (!extra) return ''
  if (kind === 'fitness') return `Goal: ${extra}`
  if (!seen) return ''
  return `From ${kind === 'deploy' ? new URL(cleanUrl(extra)).hostname : 'your image'}: ${seen}`.slice(0, BASIS_LIMIT)
}
// Something to call a run that came without a description.
function nameOf(kind, input, extra) {
  if (input) return input
  return kind === 'deploy' ? new URL(cleanUrl(extra)).hostname : 'Uploaded image'
}

export function useGeneration(kind) {
  const [view, setView] = useState('input')
  const [personas, setPersonas] = useState([])
  const [description, setDescription] = useState('')
  const [error, setError] = useState('')
  const [retryAt, setRetryAt] = useState(0)
  // Profiles received so far while a streamed generation is still running.
  const [arriving, setArriving] = useState([])
  // Name and job of each person, known well before the rest of the profile.
  const [sketches, setSketches] = useState([])
  // The description the current run was started with, whatever the box says now.
  const [running, setRunning] = useState('')
  const [basis, setBasis] = useState('')
  const [runningBasis, setRunningBasis] = useState('')
  // What a run has to look at before it writes: 'image', 'page' or nothing.
  const [picture, setPicture] = useState('')
  const [runningPicture, setRunningPicture] = useState('')
  const [reading, setReading] = useState(null)
  // Tells one set of profiles from the next, so what was said to one set is
  // never carried over to another.
  const [resultId, setResultId] = useState(0)
  const [runId, setRunId] = useState(0)
  const ids = useRef(0)
  const [isSample, setIsSample] = useState(false)
  const active = useRef(null)
  // What produced the profiles on screen, so they can be run again.
  const last = useRef(null)
  useEffect(() => () => { active.current?.abort(); active.current = null }, [])

  // `from` is where a cancelled or failed run returns to: a failed re-run must
  // never cost someone the profiles they already have.
  const run = async (input, extra, from) => {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    setError('')
    setRetryAt(0)
    setArriving([])
    setSketches([])
    const name = nameOf(kind, input, extra)
    let found = basisOf(kind, extra)
    setRunning(name)
    setRunningBasis(found)
    const shown = extra?.base64 ? `data:${extra.mediaType};base64,${extra.base64}` : ''
    setRunningPicture(shown)
    setReading(!extra || kind === 'fitness' ? null : kind === 'deploy' ? 'page' : 'image')
    const id = ++ids.current
    setRunId(id)
    setView('loading')
    toTop()
    try {
      const result = await requestPersonas(kind, input, extra, controller.signal, {
        onSeen: seen => { if (active.current === controller) setRunningBasis(found = basisOf(kind, extra, seen)) },
        onPersona: persona => { if (active.current === controller) setArriving(list => [...list, persona]) },
        onSketch: (index, sketch) => { if (active.current === controller) setSketches(list => { const next = [...list]; next[index] = sketch; return next }) },
      })
      if (active.current !== controller) return
      last.current = { input, extra }
      setDescription(name)
      setBasis(found)
      setPicture(shown)
      setPersonas(result)
      setResultId(id)
      setIsSample(false)
      setView('results')
    } catch (err) {
      if (active.current !== controller || controller.signal.aborted) return
      setError(err.message)
      if (err.retryAfter > 0) setRetryAt(Date.now() + err.retryAfter * 1000)
      setView(from)
    } finally {
      if (active.current === controller) active.current = null
    }
  }
  const origin = useRef('input')
  const start = (input, extra, from) => { origin.current = from; return run(input, extra, from) }

  const show = next => { setError(''); setRetryAt(0); setView(next); toTop() }
  const cancel = () => {
    active.current?.abort()
    active.current = null
    show(origin.current)
  }
  const reset = () => {
    active.current?.abort()
    active.current = null
    last.current = null
    setPersonas([])
    setDescription('')
    setBasis('')
    setPicture('')
    show('input')
  }
  // A prepared result, for looking around without spending a generation.
  const showSample = sample => {
    last.current = null
    setPersonas(sample.personas)
    setResultId(++ids.current)
    setDescription(sample.description)
    setBasis('')
    setPicture('')
    setIsSample(true)
    show('results')
  }
  return {
    arriving, sketches, running, basis, runningBasis, picture, runningPicture, reading, runId, resultId, isSample, showSample, view, personas, description, error, retryAt, cancel, reset,
    handleGenerate: (input, extra) => start(input, extra, 'input'),
    regenerate: () => { if (last.current) start(last.current.input, last.current.extra, 'results') },
    edit: () => show('input'),
    backToResults: () => show('results'),
  }
}
