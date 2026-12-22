import { useEffect, useRef, useState } from 'react'

export default function CopyButton({ text, label, className = 'copy-btn', children = 'Copy' }) {
  const [status, setStatus] = useState('')
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])

  const copy = async event => {
    event.stopPropagation()
    let next = 'Copied'
    try { await navigator.clipboard.writeText(typeof text === 'function' ? text() : text) }
    catch { next = 'Copy blocked' }
    clearTimeout(timer.current)
    setStatus(next)
    timer.current = setTimeout(() => setStatus(''), 2000)
  }

  return (
    <>
      <button type="button" className={className} onClick={copy} aria-label={status ? `${status}: ${label}` : label}>{status || children}</button>
      <span className="visually-hidden" role="status">{status}</span>
    </>
  )
}
