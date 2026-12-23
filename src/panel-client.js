import { QUESTION_LIMIT } from '../shared/interview.js'
import { MAX_PANEL_QUESTIONS, PANEL_ANSWER_LIMIT } from '../shared/panel.js'
import { CONTEXT_LIMIT } from '../shared/personas.js'
import { isEventStream, readEvents } from '../shared/sse.js'
import { callWorker, dailyLimitError, rateLimitError } from './persona-client.js'

const NOT_YET = 'Group interviews are not available yet. Please try again later.'
const UNAVAILABLE = 'Nobody could answer just now. Please try again shortly.'
const LOST = 'The connection was lost before anyone finished answering. Please try again.'

function failure(status, retryAfter) {
  if (status === 429) return rateLimitError(retryAfter)
  if (status === 422) return new Error('The AI declined to answer that. Try asking it another way.')
  if (status === 400 || status === 413) return new Error('That question could not be sent. Please reword it and try again.')
  if (status === 504) return new Error('The answers took too long. Please try again.')
  return new Error(UNAVAILABLE)
}

async function readPanel(response, signal, onText) {
  if (!response.ok) throw failure(response.status)
  if (!isEventStream(response.headers.get('Content-Type'))) throw new Error(UNAVAILABLE)
  const texts = ['', '', '']
  const answers = [null, null, null]
  const known = index => Number.isInteger(index) && index >= 0 && index < 3
  const usable = () => answers.some(answer => answer !== null)
  try {
    for await (const { event, data } of readEvents(response.body)) {
      if (event === 'text' && known(data.index) && typeof data.text === 'string') {
        texts[data.index] += data.text
        onText?.(data.index, texts[data.index])
      } else if (event === 'answered' && known(data.index)) {
        answers[data.index] = texts[data.index].trim().slice(0, PANEL_ANSWER_LIMIT) || null
      } else if (event === 'error') throw dailyLimitError(data) ?? failure(data.status, data.retryAfter)
      else if (event === 'done') {
        if (!usable()) throw new Error(UNAVAILABLE)
        return answers
      }
    }
    if (usable()) return answers
  } catch (error) {
    // Whoever finished before the connection dropped or time ran out still
    // counts, but someone who cancelled wants none of it.
    if (signal?.aborted || !usable()) throw error
    return answers
  }
  throw new Error(LOST)
}

const trio = list => list?.map(item => item ?? null) ?? null

// Asks all three at once. With `answers` they react to what was just said.
// `onText` receives an index and that person's whole reply so far.
export async function askPanel({ kind, personas, description = '', history = [], question, answers }, signal, { onText } = {}) {
  const asked = question?.trim() ?? ''
  if (!asked || asked.length > QUESTION_LIMIT) throw new Error(`Ask a question of up to ${QUESTION_LIMIT} characters.`)
  if (history.length >= MAX_PANEL_QUESTIONS) throw new Error(`That was the last of ${MAX_PANEL_QUESTIONS} questions for this group.`)
  const body = {
    tool: kind, personas, description: description.trim().slice(0, CONTEXT_LIMIT), question: asked,
    history: history.map(entry => ({ question: entry.question, answers: trio(entry.answers), reactions: trio(entry.reactions) })),
    ...(answers ? { answers: trio(answers) } : {}),
  }
  return callWorker('/panel', body, { signal, stream: true, lost: LOST, notYet: NOT_YET, read: response => readPanel(response, signal, onText) })
}
