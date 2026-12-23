import { NOTES_LIMIT, NOTES_MINIMUM, validateCheck } from '../shared/check.js'
import { callWorker } from './persona-client.js'

const NOT_YET = 'Reality checks are not available yet. Please try again later.'

function failure(status) {
  if (status === 422) return new Error('The AI declined to read these notes. Try removing anything sensitive.')
  if (status === 400 || status === 413) return new Error('These notes could not be sent. Please shorten them and try again.')
  if (status === 504) return new Error('The check took too long. Please try again.')
  return new Error('The check could not be finished just now. Please try again shortly.')
}

// Compares a profile with notes from a real interview. Quotes are looked up in
// the notes again here, so nothing is shown as said that was not written down.
export async function checkPersona({ kind, persona, notes }, signal) {
  const text = notes?.trim() ?? ''
  if (text.length < NOTES_MINIMUM) throw new Error('Paste a few sentences from a real conversation first.')
  if (text.length > NOTES_LIMIT) throw new Error(`Keep the notes under ${NOTES_LIMIT} characters.`)
  return callWorker('/check', { tool: kind, persona, notes: text }, {
    signal, notYet: NOT_YET, lost: 'The connection was lost before the check was finished. Please try again.',
    async read(response) {
      if (!response.ok) throw failure(response.status)
      return validateCheck(await response.json(), text)
    },
  })
}
