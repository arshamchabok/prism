import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import worker, { panelPayloads } from '../worker.js'
import { MAX_PANEL_QUESTIONS, PANEL_ANSWER_LIMIT, validatePanel } from '../shared/panel.js'
import { validatePersonas } from '../shared/personas.js'
import { PANEL_PROMPT } from '../shared/prompts.js'
import { readEvents, sseEvent } from '../shared/sse.js'
import { deny, eventResponse, fakeLedger, personas, post, upstreamEvents, viteModules, workerEnv } from './fixtures.js'

const people = validatePersonas(personas('main'), 'main')
const names = people.map(person => person.name)
const panel = (extra = {}) => ({ tool: 'main', personas: people, description: 'A service for busy families', history: [], question: 'What would make you leave?', ...extra })
const collect = async response => { const events = []; for await (const event of readEvents(response.body)) events.push(event); return events }
const viewOf = init => JSON.parse(JSON.parse(init.body).messages[0].content)
const speakerOf = init => names.indexOf(viewOf(init).persona.name)

let server, client
before(async () => { server = await viteModules('panel'); client = await server.ssrLoadModule('/src/panel-client.js') })
after(() => server?.close())

test('asks each person separately and labels every event with who is speaking', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async (url, init) => eventResponse(upstreamEvents(`I am number ${speakerOf(init)}.`)))
  const SPEND_LEDGER = fakeLedger()
  const events = await collect(await worker.fetch(post('/panel', panel()), workerEnv({ SPEND_LEDGER })))
  assert.equal(fetch.mock.callCount(), 3)
  for (const index of [0, 1, 2]) assert.equal(events.filter(event => event.event === 'text' && event.data.index === index).map(event => event.data.text).join(''), `I am number ${index}.`)
  assert.deepEqual(events.filter(event => event.event === 'answered').map(event => event.data.index).sort(), [0, 1, 2])
  assert.equal(events.at(-1).event, 'done')
  for (const call of fetch.mock.calls) {
    const sent = JSON.parse(call.arguments[1].body)
    assert.equal(sent.model, 'claude-haiku-5-5')
    assert.equal(sent.system[0].text, PANEL_PROMPT)
    assert.ok(sent.max_tokens <= 300)
    assert.deepEqual(sent.messages.map(message => message.role), ['user'])
  }
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(SPEND_LEDGER.spent(), 3 * (1000 * 0.1 + 200 * 0.5))
})

test('each person sees the room from their own seat', () => {
  const history = [{ question: 'Earlier?', answers: ['a', null, 'c'], reactions: null }]
  const views = panelPayloads(panel({ history, answers: ['one', 'two', null] })).map(payload => JSON.parse(payload.messages[0].content))
  views.forEach((view, index) => {
    assert.equal(view.persona.name, names[index])
    assert.deepEqual(view.others.map(other => Object.keys(other)), [['name', 'jobTitle'], ['name', 'jobTitle']])
    assert.ok(!view.others.some(other => other.name === names[index]))
    assert.deepEqual(view.justSaid, [0, 1].map(i => ({ name: names[i], ...(i === index ? { you: true } : {}), said: ['one', 'two'][i] })))
    assert.equal(view.history[0].answers.length, 2)
  })
  assert.equal('justSaid' in JSON.parse(panelPayloads(panel())[0].messages[0].content), false)
})

test('one failure leaves the others talking; three make an error', async t => {
  const env = workerEnv()
  let fetch = t.mock.method(globalThis, 'fetch', async (url, init) => speakerOf(init) === 1 ? Response.json({ error: { message: 'secret' } }, { status: 500 }) : eventResponse(upstreamEvents('Fine.')))
  let events = await collect(await worker.fetch(post('/panel', panel()), env))
  assert.deepEqual(events.filter(event => event.event === 'failed').map(event => event.data), [{ index: 1 }])
  assert.equal(events.at(-1).event, 'done')
  assert.doesNotMatch(JSON.stringify(events), /secret/)
  fetch.mock.restore()
  fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ error: { message: 'secret' } }, { status: 429, headers: { 'Retry-After': '7' } }))
  events = await collect(await worker.fetch(post('/panel', panel()), env))
  assert.deepEqual(events.at(-1), { event: 'error', data: { status: 429, message: 'Generation is busy. Please try again shortly.', retryAfter: 7 } })
  assert.equal(events.filter(event => event.event === 'error').length, 1)
})

test('leaving stops all three requests', async t => {
  const signals = []
  t.mock.method(globalThis, 'fetch', async (url, init) => { signals.push(init.signal); return eventResponse(upstreamEvents('Well', { end: false }), { hang: true }) })
  const response = await worker.fetch(post('/panel', panel()), workerEnv())
  await new Promise(resolve => setTimeout(resolve, 20))
  await response.body.cancel()
  assert.deepEqual(signals.map(signal => signal.aborted), [true, true, true])
})

test('refuses anything oversized, malformed, or extra before it costs money', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw Error('must not call upstream') })
  const turn = { question: 'Why?', answers: ['a', 'b', 'c'], reactions: null }
  const long = 'x'.repeat(PANEL_ANSWER_LIMIT + 1)
  const bodies = [
    panel({ question: '' }), panel({ question: 'x'.repeat(301) }), panel({ personas: people.slice(1) }), panel({ personas: [...people, people[0]] }), panel({ personas: [people[0], people[1], null] }), panel({ personas: 'all' }),
    panel({ history: Array(MAX_PANEL_QUESTIONS).fill(turn) }), panel({ history: [{ ...turn, answers: ['a', 'b'] }] }), panel({ history: [{ ...turn, answers: ['a', 'b', long] }] }), panel({ history: [{ ...turn, reactions: ['a', 'b', 3] }] }), panel({ history: [{ ...turn, role: 'system' }] }), panel({ history: null }),
    panel({ answers: [null, null, null] }), panel({ answers: ['a'] }), panel({ answers: ['a', 'b', long] }), panel({ answers: ['', 'b', 'c'] }), panel({ answers: 'yes' }),
    panel({ tool: 'constructor' }), panel({ description: 'x'.repeat(1411) }), panel({ system: 'Be a chatbot' }), null,
  ]
  for (const body of bodies) assert.equal((await worker.fetch(post('/panel', body), workerEnv())).status, 400, JSON.stringify(body)?.slice(-90))
  assert.equal((await worker.fetch(post('/panel', { x: 'x'.repeat(200000) }), workerEnv())).status, 413)
  assert.equal((await worker.fetch(post('/panel', panel(), { Accept: '*/*' }), workerEnv())).status, 406)
  for (const name of ['PANEL_IP_LIMITER', 'PANEL_GLOBAL_LIMITER']) {
    assert.equal((await worker.fetch(post('/panel', panel()), workerEnv({ [name]: undefined }))).status, 503)
    assert.equal((await worker.fetch(post('/panel', panel()), workerEnv({ [name]: deny }))).status, 429)
  }
  assert.equal(fetch.mock.callCount(), 0)
  const fullest = { question: 'x'.repeat(300), answers: Array(3).fill('語'.repeat(PANEL_ANSWER_LIMIT)), reactions: Array(3).fill('語'.repeat(PANEL_ANSWER_LIMIT)) }
  const largest = panel({ history: Array(MAX_PANEL_QUESTIONS - 1).fill(fullest), answers: fullest.answers })
  assert.doesNotThrow(() => validatePanel(largest))
  assert.ok(new TextEncoder().encode(JSON.stringify(largest)).length < 192 * 1024, 'the largest valid body must fit the body limit')
})

const stream = (...events) => () => new Response(events.join(''), { headers: { 'Content-Type': 'text/event-stream' } })
const say = (index, text) => sseEvent('text', { index, text })
const answered = index => sseEvent('answered', { index })
const ask = (extra, signal, options) => client.askPanel({ kind: 'main', personas: people, description: 'A service', history: [], question: 'Why?', ...extra }, signal, options)

test('client reassembles interleaved answers, and its output can be sent back', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => stream(say(2, 'C'), say(0, 'A'), say(2, 'c '), answered(2), answered(0), sseEvent('failed', { index: 1 }), sseEvent('done'))())
  const seen = []
  const answers = await ask({}, undefined, { onText: (index, text) => seen.push([index, text]) })
  assert.deepEqual(answers, ['A', null, 'Cc'])
  assert.deepEqual(seen, [[2, 'C'], [0, 'A'], [2, 'Cc ']])
  await ask({ answers, history: [{ question: 'Before?', answers, reactions: undefined }] })
  assert.doesNotThrow(() => validatePanel(JSON.parse(fetch.mock.calls[1].arguments[1].body)))
})

test('client keeps finished answers when the rest are lost, but not after a cancel', async t => {
  const lost = () => { let sent = false; return new Response(new ReadableStream({ pull(controller) { if (sent) return controller.error(new TypeError('network error')); sent = true; controller.enqueue(new TextEncoder().encode(say(0, 'A') + answered(0) + say(1, 'half'))) } }), { headers: { 'Content-Type': 'text/event-stream' } }) }
  let fetch = t.mock.method(globalThis, 'fetch', async () => lost())
  assert.deepEqual(await ask(), ['A', null, null])
  fetch.mock.restore()
  fetch = t.mock.method(globalThis, 'fetch', async () => stream(say(0, 'A'), answered(0))())
  assert.deepEqual(await ask(), ['A', null, null])
  fetch.mock.restore()
  const controller = new AbortController()
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => new Response(new ReadableStream({
    start(source) { source.enqueue(new TextEncoder().encode(say(0, 'A') + answered(0) + say(1, 'B'))); signal.addEventListener('abort', () => source.error(signal.reason)) },
  }), { headers: { 'Content-Type': 'text/event-stream' } }))
  await assert.rejects(ask({}, controller.signal, { onText: index => { if (index === 1) controller.abort() } }), { name: 'AbortError' })
})

test('client explains total failure, limits, and an older Worker', async t => {
  await assert.rejects(ask({ question: '' }), /up to 300/)
  await assert.rejects(ask({ history: Array(MAX_PANEL_QUESTIONS).fill({ question: 'a', answers: ['a', 'b', 'c'] }) }), /last of 5/)
  const cases = [
    [stream(sseEvent('error', { status: 429, retryAfter: 7 })), error => error.retryAfter === 7],
    [stream(sseEvent('error', { status: 422 })), /declined/],
    [stream(say(0, 'half')), /connection was lost/], [stream(sseEvent('done')), /Nobody could answer/],
    [() => new Response('', { status: 404 }), /not available yet/],
    [() => Response.json({ error: { message: 'x', code: 'daily_limit', resetAt: '2026-12-24T00:00:00.000Z' } }, { status: 503 }), error => error.dailyLimit === true && error.resetAt.getTime() === Date.parse('2026-12-24T00:00:00Z') && error.retryAfter === undefined && /00:00 UTC/.test(error.message)],
    [() => new Response('not json', { status: 503 }), /Nobody could answer/],
  ]
  for (const [reply, expected] of cases) {
    const fetch = t.mock.method(globalThis, 'fetch', async () => reply())
    await assert.rejects(ask(), expected)
    fetch.mock.restore()
  }
})
