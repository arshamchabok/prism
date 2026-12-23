import { useEffect, useRef, useState } from 'react'
import { cleanUrl } from '../../shared/personas.js'
import PromptField from './PromptField.jsx'
import GenerateButton from './GenerateButton.jsx'

export default function DeployInputPanel({ value, onChange, url, onUrlChange, onGenerate }) {
  const [opened, setOpened] = useState(false)
  const [urlError, setUrlError] = useState('')
  const field = useRef(null)
  const open = opened || !!url

  // Asked for by the button, so typing can start straight away.
  useEffect(() => { if (opened) field.current?.focus() }, [opened])

  // The page can say what the product is, so either one is enough.
  const ready = value.trim().length >= 5 || !!url.trim()
  const submit = () => {
    if (!ready) return
    try {
      const page = cleanUrl(url)
      setUrlError('')
      onGenerate(value.trim(), page || null)
    } catch (error) { setUrlError(error.message); field.current?.focus() }
  }
  const change = next => { onUrlChange(next); setUrlError('') }
  const remove = () => { change(''); setOpened(false) }

  return (
    <section className="input-section">
      <div className="input-card">
        <PromptField
          id="software-description"
          label="Software description"
          value={value}
          onChange={onChange}
          onSubmit={submit}
          placeholder='Describe your software… e.g. "AI-powered sales intelligence platform helping enterprise SDRs identify and engage high-intent B2B accounts"'
        />

        {open && <>
          <div className="url-input-row">
            <label htmlFor="deploy-url" className="url-input-label">Page</label>
            <input
              ref={field}
              id="deploy-url"
              type="text"
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              maxLength={2048}
              aria-invalid={!!urlError}
              aria-describedby={urlError ? 'url-error url-help' : 'url-help'}
              value={url}
              onChange={event => change(event.target.value)}
              onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); submit() } }}
              placeholder="yourproduct.com/pricing"
            />
            <button onClick={remove} type="button" className="upload-clear" aria-label="Remove link">×</button>
          </div>
          {urlError && <p role="alert" id="url-error" className="upload-error">{urlError}</p>}
          <p className="input-help" id="url-help">Prism reads this one page and your three buyers react to it. Use your own page, or a competitor’s to find out how to win their customers.</p>
        </>}
        <div className="input-footer">
          {!open && <button className="upload-trigger-btn" onClick={() => setOpened(true)} type="button">+ Link to a page</button>}
          <GenerateButton disabled={!ready} onClick={submit}>Generate Profiles</GenerateButton>
        </div>
      </div>
    </section>
  )
}
