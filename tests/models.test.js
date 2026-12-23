import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import worker, { checkPayload, interviewPayload, panelPayloads, validateRequest } from '../worker.js'
import { ceilingOf, PRICES } from '../shared/budget.js'
import { SETTINGS } from '../shared/models.js'
import { parseReply, sketchOf, validatePersonas } from '../shared/personas.js'
import { createItemScanner, readEvents, sseEvent } from '../shared/sse.js'
import { eventResponse, personas, post, upstreamEvents, viteModules, workerEnv } from './fixtures.js'

const people = validatePersonas(personas('main'), 'main')
const generation = { tool: 'main', messages: [{ role: 'user', content: 'A service for busy families' }] }
const bodies = {
  generation, interview: { tool: 'main', persona: people[0], description: '', history: [], question: 'Why?' },
  panel: { tool: 'main', personas: people, description: '', history: [], question: 'Why?' },
  check: { tool: 'main', persona: people[0], notes: 'She said it costs too much for her.' },
}
const build = {
  generation: settings => validateRequest(bodies.generation, settings).payload, interview: settings => interviewPayload(bodies.interview, settings),
  panel: settings => panelPayloads(bodies.panel, settings)[0], check: settings => checkPayload(bodies.check, settings),
}
const wrapped = JSON.stringify({ personas: personas('main') })
const collect = async response => { const events = []; for await (const event of readEvents(response.body)) events.push(event); return events }

let server, client
before(async () => { server = await viteModules('models'); client = await server.ssrLoadModule('/src/persona-client.js') })
after(() => server?.close())

test('live settings are what they were before they could be changed', () => {
  const seen = Object.fromEntries(Object.entries(build).map(([type, make]) => { const p = make(); return [type, [p.model, p.max_tokens, p.thinking.type, p.output_config.effort, Boolean(p.output_config.format), Boolean(p.system[0].cache_control)]] }))
  assert.deepEqual(seen, {
    generation: ['claude-sonnet-5', 3400, 'disabled', 'medium', true, true],
    interview: ['claude-haiku-5-5', 320, 'disabled', 'low', false, false],
    panel: ['claude-haiku-5-5', 240, 'disabled', 'low', false, false],
    check: ['claude-sonnet-5', 1800, 'disabled', 'medium', true, false],
  })
  assert.deepEqual(SETTINGS.generation.maxTokens, { main: 3400, fashion: 3800, deploy: 4400, plate: 4200, fitness: 4200 })
  for (const { model } of Object.values(SETTINGS)) assert.ok(PRICES[model])
})

test('every override appears in the payload exactly as given', () => {
  for (const make of Object.values(build)) {
    const payload = make({ model: 'claude-opus-5-6', thinking: { type: 'adaptive', display: 'summarized' }, effort: 'high', maxTokens: 9000, prompt: 'Another prompt.' })
    assert.equal(payload.model, 'claude-opus-5-6')
    assert.deepEqual(payload.thinking, { type: 'adaptive', display: 'summarized' })
    assert.equal(payload.output_config.effort, 'high')
    assert.equal(payload.max_tokens, 9000)
    assert.equal(payload.system[0].text, 'Another prompt.')
    assert.deepEqual(make({ model: undefined }), make())
    assert.deepEqual(make({}), make())
  }
  assert.equal('thinking' in build.generation({ thinking: null }), false)
  assert.equal('effort' in build.generation({ effort: null }).output_config, false)
})

test('a setting the model would refuse is an error, while a default gives way', () => {
  for (const make of Object.values(build)) {
    for (const model of ['claude-sonnet-5-6', 'claude-opus-5-6']) {
      assert.deepEqual(make({ model }).thinking, { type: 'adaptive' })
      assert.ok(make({ model }).max_tokens > make().max_tokens)
      assert.throws(() => make({ model, thinking: { type: 'disabled' } }), /cannot turn thinking off/)
    }
    assert.throws(() => make({ temperature: 0 }), /Unknown setting: temperature/)
    assert.throws(() => make({ effort: 'max' }), /Thinking cannot be off/)
  }
})

test('nothing a visitor sends can reach the settings', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw Error('must not call upstream') })
  for (const [path, body] of [['/', bodies.generation], ['/interview', bodies.interview], ['/panel', bodies.panel], ['/check', bodies.check]]) {
    for (const key of ['model', 'thinking', 'effort', 'maxTokens', 'prompt', 'settings', 'overrides']) assert.equal((await worker.fetch(post(path, { ...body, [key]: 'x' }), workerEnv())).status, 400)
  }
  assert.equal(fetch.mock.callCount(), 0)
})

test('a reply that begins with thinking streams normally and bills all of it', async t => {
  const [start, , ...rest] = upstreamEvents(wrapped)
  const thinking = [{ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } }, { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '{"personas":[{"name":"No"' } }, { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'abc' } }, { type: 'content_block_stop', index: 0 }]
  t.mock.method(globalThis, 'fetch', async () => eventResponse([start, ...thinking, ...rest]))
  const events = await collect(await worker.fetch(post('/', generation), workerEnv()))
  assert.equal(events.filter(event => event.event === 'persona').length, 3)
  assert.doesNotMatch(JSON.stringify(events), /"No"/)
})

test('a reply that never fitted its schema is an error, not a parse of half a reply', async t => {
  assert.throws(() => parseReply({ stop_reason: 'schema_enforcement_failed', content: [{ type: 'text', text: '{}' }] }), /incomplete/)
  t.mock.method(globalThis, 'fetch', async (url, init) => JSON.parse(init.body).stream
    ? eventResponse(upstreamEvents(wrapped.slice(0, -700), { stopReason: 'schema_enforcement_failed' }))
    : Response.json({ content: [], stop_reason: 'schema_enforcement_failed', usage: { input_tokens: 1, output_tokens: 1 } }))
  assert.equal((await worker.fetch(post('/', generation, { Accept: '*/*' }), workerEnv())).status, 502)
  assert.equal((await worker.fetch(post('/check', bodies.check), workerEnv())).status, 502)
  assert.equal((await collect(await worker.fetch(post('/', generation), workerEnv()))).at(-1).data.status, 502)
})

test('the ceiling covers a reply with room to think', () => {
  const payload = build.generation({ model: 'claude-opus-5-6' })
  assert.ok(ceilingOf(payload) >= payload.max_tokens * 20)
})

test('scanner reports an object’s own strings only, in any key order', () => {
  const items = [{ jobTitle: 'Nurse "A"', name: 'Zoë', goals: ['name', 'x'], nested: { name: 'inner' }, age: 3 }, { name: 'B, {b}', jobTitle: 'C' }]
  for (const size of [1, 4, 1000]) {
    const seen = []
    const scan = createItemScanner({ onField: (key, value, index) => seen.push([index, key, value]), onItem: (item, index) => seen.push([index, 'done']) })
    const text = JSON.stringify({ personas: items })
    for (let i = 0; i < text.length; i += size) scan(text.slice(i, i + size))
    assert.deepEqual(seen, [[0, 'jobTitle', 'Nurse "A"'], [0, 'name', 'Zoë'], [0, 'done'], [1, 'name', 'B, {b}'], [1, 'jobTitle', 'C'], [1, 'done']])
  }
})

test('sends each sketch once, just ahead of the rest of its profile', async t => {
  t.mock.method(globalThis, 'fetch', async () => eventResponse(upstreamEvents(wrapped)))
  const events = await collect(await worker.fetch(post('/', generation), workerEnv()))
  assert.deepEqual(events.map(event => [event.event, event.data.index]), [['sketch', 0], ['persona', 0], ['sketch', 1], ['persona', 1], ['sketch', 2], ['persona', 2], ['done', undefined]])
  assert.deepEqual(events[0].data, { index: 0, name: 'Alex Rivera', jobTitle: 'Operations director at a regional business' })
})

test('sketches are cleaned and bounded like any other model output', () => {
  assert.deepEqual(sketchOf(' Ana\n\u0007 Silva ', 'Chef'), { name: 'Ana Silva', jobTitle: 'Chef' })
  assert.equal(sketchOf('🎉'.repeat(200), 'x'.repeat(500)).name, '🎉'.repeat(80))
  assert.equal(sketchOf('A', 'x'.repeat(500)).jobTitle.length, 120)
  for (const pair of [['', 'x'], ['x', ' '], [null, 'x'], ['x', {}], [undefined, undefined]]) assert.equal(sketchOf(...pair), null)
})

test('client reports sketches in order and ignores ones it cannot trust', async t => {
  const profile = index => sseEvent('persona', { index, persona: personas('main')[index] })
  const sketch = (index, name = 'Ana', jobTitle = 'Chef') => sseEvent('sketch', { index, name, jobTitle })
  t.mock.method(globalThis, 'fetch', async () => new Response([sketch(0), sketch(2), profile(0), sketch(1, { bad: 1 }), sketch('1'), profile(1), sketch(2, 'Bo'), profile(2), sseEvent('done')].join(''), { headers: { 'Content-Type': 'text/event-stream' } }))
  const seen = []
  await client.requestPersonas('main', 'A helpful service', null, undefined, { onSketch: (...args) => seen.push(args), onPersona: (_, index) => seen.push(index) })
  assert.deepEqual(seen, [[0, { name: 'Ana', jobTitle: 'Chef' }], 0, 1, [2, { name: 'Bo', jobTitle: 'Chef' }], 2])
  // A page from before sketches passes no such callback.
  assert.equal((await client.requestPersonas('main', 'A helpful service', null, undefined, { onPersona() {} })).length, 3)
})
