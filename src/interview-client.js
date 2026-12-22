import { ANSWER_LIMIT, MAX_QUESTIONS, QUESTION_LIMIT } from '../shared/interview.js'
import { TEXT_LIMIT } from '../shared/personas.js'
import { isEventStream, readEvents } from '../shared/sse.js'
import { apiUrl, callWorker, rateLimitError } from './persona-client.js'

const NOT_YET = 'Interviews are not available yet. Please try again later.'
const UNAVAILABLE = 'This person could not answer just now. Please try again shortly.'
const LOST = 'The connection was lost part-way through the answer. Please try again.'

function failure(status) {
  if (status === 404) return new Error(NOT_YET)
  if (status === 422) return new Error('The AI declined to answer that. Try asking it another way.')
  if (status === 400 || status === 413) return new Error('That question could not be sent. Please reword it and try again.')
  if (status === 504) return new Error('The answer took too long. Please try again.')
  return new Error(UNAVAILABLE)
}

async function readAnswer(response, onText) {
  if (response.status === 429) throw rateLimitError(response)
  if (!response.ok) throw failure(response.status)
  if (!isEventStream(response.headers.get('Content-Type'))) throw new Error(UNAVAILABLE)
  let answer = ''
  for await (const { event, data } of readEvents(response.body)) {
    if (event === 'text' && typeof data.text === 'string') {
      answer += data.text
      onText?.(answer)
    } else if (event === 'error') throw failure(data.status)
    else if (event === 'done') {
      if (!answer.trim()) throw new Error(UNAVAILABLE)
      return answer.trim().slice(0, ANSWER_LIMIT)
    }
  }
  throw new Error(LOST)
}

// A Worker from before interviews answers the browser's preflight with a 404,
// which reaches this code only as a failed connection. A plain GET needs no
// preflight, so its status can be read.
async function lacksInterviews(signal) {
  try {
    const response = await fetch(apiUrl('/interview'), { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal })
    return response.status === 404
  } catch { return false }
}

// `onText` receives the whole answer so far, not the newest piece.
export async function askPersona({ kind, persona, description = '', history = [], question }, signal, { onText } = {}) {
  const asked = question?.trim() ?? ''
  if (!asked || asked.length > QUESTION_LIMIT) throw new Error(`Ask a question of up to ${QUESTION_LIMIT} characters.`)
  if (history.length >= MAX_QUESTIONS) throw new Error(`That was the last of ${MAX_QUESTIONS} questions for this person.`)
  const body = {
    tool: kind, persona, description: description.trim().slice(0, TEXT_LIMIT), question: asked,
    history: history.map(entry => ({ question: entry.question, answer: entry.answer })),
  }
  try {
    return await callWorker('/interview', body, { signal, stream: true, lost: LOST, read: response => readAnswer(response, onText) })
  } catch (error) {
    if (error.offline && await lacksInterviews(signal)) throw new Error(NOT_YET)
    throw error
  }
}
