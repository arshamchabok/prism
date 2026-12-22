import PromptField from './PromptField.jsx'
import GenerateButton from './GenerateButton.jsx'

export default function InputPanel({ value, onChange, onGenerate }) {
  const ready = value.trim().length >= 10
  const submit = () => { if (ready) onGenerate(value.trim()) }

  return (
    <section className="input-section">
      <div className="input-card">
        <PromptField
          id="product-description"
          label="Product or service description"
          value={value}
          onChange={onChange}
          onSubmit={submit}
          placeholder='Describe your product or service… e.g. "A SaaS tool that helps freelancers send invoices and track payments automatically"'
        />
        <div className="input-footer"><GenerateButton disabled={!ready} onClick={submit} /></div>
      </div>
    </section>
  )
}
