import { test } from 'node:test'
import assert from 'node:assert/strict'
import worker, { checkPayload, interviewPayload, validateRequest } from '../worker.js'
import { ceilingOf, costOf, openCharge, reserve, settle } from '../shared/budget.js'
import { validatePersonas } from '../shared/personas.js'
import { apiResponse, eventResponse, fakeLedger, personas, post, upstreamEvents, workerEnv } from './fixtures.js'

const settled = () => new Promise(resolve => setTimeout(resolve, 20))
const generation = { tool: 'main', messages: [{ role: 'user', content: 'A service for busy families' }] }
const persona = validatePersonas(personas('main'), 'main')[0]
const interview = { tool: 'main', persona, description: '', history: [], question: 'Why?' }
const wrapped = JSON.stringify({ personas: personas('main') })
const memory = () => { const map = new Map(); return { get: key => map.get(key), put: (key, value) => { map.set(key, value) } } }
const NOON = Date.parse('2026-12-23T12:00:00Z')

test('ledger allows spending up to the budget, never past it, and resets at 00:00 UTC', () => {
  const store = memory()
  assert.deepEqual(reserve(store, 600000, '1.00', NOON), { ok: true, day: '2026-12-23' })
  assert.deepEqual(reserve(store, 400001, '1.00', NOON), { ok: false, resetAt: '2026-12-24T00:00:00.000Z' })
  assert.equal(reserve(store, 400000, '1.00', NOON).ok, true)
  assert.equal(reserve(store, 1, '1.00', NOON).ok, false)
  assert.equal(reserve(store, 1, '1.00', Date.parse('2026-12-23T23:59:59.999Z')).ok, false)
  assert.equal(reserve(store, 1000000, '1.00', Date.parse('2026-12-24T00:00:00Z')).ok, true)
  assert.equal(reserve(memory(), 1, '1', Date.parse('2026-12-31T23:00:00Z')).ok, true)
  assert.equal(reserve(memory(), 2e6, '1', Date.parse('2026-12-31T23:00:00Z')).resetAt, '2027-01-01T00:00:00.000Z')
})

test('ledger corrections apply only to their own day and never go below zero', () => {
  const store = memory()
  reserve(store, 500, '1', NOON)
  settle(store, '2026-12-23', -200)
  assert.equal(store.get('today').spent, 300)
  settle(store, '2026-12-22', -200)
  settle(store, '2026-12-23', NaN)
  assert.equal(store.get('today').spent, 300)
  settle(store, '2026-12-23', -9999)
  assert.equal(store.get('today').spent, 0)
})

test('an unusable budget is an error, and zero is an off switch', () => {
  for (const budget of [undefined, null, '', ' ', 'two', '-1', 'Infinity', NaN]) assert.throws(() => reserve(memory(), 1, budget, NOON), String(budget))
  assert.equal(reserve(memory(), 1, '0', NOON).ok, false)
  for (const amount of [0, -5, 1.5, NaN, '5']) assert.throws(() => reserve(memory(), amount, '1', NOON))
})

test('prices match the published rates and the ceiling is above any real bill', () => {
  assert.equal(costOf('claude-sonnet-5', { input_tokens: 1e6, output_tokens: 1e6 }), 12e6)
  assert.equal(costOf('claude-haiku-5-5', { input_tokens: 1e5, output_tokens: 1e5 }), 60000)
  assert.equal(costOf('claude-haiku-5-5', { input_tokens: 1e5, cache_read_input_tokens: 1, output_tokens: 1e5 }), 300001)
  assert.equal(costOf('claude-sonnet-5-6', { input_tokens: 1e6, cache_read_input_tokens: 1e6, output_tokens: 1e6 }), 12.1e6)
  assert.equal(costOf('claude-opus-5-6', { input_tokens: 1e6, cache_read_input_tokens: 1e6, output_tokens: 1e6 }), 24.2e6)
  assert.equal(costOf('claude-sonnet-5', { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 1000, cache_creation_input_tokens: 1000 }), 2700)
  for (const usage of [undefined, {}, { input_tokens: 5 }, { input_tokens: '5', output_tokens: 1 }]) assert.equal(costOf('claude-sonnet-5', usage), null)
  assert.throws(() => costOf('unpriced-model', { input_tokens: 1, output_tokens: 1 }))
  // One token per byte is the worst any text can do.
  const { payload } = validateRequest({ tool: 'deploy', messages: [{ role: 'user', content: '語'.repeat(4000) }] })
  assert.ok(ceilingOf(payload) >= costOf(payload.model, { input_tokens: 0, cache_creation_input_tokens: 12000 + payload.system[0].text.length, output_tokens: payload.max_tokens }))
})

test('an image is counted by its token limit, not by the size of its data', () => {
  const image = data => ({ model: 'claude-sonnet-5', max_tokens: 10, messages: [{ role: 'user', content: [{ type: 'image', source: { data } }, { type: 'text', text: 'hi' }] }] })
  assert.equal(ceilingOf(image('A'.repeat(4e6))), ceilingOf(image('A')))
  assert.ok(ceilingOf(image('A')) > 4784 * 2)
})

test('reserves before calling Anthropic, then records what was billed', async t => {
  const SPEND_LEDGER = fakeLedger()
  let during
  const fetch = t.mock.method(globalThis, 'fetch', async () => { during = SPEND_LEDGER.spent(); return Response.json({ ...apiResponse('main'), usage: { input_tokens: 1500, output_tokens: 1600 } }) })
  await worker.fetch(post('/', generation, { Accept: '*/*' }), workerEnv({ SPEND_LEDGER }))
  await settled()
  assert.equal(during, ceilingOf(validateRequest(generation).payload))
  assert.equal(SPEND_LEDGER.spent(), 1500 * 2 + 1600 * 10)
  fetch.mock.restore()
  t.mock.method(globalThis, 'fetch', async () => eventResponse(upstreamEvents(wrapped)))
  await (await worker.fetch(post('/', generation), workerEnv({ SPEND_LEDGER }))).text()
  await settled()
  assert.equal(SPEND_LEDGER.spent(), 19000 + 1000 * 2 + 200 * 10)
})

test('gives the money back only when Anthropic turned the request away', async t => {
  const full = ceilingOf(validateRequest(generation).payload)
  const cases = [
    [() => Response.json({ error: { message: 'no' } }, { status: 400 }), 0],
    [() => Response.json({ error: { message: 'busy' } }, { status: 429 }), 0],
    [() => Response.json({ error: { message: 'full' } }, { status: 529 }), 0],
    [() => Response.json({ error: { message: 'oops' } }, { status: 500 }), full],
    [() => { throw new TypeError('network') }, full],
    [() => { throw new DOMException('slow', 'TimeoutError') }, full],
    [() => Response.json({ ...apiResponse('main'), usage: undefined }), full],
    [() => Response.json({ content: [], stop_reason: 'refusal', usage: { input_tokens: 100, output_tokens: 5 } }), 250],
    [() => Response.json({ content: [{ type: 'text', text: 'junk' }], usage: { input_tokens: 100, output_tokens: 5 } }), 250],
  ]
  for (const [upstream, expected] of cases) {
    const SPEND_LEDGER = fakeLedger()
    const fetch = t.mock.method(globalThis, 'fetch', async () => upstream())
    await worker.fetch(post('/', generation, { Accept: '*/*' }), workerEnv({ SPEND_LEDGER }))
    await settled()
    assert.equal(SPEND_LEDGER.spent(), expected, upstream.toString())
    fetch.mock.restore()
  }
})

test('a stream the visitor leaves, or that breaks, keeps its full reservation', async t => {
  const full = ceilingOf({ ...validateRequest(generation).payload, stream: true })
  for (const leave of [true, false]) {
    const SPEND_LEDGER = fakeLedger()
    const fetch = t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
      const response = eventResponse(upstreamEvents(wrapped.slice(0, 900), { end: false }), { hang: leave })
      if (!leave) return response
      const body = response.body.pipeThrough(new TransformStream(), { signal })
      return new Response(body)
    })
    const waiting = []
    const response = await worker.fetch(post('/', generation), workerEnv({ SPEND_LEDGER }), { waitUntil: promise => waiting.push(promise) })
    if (leave) await response.body.cancel()
    else await response.text()
    // Resolves only if the reservation was dealt with after the visitor left.
    await Promise.all(waiting)
    assert.equal(waiting.length, 1)
    assert.equal(SPEND_LEDGER.spent(), full)
    fetch.mock.restore()
  }
})

test('a retry that may cost more reserves the difference, or is not sent', async t => {
  const reject = () => Response.json({ error: { message: 'thinking: not supported' } }, { status: 400 })
  const held = ceilingOf(validateRequest(generation).payload)
  for (const [budget, calls, status] of [['2.00', 2, 502], [String(held / 1e6), 1, 503]]) {
    const SPEND_LEDGER = fakeLedger(budget)
    const fetch = t.mock.method(globalThis, 'fetch', async () => reject())
    const response = await worker.fetch(post('/', generation, { Accept: '*/*' }), workerEnv({ SPEND_LEDGER }))
    assert.equal(response.status, status)
    assert.equal(fetch.mock.callCount(), calls)
    fetch.mock.restore()
  }
})

test('every endpoint stops at the limit with a reset time and without calling Anthropic', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw Error('must not call upstream') })
  const group = { tool: 'main', personas: validatePersonas(personas('main'), 'main'), description: '', history: [], question: 'Why?' }
  const check = { tool: 'main', persona, notes: 'They said it costs too much for them.' }
  for (const [path, body] of [['/', generation], ['/interview', interview], ['/panel', group], ['/check', check]]) {
    const response = await worker.fetch(post(path, body), workerEnv({ SPEND_LEDGER: fakeLedger('0') }))
    assert.equal(response.status, 503, path)
    const { error } = await response.json()
    assert.equal(error.code, 'daily_limit')
    assert.match(error.resetAt, /T00:00:00\.000Z$/)
    assert.ok(Number(response.headers.get('Retry-After')) <= 86400)
    // Anything wrong with the ledger closes the endpoint too, but is not
    // reported as a limit that will reset.
    const broken = { getByName: () => ({ reserve: async () => { throw new Error('private detail') } }) }
    for (const SPEND_LEDGER of [undefined, broken, fakeLedger('nonsense')]) {
      const closed = await worker.fetch(post(path, body), workerEnv({ SPEND_LEDGER }))
      assert.equal(closed.status, 503)
      assert.equal((await closed.json()).error.code, undefined)
    }
  }
  assert.equal(fetch.mock.callCount(), 0)
})

test('simultaneous requests cannot reserve past the budget together', async () => {
  const payload = interviewPayload(interview)
  const ledger = fakeLedger(String(ceilingOf(payload) * 3.5 / 1e6)).getByName()
  const results = await Promise.allSettled(Array.from({ length: 10 }, () => openCharge(ledger, [payload])))
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 3)
})

test('an invalid request reserves nothing', async () => {
  const SPEND_LEDGER = fakeLedger()
  assert.equal((await worker.fetch(post('/interview', { ...interview, question: '' }), workerEnv({ SPEND_LEDGER }))).status, 400)
  assert.equal(SPEND_LEDGER.spent(), 0)
  assert.throws(() => checkPayload({ tool: 'main', persona, notes: 'short' }))
})
