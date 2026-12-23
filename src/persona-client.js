import { cleanUrl, GOALS, IMAGE_LIMIT, parsePersonas, seenOf, sketchOf, TEXT_LIMIT, validatePersona } from '../shared/personas.js'
import { isEventStream, readEvents } from '../shared/sse.js'

const API_URL = import.meta.env.VITE_API_URL || 'https://prismapi.arshamchabok.workers.dev'
const TIME_LIMIT = 90000

// Seconds until a retry is worthwhile, or undefined when the header is missing
// or unreadable (an older Worker does not expose it to the browser).
export function parseRetryAfter(value, now = Date.now()) {
  if (!value?.trim()) return undefined
  const seconds = /^\d+$/.test(value.trim()) ? Number(value) : Math.ceil((Date.parse(value) - now) / 1000)
  return seconds > 0 ? Math.min(seconds, 600) : undefined
}

export function rateLimitError(retryAfter) {
  const error = new Error('Too many requests. Please wait a minute and try again.')
  if (retryAfter) error.retryAfter = retryAfter
  return error
}

const SPENT = {
  month: 'Prism has used up this month’s AI allowance. It resets on the first of the month (UTC).',
  visitor: 'You have used your AI allowance for today. It resets at 00:00 UTC, so please come back then.',
}

// A spending allowance has run out. A short retry cannot help, so this
// carries the reset time instead of `retryAfter`. Null for any other failure.
export function dailyLimitError(details) {
  if (details?.code !== 'daily_limit') return null
  const error = new Error(Object.hasOwn(SPENT, details.scope ?? '') ? SPENT[details.scope] : 'Prism has used up today’s AI allowance. It resets at 00:00 UTC, so please come back then.')
  error.dailyLimit = true
  const resetAt = new Date(details.resetAt)
  if (!Number.isNaN(resetAt.getTime())) error.resetAt = resetAt
  return error
}

const apiUrl = path => path === '/' ? API_URL : new URL(path, API_URL).href

// An older Worker answers the browser's preflight for a new endpoint with a 404,
// which reaches this code only as a failed connection. A plain GET needs no
// preflight, so its status can be read.
async function lacksEndpoint(path, signal) {
  try {
    const response = await fetch(apiUrl(path), { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal })
    return response.status === 404
  } catch { return false }
}

// One request to the Worker with the shared time limit and cancellation, which
// both keep applying while `read` consumes the body. `lost` is what to say if
// the connection drops after the reply has begun, and `notYet` what to say if
// the Worker is older than the feature.
export async function callWorker(path, body, { signal, stream, lost, notYet, read }) {
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal?.addEventListener('abort', abort, { once: true })
  if (signal?.aborted) controller.abort()
  let timedOut = false
  const timer = setTimeout(() => { timedOut = true; controller.abort() }, TIME_LIMIT)
  try {
    let response
    try {
      response = await fetch(apiUrl(path), {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...(stream ? { Accept: 'text/event-stream' } : {}) },
        credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: controller.signal,
        body: JSON.stringify(body),
      })
    } catch (error) {
      if (!(error instanceof TypeError)) throw error
      if (notYet && await lacksEndpoint(path, controller.signal)) throw new Error(notYet)
      throw new Error('Could not connect. Check your connection and try again.')
    }
    if (notYet && response.status === 404) throw new Error(notYet)
    if (response.status === 429) throw rateLimitError(parseRetryAfter(response.headers.get('Retry-After')))
    if (response.status === 503) {
      const spent = dailyLimitError(await response.json().then(body => body?.error, () => null))
      if (spent) throw spent
    }
    try { return await read(response) }
    catch (error) {
      // What fetch reports when a body stops arriving part-way.
      if (error instanceof TypeError) throw new Error(lost)
      // Not the Worker's JSON: a sign-in page or a proxy answered instead.
      if (error instanceof SyntaxError) throw new Error('The reply could not be read. Check your connection and try again.')
      throw error
    }
  } catch (error) {
    // Whatever cancelling interrupted, the caller sees a cancellation.
    if (signal?.aborted) throw error.name === 'AbortError' ? error : new DOMException('Cancelled.', 'AbortError')
    if (timedOut) throw new Error('Generation took too long. Please try again.')
    throw error
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
  }
}

function failure(status) {
  if (status === 413) return new Error('This image is too large. Please choose a smaller image.')
  if (status === 400) return new Error('The request could not be processed. Check what you entered, then try again.')
  if (status === 422) return new Error('The AI declined to write profiles for this description. Please reword it and try again.')
  if (status === 504) return new Error('Generation took too long. Please try again.')
  return new Error('Persona generation is temporarily unavailable. Please try again shortly.')
}

// Why a linked page could not be used. Nothing has been spent at this point.
const UNREADABLE_PAGE = {
  address: 'That link does not point to a public web page. Check it, or remove it.',
  unreachable: 'That page did not open. Check the link, or remove it and describe the product instead.',
  refused: 'That site does not let Prism read it. Remove the link and describe the product instead.',
  'not-a-page': 'That link opens a file, not a web page. Try the product or pricing page instead.',
  empty: 'That page has almost no text Prism can read. Try another page of the site, or remove the link.',
}
const pageError = details => details?.code === 'page'
  ? new Error(Object.hasOwn(UNREADABLE_PAGE, details.reason ?? '') ? UNREADABLE_PAGE[details.reason] : UNREADABLE_PAGE.unreachable)
  : null

const LOST = 'The connection was lost before the profiles were finished. Please try again.'

async function readPersonas(response, kind, { onPersona, onSketch, onSeen }) {
  if (!response.ok) throw (response.status === 400 && pageError(await response.json().then(body => body?.error, () => null))) || failure(response.status)
  if (!isEventStream(response.headers.get('Content-Type'))) {
    const reply = await response.json()
    const personas = parsePersonas(reply, kind)
    if (seenOf(reply.seen)) onSeen?.(seenOf(reply.seen))
    personas.forEach((persona, index) => onPersona?.(persona, index))
    return personas
  }
  const personas = []
  try { return await collectPersonas(response.body, personas, kind, { onPersona, onSketch, onSeen }) }
  catch (error) {
    // All three are here and checked, so losing the goodbye changes nothing.
    if (personas.length === 3) return personas
    throw error
  }
}

async function collectPersonas(body, personas, kind, { onPersona, onSketch, onSeen }) {
  for await (const { event, data } of readEvents(body)) {
    if (event === 'seen') {
      if (seenOf(data.text)) onSeen?.(seenOf(data.text))
    } else if (event === 'sketch') {
      const sketch = sketchOf(data.name, data.jobTitle)
      if (sketch && data.index === personas.length) onSketch?.(data.index, sketch)
    } else if (event === 'persona') {
      if (data.index !== personas.length) throw new Error('The AI returned incomplete profiles. Please try again.')
      const persona = validatePersona(data.persona, kind)
      personas.push(persona)
      onPersona?.(persona, data.index)
    } else if (event === 'error') throw dailyLimitError(data) ?? failure(data.status)
    else if (event === 'done') {
      if (personas.length !== 3) throw new Error('The AI returned incomplete profiles. Please try again.')
      return personas
    }
  }
  throw new Error(LOST)
}

// `onSeen(text)` says what was read from an image or page, before any profile.
// `onSketch(index, { name, jobTitle })` is called as soon as a profile has both,
// then `onPersona(persona, index)` once the whole of it is finished. The
// promise can still reject after that, if the rest never arrives.
export async function requestPersonas(kind, description, extra, signal, watch = {}) {
  const input = description.trim()
  const hasImage = ['fashion', 'plate'].includes(kind) && extra
  const url = kind === 'deploy' && extra ? cleanUrl(extra) : ''
  if (input.length > TEXT_LIMIT || (!hasImage && !url && input.length < (kind === 'main' ? 10 : 5))) throw new Error('Please add a short description (up to 800 characters).')
  let content = `Product or brand description: ${input}`
  if (kind === 'fitness' && extra) {
    if (!GOALS.includes(extra)) throw new Error('Choose one of the listed fitness goals.')
    content += `\nFocus goal: ${extra}`
  }
  if (hasImage) {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(extra.mediaType) || typeof extra.base64 !== 'string' || extra.base64.length > Math.ceil(IMAGE_LIMIT / 3) * 4) throw new Error('Choose a JPEG, PNG, or WebP image under 4 MB.')
    content = [{ type: 'image', source: { type: 'base64', media_type: extra.mediaType, data: extra.base64 } }, { type: 'text', text: content }]
  }
  // The browser names a tool; the Worker owns the model, the prompt and the
  // token ceiling, so none of them can be changed from here.
  return callWorker('/', { tool: kind, messages: [{ role: 'user', content }], ...(url ? { url } : {}) }, {
    signal, stream: Boolean(watch.onPersona || watch.onSketch), lost: LOST,
    read: response => readPersonas(response, kind, watch),
  })
}
