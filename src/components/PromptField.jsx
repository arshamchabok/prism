import { useLayoutEffect, useRef } from 'react'
import { TEXT_LIMIT } from '../../shared/personas.js'

const MAX_HEIGHT = 220

/** The description box: grows with its text, submits on Ctrl/Cmd + Enter. */
export default function PromptField({ id, label, value, onChange, onSubmit, placeholder, describedBy }) {
  const field = useRef(null)
  // Runs for typed text and for text set by an example or a restored draft.
  useLayoutEffect(() => {
    const el = field.current
    el.style.height = ''
    if (value && el.scrollHeight > el.clientHeight) el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`
  }, [value])
  const left = TEXT_LIMIT - value.length

  return (
    <>
      <label className="input-label" htmlFor={id}>{label}</label>
      <textarea
        ref={field}
        id={id}
        value={value}
        onChange={event => onChange(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) { event.preventDefault(); onSubmit() }
        }}
        placeholder={placeholder}
        maxLength={TEXT_LIMIT}
        aria-describedby={describedBy}
      />
      {left <= 100 && <p className="input-help" role="status">{left === 0 ? `That is the ${TEXT_LIMIT}-character limit.` : `${left} characters left`}</p>}
    </>
  )
}
