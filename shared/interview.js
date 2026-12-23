import { CONTEXT_LIMIT, validatePersona } from './personas.js'

export const MAX_QUESTIONS = 8
export const QUESTION_LIMIT = 300
export const ANSWER_LIMIT = 2000
// A generated profile runs to about 2,000 characters. The validator's own
// per-field limit would let a hand-made one reach twenty times that.
export const PERSONA_LIMIT = 6000

export const hasOnly = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(key => keys.includes(key))
export const within = (value, limit) => typeof value === 'string' && value.trim().length > 0 && value.length <= limit

// Returns a clean copy built only from checked fields, or throws.
export function validateInterview(body) {
  if (!hasOnly(body, ['tool', 'persona', 'description', 'history', 'question'])) throw new Error('Invalid interview.')
  const { tool, description, history, question } = body
  if (typeof tool !== 'string' || typeof description !== 'string' || description.length > CONTEXT_LIMIT) throw new Error('Invalid interview.')
  if (!within(question, QUESTION_LIMIT)) throw new Error('Invalid question.')
  if (!Array.isArray(history) || history.length >= MAX_QUESTIONS) throw new Error('Too many questions.')
  for (const entry of history) {
    if (!hasOnly(entry, ['question', 'answer']) || !within(entry.question, QUESTION_LIMIT) || !within(entry.answer, ANSWER_LIMIT)) throw new Error('Invalid history.')
  }
  const persona = validatePersona(body.persona, tool)
  if (JSON.stringify(persona).length > PERSONA_LIMIT) throw new Error('Invalid profile.')
  return {
    tool, persona, description: description.trim(), question: question.trim(),
    history: history.map(entry => ({ question: entry.question.trim(), answer: entry.answer.trim() })),
  }
}
