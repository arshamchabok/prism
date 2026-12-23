import { hasOnly, PERSONA_LIMIT, within } from './interview.js'
import { validatePersona } from './personas.js'

export const NOTES_LIMIT = 6000
export const NOTES_MINIMUM = 20
export const MAX_FINDINGS = 8
export const VERDICTS = ['supported', 'contradicted', 'untested']
const UNPROVEN = 'No matching words turned up in your notes, so this is still untested.'

// Returns a clean copy built only from checked fields, or throws.
export function validateCheckRequest(body) {
  if (!hasOnly(body, ['tool', 'persona', 'notes']) || typeof body.tool !== 'string') throw new Error('Invalid check.')
  if (!within(body.notes, NOTES_LIMIT) || body.notes.trim().length < NOTES_MINIMUM) throw new Error('Invalid notes.')
  const persona = validatePersona(body.persona, body.tool)
  if (JSON.stringify(persona).length > PERSONA_LIMIT) throw new Error('Invalid profile.')
  return { persona, notes: body.notes.trim() }
}

const SAME = { '‘': "'", '’': "'", '“': '"', '”': '"', '–': '-', '—': '-' }
const WORD = /[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{N}]/u

// Flattens case, curly punctuation and runs of whitespace, remembering where
// each remaining character came from.
function flatten(text) {
  let flat = ''
  const from = []
  for (let i = 0; i < text.length; i++) {
    const char = /\s/.test(text[i]) ? ' ' : (SAME[text[i]] ?? text[i]).toLowerCase()
    if (char === ' ' && flat.endsWith(' ')) continue
    for (const unit of char) { flat += unit; for (let n = 0; n < unit.length; n++) from.push(i) }
  }
  return { flat, from }
}

// The passage of `notes` that `quote` repeats, exactly as the visitor typed it,
// or '' if it is not there. Differences in case, line breaks and curly quotes
// are forgiven in the search but never shown.
export function findQuote(quote, notes) {
  if (typeof quote !== 'string') return ''
  const wanted = flatten(quote).flat.trim().replace(/^["']+|["']+$/g, '').trim()
  if (wanted.length < 3) return ''
  const { flat, from } = flatten(notes)
  for (let at = flat.indexOf(wanted); at !== -1; at = flat.indexOf(wanted, at + 1)) {
    const end = at + wanted.length
    // "art" is not a quote from "start".
    const splits = (left, right) => left && right && WORD.test(left) && WORD.test(right)
    if (splits(flat[at - 1], flat[at]) || splits(flat[end - 1], flat[end])) continue
    return notes.slice(from[at], from[end - 1] + 1)
  }
  return ''
}

// Cleans the model's reply. A verdict stands only on words that are really in
// the notes, whatever the model says it read.
export function validateCheck(value, notes) {
  if (!Array.isArray(value?.findings) || !value.findings.length || !Array.isArray(value.nextQuestions)) throw new Error('The check came back incomplete.')
  // One malformed finding is left out rather than costing the reader the rest.
  const findings = value.findings.flatMap(finding => {
    const verdict = VERDICTS.find(item => item === String(finding?.verdict).toLowerCase())
    if (!verdict || !within(finding.claim, 500) || typeof finding.note !== 'string' || finding.note.length > 1000) return []
    const claim = finding.claim.trim()
    const note = finding.note.trim()
    if (verdict === 'untested') return [{ claim, verdict, quote: '', note }]
    const quote = findQuote(finding.quote, notes)
    return [quote ? { claim, verdict, quote, note } : { claim, verdict: 'untested', quote: '', note: UNPROVEN }]
  }).slice(0, MAX_FINDINGS)
  if (!findings.length) throw new Error('The check came back incomplete.')
  const nextQuestions = value.nextQuestions.slice(0, 3)
  if (nextQuestions.length !== 3 || !nextQuestions.every(item => within(item, 500))) throw new Error('The check came back incomplete.')
  return { findings, nextQuestions: nextQuestions.map(item => item.trim()) }
}
