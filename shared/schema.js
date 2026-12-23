// JSON schema for structured outputs, derived from the same field lists the
// validator uses so the two cannot drift. Only the Worker imports this.
//
// The API cannot express "exactly 3" (minItems accepts only 0 or 1), so counts
// stay with the prompt and validatePersonas.
import { VERDICTS } from './check.js'
import { CHOICES, COMMON, FIELDS, LISTS } from './personas.js'

const string = { type: 'string' }
const list = { type: 'array', items: string, minItems: 1 }

// `source` is what came with the description: 'image', 'page' or nothing.
export function responseSchema(kind, source) {
  const properties = { name: string, age: { type: 'integer' } }
  for (const key of [...COMMON, ...FIELDS[kind]]) {
    if (key !== 'messagingHook') properties[key] = CHOICES[key] ? { type: 'string', enum: CHOICES[key] } : string
  }
  // The Worker knows what came with the request, so a reaction to it is either
  // demanded or impossible. It comes before the lists: written last, it was
  // sometimes skipped with a filler word.
  if (source) properties[source === 'image' ? 'imageReaction' : 'urlReaction'] = string
  for (const key of LISTS[kind]) properties[key] = list
  properties.messagingHook = string
  properties.interviewQuestions = list
  const required = Object.keys(properties)
  return {
    type: 'object',
    // First, so the profiles are written from it and it can be shown early.
    properties: { ...(source ? { seen: string } : {}), personas: { type: 'array', minItems: 1, items: { type: 'object', properties, required, additionalProperties: false } } },
    required: [...(source ? ['seen'] : []), 'personas'],
    additionalProperties: false,
  }
}

const finding = { claim: string, verdict: { type: 'string', enum: VERDICTS }, quote: string, note: string }

export const CHECK_SCHEMA = {
  type: 'object',
  properties: {
    findings: { type: 'array', minItems: 1, items: { type: 'object', properties: finding, required: Object.keys(finding), additionalProperties: false } },
    nextQuestions: list,
  },
  required: ['findings', 'nextQuestions'],
  additionalProperties: false,
}
