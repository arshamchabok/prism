// Bugs found by reading, each reproduced here before it was fixed.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import worker, { panelPayloads, validateRequest } from '../worker.js'
import { ceilingOf, reserve } from '../shared/budget.js'
import { validateCheck } from '../shared/check.js'
import { validatePersonas } from '../shared/personas.js'
import { readEvents, sseEvent } from '../shared/sse.js'
import { apiResponse, eventResponse, fakeLedger, personas, post, upstreamEvents, viteModules, workerEnv } from './fixtures.js'

const generation = { tool: 'main', messages: [{ role: 'user', content: 'A service for busy families' }] }
const wrapped = JSON.stringify({ personas: personas('main') })
const settled = () => new Promise(resolve => setTimeout(resolve, 20))
const collect = async response => { const events = []; for await (const event of readEvents(response.body)) events.push(event); return events }
const stream = (...events) => new Response(events.join(''), { headers: { 'Content-Type': 'text/event-stream' } })

let server, client, panel
before(async () => { server = await viteModules('regressions'); client = await server.ssrLoadModule('/src/persona-client.js'); panel = await server.ssrLoadModule('/src/panel-client.js') })
after(() => server?.close())

test('a retry the budget cannot cover does not keep the reservation for the refused first try', async t => {
  const SPEND_LEDGER = fakeLedger(String(ceilingOf(validateRequest(generation).payload) / 1e6))
  t.mock.method(globalThis, 'fetch', async () => Response.json({ error: { message: 'thinking: not supported' } }, { status: 400 }))
  const response = await worker.fetch(post('/', generation, { Accept: '*/*' }), workerEnv({ SPEND_LEDGER }))
  assert.equal((await response.json()).error.code, 'daily_limit')
  await settled()
  assert.equal(SPEND_LEDGER.spent(), 0)
})

test('a visitor who left before Anthropic was called costs nothing', async t => {
  const SPEND_LEDGER = fakeLedger()
  const fetch = t.mock.method(globalThis, 'fetch', async (url, { signal }) => { signal.throwIfAborted(); return Response.json(apiResponse('main')) })
  const visitor = new AbortController()
  // Leaves while the ledger is answering.
  const object = SPEND_LEDGER.getByName()
  const env = workerEnv({ SPEND_LEDGER: { getByName: () => ({ ...object, reserve: async (...args) => { const result = await object.reserve(...args); visitor.abort(); return result } }) } })
  await worker.fetch(post('/', generation, {}, visitor.signal), env)
  await settled()
  assert.equal(SPEND_LEDGER.spent(), 0)
  fetch.mock.restore()
})

test('a clock that steps back over midnight does not wipe the day’s total', () => {
  const map = new Map()
  const store = { get: key => map.get(key), put: (key, value) => { map.set(key, value) } }
  reserve(store, 900000, { day: '1', month: '9', visitor: '1' }, 'a', Date.parse('2026-12-24T00:00:01Z'))
  assert.equal(reserve(store, 200000, { day: '1', month: '9', visitor: '1' }, 'a', Date.parse('2026-12-23T23:59:59Z')).ok, false)
  assert.equal(reserve(store, 200000, { day: '1', month: '9', visitor: '1' }, 'a', Date.parse('2026-12-24T00:00:02Z')).ok, false)
})

test('a Haiku prompt that could pass 100,000 tokens is held at the higher price', () => {
  const people = validatePersonas(personas('main'), 'main')
  const text = '語'.repeat(1200)
  const history = Array(4).fill({ question: '語'.repeat(300), answers: [text, text, text], reactions: [text, text, text] })
  const [payload] = panelPayloads({ tool: 'main', personas: people, description: '', history, question: 'Why?', answers: [text, text, text] })
  const bytes = new TextEncoder().encode(JSON.stringify(payload)).length
  assert.ok(bytes > 100000)
  assert.ok(ceilingOf(payload) >= bytes * 0.5)
})

test('one IPv6 network counts as one visitor', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json(apiResponse('main')))
  const keys = []
  const env = workerEnv({ PER_IP_LIMITER: { limit: async ({ key }) => { keys.push(key); return { success: true } } } })
  for (const ip of ['2001:db8:1:2::1', '2001:db8:1:2:aaaa:bbbb:cccc:dddd', '2001:0db8:0001:0002::ffff', '2001:db8:1:3::1', '192.0.2.1', '192.0.2.2']) await worker.fetch(post('/', generation, { 'CF-Connecting-IP': ip, Accept: '*/*' }), env)
  assert.equal(new Set(keys.slice(0, 3)).size, 1)
  assert.equal(new Set(keys).size, 4)
})

test('three finished profiles are a success even if the stream breaks after them', async t => {
  for (const ending of [[], [{ type: 'error', error: { type: 'overloaded_error' } }]]) {
    const fetch = t.mock.method(globalThis, 'fetch', async () => eventResponse([...upstreamEvents(wrapped, { end: false }), ...ending]))
    const events = await collect(await worker.fetch(post('/', generation), workerEnv()))
    assert.equal(events.filter(event => event.event === 'persona').length, 3)
    assert.equal(events.at(-1).event, 'done')
    fetch.mock.restore()
  }
  t.mock.method(globalThis, 'fetch', async () => stream(...[0, 1, 2].map(index => sseEvent('persona', { index, persona: personas('main')[index] }))))
  assert.equal((await client.requestPersonas('main', 'A helpful service', null, undefined, { onPersona() {} })).length, 3)
})

test('keeps writing while the model is silent, so a closed page is noticed', async t => {
  t.mock.method(globalThis, 'fetch', async () => eventResponse([{ type: 'message_start', message: {} }, { type: 'content_block_start', index: 0, content_block: { type: 'thinking' } }], { hang: true }))
  const response = await worker.fetch(post('/', generation), workerEnv())
  const reader = response.body.getReader()
  let text = ''
  const deadline = setTimeout(() => reader.cancel(), 2600)
  while (true) { const { done, value } = await reader.read(); if (done) break; text += new TextDecoder().decode(value) }
  clearTimeout(deadline)
  assert.ok(text.split(': ping').length - 1 >= 3, JSON.stringify(text))
})

test('one blank note does not throw away a whole paid check', () => {
  const notes = 'She said it costs too much for her family.'
  const good = { claim: 'Watches spending.', verdict: 'supported', quote: 'costs too much', note: 'Said so.' }
  const reply = { findings: [good, { ...good, note: '' }, { ...good, claim: ' ' }], nextQuestions: ['a', 'b', 'c'] }
  const { findings } = validateCheck(reply, notes)
  assert.equal(findings.length, 2)
  assert.equal(findings[1].note, '')
})

test('a reply that is not the Worker’s gives a readable message', async t => {
  const page = type => new Response('<!doctype html><title>Hotel Wi-Fi</title>', { headers: { 'Content-Type': type } })
  for (const reply of [() => page('text/html'), () => stream('event: persona\ndata: {broken\n\n')]) {
    const fetch = t.mock.method(globalThis, 'fetch', async () => reply())
    await assert.rejects(client.requestPersonas('main', 'A helpful service', null, undefined, { onPersona() {} }), error => !/token|JSON/i.test(error.message))
    fetch.mock.restore()
  }
})

test('cancelling is always an AbortError, even while checking what went wrong', async t => {
  const people = validatePersonas(personas('main'), 'main')
  const ask = signal => panel.askPanel({ kind: 'main', personas: people, question: 'Why?' }, signal)
  // During the probe for an older Worker.
  let controller = new AbortController()
  let fetch = t.mock.method(globalThis, 'fetch', async (url, init) => { if (init.method === 'POST') throw new TypeError('Failed to fetch'); controller.abort(); init.signal.throwIfAborted() })
  await assert.rejects(ask(controller.signal), { name: 'AbortError' })
  fetch.mock.restore()
  // While reading why a 503 was sent.
  controller = new AbortController()
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => new Response(new ReadableStream({ start(source) { signal.addEventListener('abort', () => source.error(signal.reason)); setTimeout(() => controller.abort(), 5) } }), { status: 503 }))
  await assert.rejects(ask(controller.signal), { name: 'AbortError' })
})

test('a daily limit met inside a group interview is reported as one', async t => {
  const people = validatePersonas(personas('main'), 'main')
  const body = { tool: 'main', personas: people, description: '', history: [], question: 'Why?' }
  const SPEND_LEDGER = fakeLedger(String(panelPayloads(body).reduce((sum, payload) => sum + ceilingOf({ ...payload, stream: true }), 0) / 1e6))
  let fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ error: { message: 'thinking: not supported' } }, { status: 400 }))
  const text = await (await worker.fetch(post('/panel', body), workerEnv({ SPEND_LEDGER }))).text()
  fetch.mock.restore()
  fetch = t.mock.method(globalThis, 'fetch', async () => stream(text))
  await assert.rejects(panel.askPanel({ kind: 'main', personas: people, question: 'Why?' }), error => error.dailyLimit === true && error.resetAt instanceof Date)
})

test('a rejected thinking setting does not cost the reply its schema', async t => {
  const bodies = []
  t.mock.method(globalThis, 'fetch', async (url, init) => { bodies.push(JSON.parse(init.body)); return bodies.length === 1 ? Response.json({ error: { message: '"thinking.type.disabled" is not supported for this model. Use output_config.effort to control thinking.' } }, { status: 400 }) : Response.json(apiResponse('main')) })
  await worker.fetch(post('/', generation, { Accept: '*/*' }), workerEnv())
  assert.equal(bodies[1].thinking, undefined)
  assert.equal(bodies[1].output_config?.format?.type, 'json_schema')
  assert.equal(bodies[1].output_config.effort, 'medium')
  assert.ok(bodies[1].max_tokens > bodies[0].max_tokens)
})

test('a stray comma in the allowed origins does not let in requests without one', async () => {
  const env = workerEnv({ ALLOWED_ORIGINS: 'https://arshamchabok.github.io,' })
  assert.equal((await worker.fetch(post('/', generation, { Origin: '' }), env)).status, 403)
})
