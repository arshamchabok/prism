import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import worker, { checkPayload } from '../worker.js'
import { findQuote, NOTES_LIMIT, validateCheck } from '../shared/check.js'
import { validatePersonas } from '../shared/personas.js'
import { CHECK_PROMPT } from '../shared/prompts.js'
import { CHECK_SCHEMA } from '../shared/schema.js'
import { deny, personas, post, viteModules, workerEnv } from './fixtures.js'

const persona = validatePersonas(personas('main'), 'main')[0]
const notes = 'Spoke to Dana on Tuesday.\nShe said “we gave up on\n  the last tool after a month” and pays $40 a week for a cleaner. Loves the idea!'
const body = (extra = {}) => ({ tool: 'main', persona, notes, ...extra })
const finding = (extra = {}) => ({ claim: 'Gives up on tools quickly.', verdict: 'supported', quote: 'we gave up on the last tool after a month', note: 'It happened recently.', ...extra })
const result = (...findings) => ({ findings, nextQuestions: ['What did you try next?', 'Who paid for it?', 'How did you find it?'] })
const reply = value => Response.json({ content: [{ type: 'text', text: JSON.stringify(value) }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 10 } })

let server, client
before(async () => { server = await viteModules('check'); client = await server.ssrLoadModule('/src/check-client.js') })
after(() => server?.close())

test('finds a quote despite case, line breaks and curly quotes, and returns the visitor’s own text', () => {
  assert.equal(findQuote('We gave up on the last tool after a month', notes), 'we gave up on\n  the last tool after a month')
  assert.equal(findQuote('"pays $40 a week"', notes), 'pays $40 a week')
  assert.equal(findQuote('Loves the idea!', notes), 'Loves the idea!')
  assert.equal(findQuote('It’s fine', "He said it's fine."), "it's fine")
  assert.equal(findQuote('値段が高い', '彼は値段が高いと言った'), '値段が高い')
  assert.equal(findQuote('İstanbul', 'Lives in İstanbul now'), 'İstanbul')
})

test('rejects quotes that are invented, joined, shortened, or cut from inside a word', () => {
  for (const quote of ['we loved the last tool', 'we gave up... after a month', 'we gave up on pays $40 a week', 'ave up on', 'pays $4', 'a', '', '  ', '""', null, undefined, 42]) assert.equal(findQuote(quote, notes), '', String(quote))
  assert.equal(findQuote('art', 'We start; it is art, she said'), 'art')
})

test('a verdict without real words behind it becomes untested', () => {
  const { findings } = validateCheck(result(finding(), finding({ quote: 'I would pay double' }), finding({ verdict: 'Contradicted', quote: 'pays $40 a week' }), finding({ verdict: 'untested', quote: 'Spoke to Dana' })), notes)
  assert.deepEqual(findings.map(item => item.verdict), ['supported', 'untested', 'contradicted', 'untested'])
  assert.deepEqual(findings.map(item => item.quote), ['we gave up on\n  the last tool after a month', '', 'pays $40 a week', ''])
  assert.match(findings[1].note, /still untested/)
  assert.equal(findings[3].note, 'It happened recently.')
  // The browser runs it again on what the Worker sent.
  const once = validateCheck(result(finding(), finding({ quote: 'nope nope' })), notes)
  assert.deepEqual(validateCheck(once, notes), once)
})

test('trims extras and refuses an incomplete reply', () => {
  assert.equal(validateCheck({ ...result(...Array(12).fill(finding({ extra: 1 }))), more: 1 }, notes).findings.length, 8)
  assert.equal(validateCheck(result(finding({ extra: 1 })), notes).findings[0].extra, undefined)
  for (const value of [null, {}, [], result(), { ...result(finding()), nextQuestions: ['one'] }, { ...result(finding()), nextQuestions: [1, 2, 3] }, result(finding({ verdict: 'proven' })), result(finding({ claim: '' })), result(finding({ note: {} })), result(null)]) assert.throws(() => validateCheck(value, notes))
})

test('sends notes only as data and returns plain JSON whatever the browser accepts', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => reply(result(finding())))
  const logs = ['log', 'info', 'warn', 'error', 'debug'].map(name => t.mock.method(console, name, () => {}))
  for (const Accept of ['*/*', 'text/event-stream']) {
    const response = await worker.fetch(post('/check', body(), { Accept }), workerEnv())
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('Content-Type'), 'application/json')
    assert.equal(response.headers.get('Cache-Control'), 'no-store')
    assert.equal((await response.json()).findings[0].verdict, 'supported')
  }
  const sent = JSON.parse(fetch.mock.calls[0].arguments[1].body)
  assert.equal(sent.model, 'claude-sonnet-5')
  assert.equal(sent.stream, undefined)
  assert.equal(sent.system[0].text, CHECK_PROMPT)
  assert.deepEqual(sent.output_config.format.schema, CHECK_SCHEMA)
  assert.deepEqual(sent.messages.map(message => message.role), ['user'])
  assert.deepEqual(JSON.parse(sent.messages[0].content), { persona, notes })
  assert.equal(logs.reduce((sum, log) => sum + log.mock.callCount(), 0), 0)
})

test('schema uses only what structured outputs accept, and the prompt names every key', () => {
  const walk = node => {
    if (node.type === 'object') { assert.equal(node.additionalProperties, false); assert.deepEqual(node.required, Object.keys(node.properties)); for (const [key, value] of Object.entries(node.properties)) { assert.ok(CHECK_PROMPT.includes(key)); walk(value) } }
    if (node.type === 'array') { assert.ok(node.minItems <= 1); walk(node.items) }
  }
  walk(CHECK_SCHEMA)
})

test('refuses bad input and reports failures without repeating the notes', async t => {
  let fetch = t.mock.method(globalThis, 'fetch', async () => { throw Error('must not call upstream') })
  for (const bad of [body({ notes: '' }), body({ notes: 'too short' }), body({ notes: 'x'.repeat(NOTES_LIMIT + 1) }), body({ notes: ['x'.repeat(50)] }), body({ persona: {} }), body({ tool: 'nope' }), body({ question: 'extra' }), null]) assert.equal((await worker.fetch(post('/check', bad), workerEnv())).status, 400)
  for (const name of ['CHECK_IP_LIMITER', 'CHECK_GLOBAL_LIMITER']) {
    assert.equal((await worker.fetch(post('/check', body()), workerEnv({ [name]: undefined }))).status, 503)
    assert.equal((await worker.fetch(post('/check', body()), workerEnv({ [name]: deny }))).status, 429)
  }
  assert.equal(fetch.mock.callCount(), 0)
  fetch.mock.restore()
  for (const [upstream, status] of [[() => reply({ findings: [] }), 502], [() => Response.json({ content: [{ type: 'text', text: 'Dana said no' }] }), 502], [() => Response.json({ content: [], stop_reason: 'refusal' }), 422], [() => Response.json({ error: { message: 'Dana' } }, { status: 400 }), 502]]) {
    fetch = t.mock.method(globalThis, 'fetch', async () => upstream())
    const response = await worker.fetch(post('/check', body()), workerEnv())
    assert.equal(response.status, status)
    assert.doesNotMatch(await response.text(), /Dana/)
    fetch.mock.restore()
  }
  assert.doesNotThrow(() => checkPayload(body({ notes: 'x'.repeat(NOTES_LIMIT) })))
})

test('client checks length first, verifies quotes again, and explains failures', async t => {
  const check = extra => client.checkPersona({ kind: 'main', persona, notes, ...extra })
  await assert.rejects(check({ notes: ' hi ' }), /few sentences/)
  await assert.rejects(check({ notes: 'x'.repeat(NOTES_LIMIT + 1) }), /under 6000/)
  let fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(result(finding(), finding({ quote: 'never said this' }))))
  assert.deepEqual((await check()).findings.map(item => item.verdict), ['supported', 'untested'])
  fetch.mock.restore()
  for (const [response, expected] of [[() => new Response('', { status: 404 }), /not available yet/], [() => new Response('', { status: 422 }), /declined/], [() => new Response('', { status: 429, headers: { 'Retry-After': '30' } }), error => error.retryAfter === 30], [() => new Response('', { status: 502 }), /could not be finished/]]) {
    fetch = t.mock.method(globalThis, 'fetch', async () => response())
    await assert.rejects(check(), expected)
    fetch.mock.restore()
  }
})
