import { CHECK_PROMPT, INTERVIEW_PROMPT, PANEL_PROMPT, PROMPTS } from './shared/prompts.js'
import { resolveSettings, roomToThink } from './shared/models.js'
import { LimitError, openCharge } from './shared/budget.js'
import { validateCheck, validateCheckRequest } from './shared/check.js'
import { panelView, validatePanel } from './shared/panel.js'
import { cleanUrl, IMAGE_LIMIT, parseReply, seenOf, sketchOf, validatePersona, validatePersonas } from './shared/personas.js'
import { PageError, readPage } from './shared/page.js'
import { validateInterview } from './shared/interview.js'
import { createItemScanner, isEventStream, readEvents, sseEvent } from './shared/sse.js'
import { CHECK_SCHEMA, responseSchema } from './shared/schema.js'

const MAX_BODY = 6 * 1024 * 1024
const productionOrigin = 'https://arshamchabok.github.io'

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

// One Anthropic request. The settings decide how it is answered, and everything
// else about it is fixed here. `cache` marks the prompt for reuse, which pays
// off only when it reaches 1,024 tokens on Sonnet 5; shorter ones are ignored.
// `schema` holds the reply to a shape, so a paid one is not lost to a missing key.
function buildPayload({ model, thinking, effort, maxTokens, prompt }, { system, schema, content, cache }) {
  const config = { ...(effort ? { effort } : {}), ...(schema ? { format: { type: 'json_schema', schema } } : {}) }
  return {
    model,
    max_tokens: maxTokens,
    ...(thinking ? { thinking } : {}),
    ...(Object.keys(config).length ? { output_config: config } : {}),
    system: [{ type: 'text', text: prompt ?? system, ...(cache ? { cache_control: { type: 'ephemeral' } } : {}) }],
    messages: [{ role: 'user', content }],
  }
}

// Each builder below checks a body and turns it into requests. `overrides` is
// for the evals: see resolveSettings.
// `page` is what was read from body.url, once it has been.
export function validateRequest(body, overrides, page) {
  if (!body || typeof body !== 'object' || Object.keys(body).some(key => !['tool', 'messages', 'url'].includes(key))) throw new Error()
  const kind = body.tool
  if (typeof kind !== 'string' || !Object.hasOwn(PROMPTS, kind)) throw new Error()
  if (!Array.isArray(body.messages) || body.messages.length !== 1 || body.messages[0]?.role !== 'user') throw new Error()
  if (body.url !== undefined && (kind !== 'deploy' || typeof body.url !== 'string' || !body.url.trim())) throw new Error()
  const url = cleanUrl(body.url)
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
  // As JSON, so nothing on the page can pass for the end of it.
  if (page) content += `\nPage text, read from the link they gave: ${JSON.stringify(page)}`
  const source = hasImage ? 'image' : page ? 'page' : null
  const payload = buildPayload(resolveSettings('generation', overrides, kind), { system: PROMPTS[kind], schema: responseSchema(kind, source), content, cache: true })
  return { kind, hasImage, url, payload }
}

export function interviewPayload(body, overrides) {
  const { persona, description, history, question } = validateInterview(body)
  return buildPayload(resolveSettings('interview', overrides), { system: INTERVIEW_PROMPT, content: JSON.stringify({ persona, description, history, question }) })
}

// One request per person at the table, in the order the personas were sent.
export function panelPayloads(body, overrides) {
  const panel = validatePanel(body)
  const settings = resolveSettings('panel', overrides)
  return panel.personas.map((_, index) => buildPayload(settings, { system: PANEL_PROMPT, content: JSON.stringify(panelView(panel, index)) }))
}

export function checkPayload(body, overrides) {
  const { persona, notes } = validateCheckRequest(body)
  return buildPayload(resolveSettings('check', overrides), { system: CHECK_PROMPT, schema: CHECK_SCHEMA, content: JSON.stringify({ persona, notes }) })
}

// Which optional field a 400 is about, if any. Anthropic gives every rejected
// request the same error type, so the message is the only thing to go on. An
// unrecognised message means no retry: resending a bad image, or a request from
// an account without credit, only fails again.
function rejectedTuning(message, payload) {
  // Messages can go on to suggest another setting, so the first one named counts.
  const named = message.match(/schema|grammar|output_config\.format|structured output|thinking|effort|output_config|cache_control/i)?.[0].toLowerCase()
  if (!named) return null
  if (named === 'thinking') return payload.thinking ? 'thinking' : 'all'
  if (/schema|grammar|format|structured/.test(named)) return payload.output_config?.format ? 'format' : null
  return 'all'
}

function withoutTuning(payload, rejected) {
  const { thinking, output_config, ...plain } = payload
  if (rejected === 'format') return { ...plain, ...(thinking ? { thinking } : {}), output_config: { effort: output_config.effort } }
  // Current models think by default once the field is gone.
  const max_tokens = roomToThink(plain.max_tokens)
  if (rejected === 'thinking') return { ...plain, max_tokens, ...(output_config ? { output_config } : {}) }
  return { ...plain, max_tokens, system: plain.system[0].text }
}

async function readError(response) {
  try { return (await response.json())?.error ?? {} } catch { return {} }
}

// The tuning fields are optional by design: if the account or model rejects
// one, the generation still completes without it. There is at most one retry,
// and only after a 400, which is refused before any tokens are written.
async function callAnthropic(payload, key, cancelled, call) {
  const signal = AbortSignal.any([AbortSignal.timeout(UPSTREAM_TIMEOUT), cancelled])
  const send = body => fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify(body),
  })
  // Nothing is owed until something is sent, and an unknown cost is null.
  const begin = () => { call.cost = 0; cancelled.throwIfAborted(); call.cost = null }
  begin()
  let response = await send(payload)
  let error = response.ok ? null : await readError(response)
  const rejected = response.status === 400 && rejectedTuning(String(error.message ?? ''), payload)
  if (rejected) {
    const plain = withoutTuning(payload, rejected)
    call.cost = 0
    await call.cover(plain)
    begin()
    response = await send(plain)
    error = response.ok ? null : await readError(response)
  }
  // Turned away at the door, so nothing was written and nothing is owed. Other
  // server errors might come after work was done; those keep their reservation.
  if (response.status >= 400 && response.status < 500 || response.status === 529) call.cost = 0
  return { response, error }
}

// The status a visitor should get for a failed Anthropic response.
function outwardStatus(response, error) {
  // A spent monthly budget also arrives as a 429, but waiting will not clear it.
  if (response.status === 429 && error.details?.error_code !== 'enforced_spend_limit_reached') return 429
  return [429, 503, 529].includes(response.status) ? 503 : 502
}

function retryAfter(response) {
  const seconds = Math.ceil(Number(response.headers.get('Retry-After')))
  return String(seconds > 0 ? Math.min(seconds, 600) : RETRY_AFTER)
}

// Reads Anthropic's events, hands text to `onText`, and returns the stop reason.
// Usage arrives in two parts and is final only when the message is.
async function readText(body, call, onText) {
  let stopReason = null
  let usage = {}
  let counted = false
  for await (const { data } of readEvents(body)) {
    if (data.type === 'content_block_delta' && data.delta?.type === 'text_delta') onText(data.delta.text)
    else if (data.type === 'message_start') { usage = { ...data.message?.usage }; call.begun(usage) }
    else if (data.type === 'message_delta') {
      stopReason = data.delta?.stop_reason ?? stopReason
      usage = { ...usage, ...data.usage }
      counted ||= Number.isFinite(data.usage?.output_tokens)
    }
    else if (data.type === 'error') throw Object.assign(new Error(), { status: data.error?.type === 'overloaded_error' ? 503 : 502 })
    else if (data.type === 'message_stop') { if (counted) call.bill(usage); return stopReason }
  }
  throw new Error('Stream ended early.')
}

const REFUSED = () => Object.assign(new Error(), { status: 422 })

async function streamPersonas(body, call, kind, send) {
  let count = 0
  let glimpse = {}
  const scan = createItemScanner({
    onHead(head) {
      const seen = seenOf(head.seen)
      if (seen) send('seen', { text: seen })
    },
    onField(key, value, index) {
      if (index > 2 || !['name', 'jobTitle'].includes(key) || Object.hasOwn(glimpse, key)) return
      glimpse[key] = value
      const sketch = sketchOf(glimpse.name, glimpse.jobTitle)
      if (sketch) send('sketch', { index, ...sketch })
    },
    onItem(item, index) {
      // Throwing on the first bad profile stops paying for the ones after it.
      if (index < 3) send('persona', { index, persona: validatePersona(item, kind) })
      count++
      glimpse = {}
    },
  })
  let stopReason
  try { stopReason = await readText(body, call, scan) }
  catch (error) { if (count < 3) throw error }
  // However the message ends, three valid profiles are what was asked for.
  if (count >= 3) return
  if (stopReason === 'refusal') throw REFUSED()
  throw new Error('Incomplete profiles.')
}

async function streamAnswer(body, call, say) {
  let answered = false
  const stopReason = await readText(body, call, text => {
    if (!text) return
    answered = true
    say(text)
  })
  if (stopReason === 'refusal') throw REFUSED()
  if (!answered) throw new Error('Empty answer.')
  // The cap is a cost limit, not an error: what was said still stands.
  if (stopReason === 'max_tokens') say('…')
}

// All three speak at once, so their events interleave. One person failing does
// not silence the others; only when nobody managed an answer is it an error.
async function streamPanel(payloads, calls, open, send) {
  const failures = []
  await Promise.all(payloads.map(async (payload, index) => {
    try {
      const { response, error } = await open(payload, calls[index])
      if (!response.ok) {
        const status = outwardStatus(response, error)
        throw Object.assign(new Error(), { status, ...(status === 429 ? { retryAfter: Number(retryAfter(response)) } : {}) })
      }
      await streamAnswer(response.body, calls[index], text => send('text', { index, text }))
      send('answered', { index })
    } catch (error) {
      failures.push(error)
      send('failed', { index })
    }
  }))
  if (failures.length === payloads.length) throw failures[0]
}

const FAILURES = {
  422: 'The AI declined this request.',
  429: 'Generation is busy. Please try again shortly.',
  503: 'Generation is temporarily unavailable.',
  504: 'Generation took too long. Please try again.',
}

const limitDetails = ({ scope, resetAt }) => ({ code: 'daily_limit', scope, resetAt })
const LIMITS = {
  day: 'Prism has reached its daily limit. It resets at 00:00 UTC.',
  month: 'Prism has reached its monthly limit. It resets on the first of the month.',
  visitor: 'You have reached your daily limit. It resets at 00:00 UTC.',
}

// Runs `produce` against an open response. Once streaming has begun the HTTP
// status is spent, so every failure becomes one final error event.
function eventStream(produce, cancel, headers, finish) {
  const encoder = new TextEncoder()
  let open = true
  let heartbeat
  return new Response(new ReadableStream({
    async start(controller) {
      const write = text => { if (open) controller.enqueue(encoder.encode(text)) }
      const send = (event, data) => write(sseEvent(event, data))
      const ping = () => write(': ping\n\n')
      try {
        ping()
        // A departed visitor is only noticed when something is written to them,
        // and the model can go quiet for half a minute while it thinks. Without
        // this, the rest of a reply nobody will read is paid for.
        heartbeat = setInterval(ping, HEARTBEAT)
        await produce(send)
        send('done')
      } catch (error) {
        const status = error.status ?? (error.name === 'TimeoutError' ? 504 : 502)
        send('error', { status, message: FAILURES[status] ?? 'Generation could not finish. Please try again.', ...(error.retryAfter ? { retryAfter: error.retryAfter } : {}), ...(error instanceof LimitError ? limitDetails(error) : {}) })
        cancel()
      }
      clearInterval(heartbeat)
      finish()
      if (open) { open = false; controller.close() }
    },
    cancel() { open = false; clearInterval(heartbeat); cancel() },
  }), { headers: { ...headers, 'Content-Type': 'text/event-stream' } })
}

// One household or server is usually given a whole IPv6 /64, which is more
// addresses than could ever be limited one by one, so those share a key.
function visitorKey(ip) {
  if (!ip.includes(':')) return ip
  const [head, tail] = ip.toLowerCase().split('::')
  const groups = head ? head.split(':') : []
  const rest = tail ? tail.split(':') : []
  if (tail !== undefined) while (groups.length + rest.length < 8) groups.push('0')
  return [...groups, ...rest].slice(0, 4).map(group => group.replace(/^0+(?=.)/, '')).join(':') + '::/64'
}

// Each paid endpoint: its own rate limiters, the largest body it reads, and how
// a body becomes Anthropic requests. `stream` is true for endpoints that only
// stream, false for those that never do, and absent where the visitor chooses.
const ROUTES = {
  '/': {
    limiters: ['PER_IP_LIMITER', 'GLOBAL_LIMITER'], name: 'generation', maxBody: MAX_BODY,
    async prepare(body, signal) {
      let checked = validateRequest(body)
      // Read before anything is reserved or paid for. A page that cannot be read
      // is an error, never a guess at what it might say.
      if (checked.url) checked = validateRequest(body, undefined, await readPage(checked.url, { signal }))
      const { kind, hasImage, payload } = checked
      return { kind, hasImage, payloads: [payload] }
    },
  },
  '/interview': {
    limiters: ['INTERVIEW_IP_LIMITER', 'INTERVIEW_GLOBAL_LIMITER'], name: 'interview', maxBody: 64 * 1024, stream: true,
    prepare: body => ({ payloads: [interviewPayload(body)] }),
  },
  '/panel': {
    limiters: ['PANEL_IP_LIMITER', 'PANEL_GLOBAL_LIMITER'], name: 'panel', maxBody: 192 * 1024, stream: true,
    prepare: body => ({ payloads: panelPayloads(body) }),
  },
  '/check': {
    limiters: ['CHECK_IP_LIMITER', 'CHECK_GLOBAL_LIMITER'], name: 'check', maxBody: 64 * 1024, stream: false,
    prepare: body => ({ payloads: [checkPayload(body)], notes: validateCheckRequest(body).notes }),
  },
}

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get('Origin') || ''
    const allowed = new Set((env.ALLOWED_ORIGINS || productionOrigin).split(',').map(value => value.trim()).filter(Boolean))
    const headers = {
      'Content-Type': 'application/json', 'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Vary': 'Origin',
      ...(allowed.has(origin) ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Expose-Headers': 'Retry-After' } : {}),
    }
    const json = (status, message, extra = {}, details = {}) => new Response(JSON.stringify({ error: { message, ...details } }), { status, headers: { ...headers, ...extra } })
    const unavailable = () => json(503, 'Generation is temporarily unavailable.')
    const spent = error => json(503, LIMITS[error.scope], { 'Retry-After': String(Math.max(1, Math.ceil((Date.parse(error.resetAt) - Date.now()) / 1000))) }, limitDetails(error))
    const path = new URL(request.url).pathname
    const route = Object.hasOwn(ROUTES, path) ? ROUTES[path] : null
    if (!route) return json(404, 'Not found.')
    if (!allowed.has(origin)) return json(403, 'Origin not allowed.')
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...headers, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '7200' } })
    if (request.method !== 'POST') return json(405, 'Method not allowed.', { Allow: 'POST, OPTIONS' })
    if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return json(415, 'Use application/json.')
    const wantsStream = (request.headers.get('Accept') || '').split(',').some(isEventStream)
    if (route.stream && !wantsStream) return json(406, 'Request text/event-stream.')
    const streaming = route.stream ?? wantsStream
    // CORS is not authentication; require abuse controls and the spending cap.
    const [perIp, overall] = route.limiters.map(name => env[name])
    if (!env.ANTHROPIC_API_KEY || !perIp || !overall || !env.SPEND_LEDGER) return unavailable()
    let visitor
    try {
      const ip = request.headers.get('CF-Connecting-IP')
      if (!ip) return json(403, 'Request could not be verified.')
      visitor = visitorKey(ip)
      const client = await perIp.limit({ key: visitor })
      if (!client.success) return json(429, 'Please wait before trying again.', { 'Retry-After': String(RETRY_AFTER) })
      const global = await overall.limit({ key: route.name })
      if (!global.success) return json(429, 'Generation is busy. Please try again shortly.', { 'Retry-After': String(RETRY_AFTER) })
    } catch { return unavailable() }
    let job
    try {
      job = await route.prepare(await readBody(request, route.maxBody), request.signal)
      if (streaming) for (const payload of job.payloads) payload.stream = true
    } catch (error) {
      if (error instanceof PageError) return json(400, 'That page could not be read.', {}, { code: 'page', reason: error.reason })
      return json(error instanceof RangeError ? 413 : 400, 'Invalid generation request.')
    }
    let charge
    try { charge = await openCharge(env.SPEND_LEDGER.getByName('daily'), job.payloads, visitor) }
    catch (error) { return error instanceof LimitError ? spent(error) : unavailable() }
    // Correcting the reservation has to survive the visitor leaving.
    let release
    ctx?.waitUntil(new Promise(resolve => { release = resolve }))
    const finish = () => charge.settle().catch(() => {}).then(() => release?.())
    // Fires when the visitor leaves, so an answer nobody will read stops being written.
    const abandoned = new AbortController()
    const abandon = () => abandoned.abort()
    if (request.signal?.aborted) abandon()
    request.signal?.addEventListener('abort', abandon, { once: true })
    const open = (payload, call) => callAnthropic(payload, env.ANTHROPIC_API_KEY, abandoned.signal, call)
    if (path === '/panel') return eventStream(send => streamPanel(job.payloads, charge.calls, open, send), abandon, headers, finish)
    const [call] = charge.calls
    let handedOver = false
    try {
      const { response, error } = await open(job.payloads[0], call)
      if (!response.ok) {
        // Only an unusable image is the visitor's to fix.
        if (response.status === 400 && job.hasImage && /image/i.test(String(error.message ?? ''))) return json(400, 'This image could not be read.')
        const status = outwardStatus(response, error)
        return status === 429 ? json(429, FAILURES[429], { 'Retry-After': retryAfter(response) }) : json(status, FAILURES[503])
      }
      if (streaming) {
        handedOver = true
        return eventStream(send => path === '/interview'
          ? streamAnswer(response.body, call, text => send('text', { text }))
          : streamPersonas(response.body, call, job.kind, send), abandon, headers, finish)
      }
      const data = await response.json()
      call.bill(data?.usage)
      if (data?.stop_reason === 'refusal') return json(422, path === '/check' ? FAILURES[422] : 'The AI declined to write profiles for this description.')
      if (path === '/check') return new Response(JSON.stringify(validateCheck(parseReply(data), job.notes)), { headers })
      const reply = parseReply(data)
      const personas = validatePersonas(Array.isArray(reply) ? reply : reply?.personas, job.kind)
      const seen = seenOf(reply?.seen)
      return new Response(JSON.stringify({ ...(seen ? { seen } : {}), content: [{ type: 'text', text: JSON.stringify(personas) }], stop_reason: 'end_turn' }), { headers })
    } catch (error) {
      if (error instanceof LimitError) return spent(error)
      return json(error.name === 'TimeoutError' ? 504 : 502, 'Generation could not finish. Please try again.')
    } finally {
      if (!handedOver) finish()
    }
  },
}
