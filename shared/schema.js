// JSON schema for structured outputs, derived from the same field lists the
// validator uses so the two cannot drift. Only the Worker imports this.
//
// The API cannot express "exactly 3" (minItems accepts only 0 or 1), so counts
// stay with the prompt and validatePersonas.
import { VERDICTS } from './check.js'
import { CHOICES, COMMON, FIELDS, LISTS } from './personas.js'

const string = { type: 'string' }
const list = { type: 'array', items: string, minItems: 1 }

export function responseSchema(kind, hasImage = false) {
  const properties = { name: string, age: { type: 'integer' } }
  for (const key of [...COMMON, ...FIELDS[kind]]) {
    if (key !== 'messagingHook') properties[key] = CHOICES[key] ? { type: 'string', enum: CHOICES[key] } : string
  }
  for (const key of LISTS[kind]) properties[key] = list
  properties.messagingHook = string
  properties.interviewQuestions = list
  // The Worker knows whether an image came with the request, so the key is
  // either demanded or impossible.
  if (hasImage) properties.imageReaction = string
  const required = Object.keys(properties)
  // A URL is only a line in the message text, so this one stays optional. The
  // model cannot go back to a skipped optional key, hence last.
  if (kind === 'deploy') properties.urlReaction = string
  return {
    type: 'object',
    properties: { personas: { type: 'array', minItems: 1, items: { type: 'object', properties, required, additionalProperties: false } } },
    required: ['personas'],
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
