import { useEffect, useRef, useState } from 'react'

async function writeClipboard(value) {
  // Safari allows a delayed write only when the promise is handed over inside
  // the click itself.
  if (typeof value !== 'string' && window.ClipboardItem) {
    return navigator.clipboard.write([new ClipboardItem({ 'text/plain': value.then(text => new Blob([text], { type: 'text/plain' })) })])
  }
  return navigator.clipboard.writeText(await value)
}

/** `text` may be a string, a function, or a function returning a promise. */
export default function CopyButton({ text, label, className = 'copy-btn', children = 'Copy' }) {
  const [status, setStatus] = useState('')
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])

  const copy = async event => {
    event.stopPropagation()
    let next = 'Copied'
    try { await writeClipboard(typeof text === 'function' ? text() : text) }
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
