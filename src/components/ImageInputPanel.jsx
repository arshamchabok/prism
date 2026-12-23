import { useEffect, useRef, useState } from 'react'
import { prepareImage } from '../utils/prepareImage.js'
import PromptField from './PromptField.jsx'
import GenerateButton from './GenerateButton.jsx'

export default function ImageInputPanel({ value, onChange, image, onImageChange, onGenerate, label, placeholder, hint }) {
  const [dragging, setDragging] = useState(false)
  const [processing, setProcessing] = useState(false)
  const [error, setError] = useState('')
  const fileInput = useRef(null)
  const picker = useRef(null)
  const version = useRef(0)
  useEffect(() => () => { version.current++ }, [])

  // A file that cannot be used leaves the photo that was already there.
  const read = async file => {
    if (!file) return
    const current = ++version.current
    setProcessing(true)
    setError('')
    try {
      const result = await prepareImage(file)
      if (version.current === current) onImageChange(result)
    } catch (err) { if (version.current === current) setError(err.message) }
    finally { if (version.current === current) setProcessing(false) }
  }
  const clear = () => {
    version.current++
    onImageChange(null)
    setProcessing(false)
    setError('')
    picker.current?.focus()
  }

  // Listened for on the whole page. A photo dropped beside the card would
  // otherwise open in place of the site and take the description with it.
  const latest = useRef(read)
  useEffect(() => { latest.current = read })
  useEffect(() => {
    const files = event => [...(event.dataTransfer?.types ?? [])].includes('Files')
    const over = event => { if (files(event)) { event.preventDefault(); setDragging(true) } }
    const leave = event => { if (!event.relatedTarget) setDragging(false) }
    const drop = event => {
      if (!files(event)) return
      event.preventDefault()
      setDragging(false)
      latest.current(event.dataTransfer.files[0])
    }
    const paste = event => {
      const file = [...(event.clipboardData?.files ?? [])].find(item => item.type.startsWith('image/'))
      if (file) { event.preventDefault(); latest.current(file) }
    }
    const events = { dragover: over, dragleave: leave, drop, paste }
    for (const [name, listener] of Object.entries(events)) window.addEventListener(name, listener)
    return () => { for (const [name, listener] of Object.entries(events)) window.removeEventListener(name, listener) }
  }, [])

  const ready = !processing && (value.trim().length >= 5 || !!image)
  const submit = () => { if (ready) onGenerate(value.trim(), image ? { base64: image.base64, mediaType: image.mediaType } : null) }
  return <section className="input-section">
    <form className={`input-card${dragging ? ' drag-over' : ''}`} onSubmit={event => { event.preventDefault(); submit() }}>
      <PromptField id="brand-description" label={label} value={value} onChange={onChange} onSubmit={submit} placeholder={placeholder} />
      {image && <div className="upload-preview"><img src={image.previewUrl} alt="Your photo, as it will be sent" /><span className="upload-filename">{image.name}</span><button type="button" className="upload-clear" onClick={clear} aria-label="Remove photo">×</button></div>}
      {error && <p className="upload-error" role="alert">{error}</p>}
      <p className="visually-hidden" role="status">{processing ? 'Preparing photo…' : image ? 'Photo ready.' : ''}</p>
      <p id="image-help" className="input-help">{processing ? 'Preparing photo…' : hint}</p>
      <div className="input-footer">
        <button ref={picker} type="button" className="upload-trigger-btn" onClick={() => fileInput.current?.click()} aria-describedby="image-help">{image ? 'Change photo' : '+ Photo'}</button>
        <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={event => { read(event.target.files[0]); event.target.value = '' }} />
        <GenerateButton disabled={!ready} />
      </div>
    </form>
  </section>
}
