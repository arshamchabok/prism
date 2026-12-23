import { hasOnly, PERSONA_LIMIT, QUESTION_LIMIT, within } from './interview.js'
import { CONTEXT_LIMIT, validatePersona } from './personas.js'

export const MAX_PANEL_QUESTIONS = 5
export const PANEL_ANSWER_LIMIT = 1200

// Three entries, each an answer or null for someone who failed to give one.
function replies(value) {
  if (!Array.isArray(value) || value.length !== 3 || !value.every(item => item === null || within(item, PANEL_ANSWER_LIMIT))) throw new Error('Invalid answers.')
  return value.map(item => item?.trim() ?? null)
}

// Returns a clean copy built only from checked fields, or throws.
export function validatePanel(body) {
  if (!hasOnly(body, ['tool', 'personas', 'description', 'history', 'question', 'answers'])) throw new Error('Invalid interview.')
  const { tool, description, history, question } = body
  if (typeof tool !== 'string' || typeof description !== 'string' || description.length > CONTEXT_LIMIT) throw new Error('Invalid interview.')
  if (!within(question, QUESTION_LIMIT)) throw new Error('Invalid question.')
  if (!Array.isArray(body.personas) || body.personas.length !== 3) throw new Error('Invalid profiles.')
  const personas = body.personas.map(value => {
    const persona = validatePersona(value, tool)
    if (JSON.stringify(persona).length > PERSONA_LIMIT) throw new Error('Invalid profile.')
    return persona
  })
  if (!Array.isArray(history) || history.length >= MAX_PANEL_QUESTIONS) throw new Error('Too many questions.')
  const past = history.map(entry => {
    if (!hasOnly(entry, ['question', 'answers', 'reactions']) || !within(entry.question, QUESTION_LIMIT)) throw new Error('Invalid history.')
    return { question: entry.question.trim(), answers: replies(entry.answers), reactions: entry.reactions == null ? null : replies(entry.reactions) }
  })
  const answers = body.answers == null ? null : replies(body.answers)
  if (answers?.every(answer => answer === null)) throw new Error('Nothing to react to.')
  return { personas, description: description.trim(), history: past, question: question.trim(), answers }
}

// What one of the three is told. The others appear as people in the room, by
// name and job only: nobody at the table has read their profile.
export function panelView({ personas, description, history, question, answers }, index) {
  const speaker = i => ({ name: personas[i].name, ...(i === index ? { you: true } : {}) })
  const said = list => list?.flatMap((text, i) => text === null ? [] : [{ ...speaker(i), said: text }]) ?? []
  return {
    persona: personas[index],
    others: personas.filter((_, i) => i !== index).map(({ name, jobTitle }) => ({ name, jobTitle })),
    description,
    history: history.map(entry => ({ question: entry.question, answers: said(entry.answers), reactions: said(entry.reactions) })),
    question,
    ...(answers ? { justSaid: said(answers) } : {}),
  }
}
