import { INTERVIEW_MAX_TOKENS, INTERVIEW_PROMPT, MAX_TOKENS, PROMPTS } from './shared/prompts.js'
import { IMAGE_LIMIT, parsePersonas, validatePersona } from './shared/personas.js'
import { validateInterview } from './shared/interview.js'
import { createItemScanner, isEventStream, readEvents, sseEvent } from './shared/sse.js'
import { responseSchema } from './shared/schema.js'

const MAX_BODY = 6 * 1024 * 1024
const MAX_INTERVIEW_BODY = 64 * 1024
const productionOrigin = 'https://arshamchabok.github.io'

// Sonnet 5 is the current generation of the tier this app already used: same
// class of output, lower per-token price than sonnet-4-5.
const MODEL = 'claude-sonnet-5'
// A few sentences in character is well within the smallest current model, at a
// twentieth of the price per token.
const INTERVIEW_MODEL = 'claude-haiku-5-5'

// Cost controls, in the order they matter here:
// - thinking off: this is structured writing, not reasoning, and thinking
//   tokens bill at output rates.
// - effort medium: enough for a creative brief, less spend than the default.
// - cache_control: a prompt read again inside 5 minutes bills at ~10%. Sonnet 5
//   only caches prefixes of 1,024 tokens or more and silently ignores shorter
//   ones, so this pays off only on prompts that reach that length.
// - structured output: the reply is held to the persona schema, so a paid
//   generation is not lost to a missing key or broken JSON.
// - per-tool max_tokens: a truncated response is billed and then lost, so the cap
//   leaves headroom while still bounding a runaway reply.
const TUNING = {
  thinking: { type: 'disabled' },
  output_config: { effort: 'medium' },
}

// The browser gives up at 90 seconds; both attempts share this deadline.
const UPSTREAM_TIMEOUT = 80000
const RETRY_AFTER = 60
const HEARTBEAT = 1000

async function readBody(request, limit = MAX_BODY) {
  if (Number(request.headers.get('Content-Length')) > limit) throw new RangeError()
  const reader = request.body?.getReader()
  if (!reader) throw new Error()
  const chunks = []
  let size = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) { await reader.cancel(); throw new RangeError() }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length }
  return JSON.parse(new TextDecoder().decode(bytes))
}

export function validateRequest(body) {
  if (!body || typeof body !== 'object' || Object.keys(body).some(key => !['tool', 'messages'].includes(key))) throw new Error()
  const kind = body.tool
  if (typeof kind !== 'string' || !Object.hasOwn(PROMPTS, kind)) throw new Error()
  if (!Array.isArray(body.messages) || body.messages.length !== 1 || body.messages[0]?.role !== 'user') throw new Error()
  const validText = value => typeof value === 'string' && value.trim().length >= 5 && value.length <= 4000
  let content = body.messages[0].content
  const hasImage = Array.isArray(content)
  if (typeof content === 'string') {
    if (!validText(content)) throw new Error()
  } else {
    if (!['fashion', 'plate'].includes(kind) || !Array.isArray(content) || content.length !== 2) throw new Error()
    const image = content.find(block => block?.type === 'image')?.source
    const text = content.find(block => block?.type === 'text')?.text
    if (!image || image.type !== 'base64' || !['image/jpeg', 'image/png', 'image/webp'].includes(image.media_type) || typeof image.data !== 'string' || !image.data.length || image.data.length > Math.ceil(IMAGE_LIMIT / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(image.data) || image.data.length % 4 !== 0 || !validText(text)) throw new Error()
    const prefix = atob(image.data.slice(0, 32))
    const matches = image.media_type === 'image/jpeg' ? prefix.startsWith('\xff\xd8\xff') : image.media_type === 'image/png' ? prefix.startsWith('\x89PNG\r\n\x1a\n') : prefix.startsWith('RIFF') && prefix.slice(8, 12) === 'WEBP'
    if (!matches) throw new Error()
    content = [{ type: 'image', source: { type: 'base64', media_type: image.media_type, data: image.data } }, { type: 'text', text }]
  }
  const payload = {
    model: MODEL,
    max_tokens: MAX_TOKENS[kind],
    ...TUNING,
    output_config: { ...TUNING.output_config, format: { type: 'json_schema', schema: responseSchema(kind, hasImage) } },
    system: [{ type: 'text', text: PROMPTS[kind], cache_control: { type: 'ephemeral' } }],
    messages: [{ role: 'user', content }],
  }
  return { kind, hasImage, payload }
}

export function interviewPayload(body) {
  const { persona, description, history, question } = validateInterview(body)
  return {
    model: INTERVIEW_MODEL,
    max_tokens: INTERVIEW_MAX_TOKENS,
    thinking: { type: 'disabled' },
    output_config: { effort: 'low' },
    system: [{ type: 'text', text: INTERVIEW_PROMPT }],
    messages: [{ role: 'user', content: JSON.stringify({ persona, description, history, question }) }],
  }
}

// Which optional field a 400 is about, if any. Anthropic gives every rejected
// request the same error type, so the message is the only thing to go on. An
// unrecognised message means no retry: resending a bad image, or a request from
// an account without credit, only fails again.
function rejectedTuning(message) {
  if (/schema|grammar|output_config\.format|structured output/i.test(message)) return 'format'
  if (/thinking|effort|output_config|cache_control/i.test(message)) return 'all'
  return null
}

function withoutTuning(payload, rejected) {
  const { thinking, output_config, ...plain } = payload
  if (rejected === 'format') return { ...plain, thinking, output_config: { effort: output_config.effort } }
  // Sonnet 5 thinks by default once the field is gone, and thinking counts
  // against max_tokens, so leave it room.
  return { ...plain, max_tokens: plain.max_tokens * 2, system: plain.system[0].text }
}

async function readError(response) {
  try { return (await response.json())?.error ?? {} } catch { return {} }
}

// The tuning fields are optional by design: if the account or model rejects
// one, the generation still completes without it. There is at most one retry,
// and only after a 400, which is refused before any tokens are written.
async function callAnthropic(payload, key, cancelled) {
  const signal = AbortSignal.any([AbortSignal.timeout(UPSTREAM_TIMEOUT), cancelled])
  const send = body => fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify(body),
  })
  let response = await send(payload)
  let error = response.ok ? null : await readError(response)
  const rejected = response.status === 400 && rejectedTuning(String(error.message ?? ''))
  if (rejected) {
    response = await send(withoutTuning(payload, rejected))
    error = response.ok ? null : await readError(response)
  }
  return { response, error }
}

function retryAfter(response) {
  const seconds = Math.ceil(Number(response.headers.get('Retry-After')))
  return String(seconds > 0 ? Math.min(seconds, 600) : RETRY_AFTER)
}

// Reads Anthropic's events, hands text to `onText`, and returns the stop reason.
async function readText(body, onText, onPing) {
  let stopReason = null
  for await (const { data } of readEvents(body)) {
    if (data.type === 'content_block_delta' && data.delta?.type === 'text_delta') onText(data.delta.text)
    else if (data.type === 'message_delta') stopReason = data.delta?.stop_reason ?? stopReason
    else if (data.type === 'ping') onPing()
    else if (data.type === 'error') throw Object.assign(new Error(), { status: data.error?.type === 'overloaded_error' ? 503 : 502 })
    else if (data.type === 'message_stop') return stopReason
  }
  throw new Error('Stream ended early.')
}

const REFUSED = () => Object.assign(new Error(), { status: 422 })

async function streamPersonas(body, kind, send, ping) {
  const scan = createItemScanner()
  let count = 0
  let quietSince = Date.now()
  const stopReason = await readText(body, text => {
    // A departed visitor is only noticed when something is written to them, and
    // a profile takes seconds to finish. Without this the rest is paid for.
    if (Date.now() - quietSince >= HEARTBEAT) { ping(); quietSince = Date.now() }
    for (const item of scan(text)) {
      // Throwing on the first bad profile stops paying for the ones after it.
      if (count < 3) send('persona', { index: count, persona: validatePersona(item, kind) })
      count++
    }
  }, ping)
  if (stopReason === 'refusal') throw REFUSED()
  if (count < 3) throw new Error('Incomplete profiles.')
}

async function streamAnswer(body, send, ping) {
  let answered = false
  const stopReason = await readText(body, text => {
    if (!text) return
    answered = true
    send('text', { text })
  }, ping)
  if (stopReason === 'refusal') throw REFUSED()
  if (!answered) throw new Error('Empty answer.')
  // The cap is a cost limit, not an error: what was said still stands.
  if (stopReason === 'max_tokens') send('text', { text: '…' })
}

const FAILURES = {
  422: 'The AI declined this request.',
  503: 'Generation is temporarily unavailable.',
  504: 'Generation took too long. Please try again.',
}

// Runs `produce` against an open response. Once streaming has begun the HTTP
// status is spent, so every failure becomes one final error event.
function eventStream(produce, cancel, headers) {
  const encoder = new TextEncoder()
  let open = true
  return new Response(new ReadableStream({
    async start(controller) {
      const write = text => { if (open) controller.enqueue(encoder.encode(text)) }
      const send = (event, data) => write(sseEvent(event, data))
      const ping = () => write(': ping\n\n')
      try {
        ping()
        await produce(send, ping)
        send('done')
      } catch (error) {
        const status = error.status ?? (error.name === 'TimeoutError' ? 504 : 502)
        send('error', { status, message: FAILURES[status] ?? 'Generation could not finish. Please try again.' })
        cancel()
      }
      if (open) { open = false; controller.close() }
    },
    cancel() { open = false; cancel() },
  }), { headers: { ...headers, 'Content-Type': 'text/event-stream' } })
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || ''
    const allowed = new Set((env.ALLOWED_ORIGINS || productionOrigin).split(',').map(value => value.trim()))
    const headers = {
      'Content-Type': 'application/json', 'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Vary': 'Origin',
      ...(allowed.has(origin) ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Expose-Headers': 'Retry-After' } : {}),
    }
    const json = (status, message, extra = {}) => new Response(JSON.stringify({ error: { message } }), { status, headers: { ...headers, ...extra } })
    const path = new URL(request.url).pathname
    if (!['/', '/interview'].includes(path)) return json(404, 'Not found.')
    if (!allowed.has(origin)) return json(403, 'Origin not allowed.')
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...headers, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '600' } })
    if (request.method !== 'POST') return json(405, 'Method not allowed.', { Allow: 'POST, OPTIONS' })
    if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return json(415, 'Use application/json.')
    const interview = path === '/interview'
    const streaming = (request.headers.get('Accept') || '').split(',').some(isEventStream)
    if (interview && !streaming) return json(406, 'Request text/event-stream.')
    // CORS is not authentication; require abuse controls as well.
    const perIp = interview ? env.INTERVIEW_IP_LIMITER : env.PER_IP_LIMITER
    const overall = interview ? env.INTERVIEW_GLOBAL_LIMITER : env.GLOBAL_LIMITER
    if (!env.ANTHROPIC_API_KEY || !perIp || !overall) return json(503, 'Generation is temporarily unavailable.')
    try {
      const ip = request.headers.get('CF-Connecting-IP')
      if (!ip) return json(403, 'Request could not be verified.')
      const client = await perIp.limit({ key: ip })
      if (!client.success) return json(429, 'Please wait before trying again.', { 'Retry-After': String(RETRY_AFTER) })
      const global = await overall.limit({ key: interview ? 'interview' : 'generation' })
      if (!global.success) return json(429, 'Generation is busy. Please try again shortly.', { 'Retry-After': String(RETRY_AFTER) })
    } catch { return json(503, 'Generation is temporarily unavailable.') }
    let validated
    try {
      validated = interview
        ? { payload: interviewPayload(await readBody(request, MAX_INTERVIEW_BODY)) }
        : validateRequest(await readBody(request))
      if (streaming) validated.payload.stream = true
    }
    catch (error) { return json(error instanceof RangeError ? 413 : 400, 'Invalid generation request.') }
    // Fires when the visitor leaves, so an answer nobody will read stops being written.
    const abandoned = new AbortController()
    const abandon = () => abandoned.abort()
    if (request.signal?.aborted) abandon()
    request.signal?.addEventListener('abort', abandon, { once: true })
    try {
      const { response, error } = await callAnthropic(validated.payload, env.ANTHROPIC_API_KEY, abandoned.signal)
      if (!response.ok) {
        // A spent monthly budget also arrives as a 429, but waiting will not clear it.
        if (response.status === 429 && error.details?.error_code !== 'enforced_spend_limit_reached') return json(429, 'Generation is busy. Please try again shortly.', { 'Retry-After': retryAfter(response) })
        // Only an unusable image is the visitor's to fix.
        if (response.status === 400 && validated.hasImage && /image/i.test(String(error.message ?? ''))) return json(400, 'This image could not be read.')
        return json([429, 503, 529].includes(response.status) ? 503 : 502, 'Generation is temporarily unavailable.')
      }
      if (streaming) {
        return eventStream((send, ping) => interview
          ? streamAnswer(response.body, send, ping)
          : streamPersonas(response.body, validated.kind, send, ping), abandon, headers)
      }
      const data = await response.json()
      if (data?.stop_reason === 'refusal') return json(422, 'The AI declined to write profiles for this description.')
      const personas = parsePersonas(data, validated.kind)
      return new Response(JSON.stringify({ content: [{ type: 'text', text: JSON.stringify(personas) }], stop_reason: 'end_turn' }), { headers })
    } catch (error) {
      return json(error.name === 'TimeoutError' ? 504 : 502, 'Generation could not finish. Please try again.')
    }
  },
}
