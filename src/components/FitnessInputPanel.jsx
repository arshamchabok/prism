import { GOALS } from '../../shared/personas.js'
import PromptField from './PromptField.jsx'
import GenerateButton from './GenerateButton.jsx'

export default function FitnessInputPanel({ value, onChange, goalType, onGoalTypeChange, onGenerate }) {
  const canGenerate = value.trim().length >= 5

  const handleSubmit = () => {
    if (canGenerate) {
      onGenerate(value.trim(), goalType)
    }
  }

  return (
    <section className="input-section">
      <div className="input-card">
        <div className="fitness-goal-row" role="group" aria-label="What your members want (optional)">
          <span className="fitness-goal-label">Members want (optional):</span>
          {GOALS.map(g => (
            <button
              key={g}
              type="button"
              aria-pressed={goalType === g}
              className={`fitness-goal-pill${goalType === g ? ' active' : ''}`}
              onClick={() => onGoalTypeChange(goalType === g ? null : g)}
            >
              {g}
            </button>
          ))}
        </div>

        <PromptField
          id="fitness-description"
          label="Gym or wellness brand description"
          value={value}
          onChange={onChange}
          onSubmit={handleSubmit}
          placeholder='Describe your gym or wellness brand… e.g. "A boutique HIIT studio offering 45-minute group classes for busy professionals who want results without a 2-hour gym commitment"'
        />

        <div className="input-footer"><GenerateButton disabled={!canGenerate} onClick={handleSubmit} /></div>
      </div>
    </section>
  )
}
