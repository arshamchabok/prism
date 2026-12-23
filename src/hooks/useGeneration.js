import { useEffect, useRef, useState } from 'react'
import { requestPersonas } from '../persona-client.js'

const toTop = () => window.scrollTo({ top: 0, behavior: 'instant' })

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
    setRunning(input || 'Uploaded image')
    const id = ++ids.current
    setRunId(id)
    setView('loading')
    toTop()
    try {
      const result = await requestPersonas(kind, input, extra, controller.signal, {
        onPersona: persona => { if (active.current === controller) setArriving(list => [...list, persona]) },
        onSketch: (index, sketch) => { if (active.current === controller) setSketches(list => { const next = [...list]; next[index] = sketch; return next }) },
      })
      if (active.current !== controller) return
      last.current = { input, extra }
      setDescription(input || 'Uploaded image')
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
    show('input')
  }
  // A prepared result, for looking around without spending a generation.
  const showSample = sample => {
    last.current = null
    setPersonas(sample.personas)
    setResultId(++ids.current)
    setDescription(sample.description)
    setIsSample(true)
    show('results')
  }
  return {
    arriving, sketches, running, runId, resultId, isSample, showSample, view, personas, description, error, retryAt, cancel, reset,
    handleGenerate: (input, extra) => start(input, extra, 'input'),
    regenerate: () => { if (last.current) start(last.current.input, last.current.extra, 'results') },
    edit: () => show('input'),
    backToResults: () => show('results'),
  }
}
