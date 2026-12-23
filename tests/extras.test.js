// The input each tool has beside the description: a photo, a page or a goal.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import worker, { interviewPayload, validateRequest } from '../worker.js'
import { cleanUrl, contextOf, seenOf, validatePersonas } from '../shared/personas.js'
import { createItemScanner, readEvents } from '../shared/sse.js'
import { decodeShare, encodeShare } from '../src/utils/shareLink.js'
import { apiResponse, eventResponse, fakeLedger, personas, post, upstreamEvents, viteModules, workerEnv } from './fixtures.js'

const collect = async response => { const events = []; for await (const event of readEvents(response.body)) events.push(event); return events }

let server, client
before(async () => { server = await viteModules('extras'); client = await server.ssrLoadModule('/src/persona-client.js') })
after(() => server?.close())

const PAGE = `<html><head><title>Tally</title><meta name="description" content="Payroll for cafes with fewer than twenty staff."></head><body><h1>Payroll in ten minutes</h1><p>${'Tally runs payroll for small cafes and files the forms. '.repeat(6)}</p><p>$39 per month</p></body></html>`
const request = extra => ({ tool: 'deploy', messages: [{ role: 'user', content: 'Product or brand description: payroll' }], ...extra })
// Stands in for the whole internet: the visitor's page, and Anthropic.
const internet = (t, page, reply) => t.mock.method(globalThis, 'fetch', async url => String(url).includes('api.anthropic.com') ? reply() : page())
const html = () => new Response(PAGE, { headers: { 'Content-Type': 'text/html' } })
const sentTo = fetch => fetch.mock.calls.filter(call => String(call.arguments[0]).includes('api.anthropic.com')).map(call => JSON.parse(call.arguments[1].body))
const seen = 'Payroll for small cafes at $39 per month. The text does not mention security.'

test('a linked page is opened, and its words reach the model as data', async t => {
  const fetch = internet(t, html, () => eventResponse(upstreamEvents(JSON.stringify({ seen, personas: personas('deploy') }))))
  const events = await collect(await worker.fetch(post('/', request({ url: 'https://tally.example.com/pricing' })), workerEnv()))
  assert.equal(events[0].event, 'seen', 'shown before any profile')
  assert.equal(events[0].data.text, seen)
  assert.equal(events.filter(item => item.event === 'persona').length, 3)
  const [sent] = sentTo(fetch)
  assert.match(sent.messages[0].content, /\$39 per month/)
  assert.match(sent.messages[0].content, /"host":"tally\.example\.com"/)
  assert.ok(sent.output_config.format.schema.properties.personas.items.required.includes('urlReaction'))
})

test('a page that cannot be read is an error that costs nothing, never a guess', async t => {
  const cases = [
    [() => new Response('no', { status: 403 }), 'refused'], [() => new Response('gone', { status: 404 }), 'unreachable'],
    [() => { throw new TypeError('dns') }, 'unreachable'], [() => new Response('%PDF', { headers: { 'Content-Type': 'application/pdf' } }), 'not-a-page'],
    [() => new Response('<html><body>hi</body></html>', { headers: { 'Content-Type': 'text/html' } }), 'empty'],
  ]
  for (const [page, reason] of cases) {
    const SPEND_LEDGER = fakeLedger()
    const fetch = internet(t, page, () => assert.fail('must not pay for this'))
    const response = await worker.fetch(post('/', request({ url: 'https://tally.example.com' })), workerEnv({ SPEND_LEDGER }))
    assert.equal(response.status, 400)
    const { error } = await response.json()
    assert.deepEqual([error.code, error.reason], ['page', reason])
    assert.equal(SPEND_LEDGER.spent(), 0)
    fetch.mock.restore()
    const told = t.mock.method(globalThis, 'fetch', async () => Response.json({ error }, { status: 400 }))
    await assert.rejects(client.requestPersonas('deploy', 'payroll', 'tally.example.com', undefined, { onPersona() {} }), /page|site|link/i)
    told.mock.restore()
  }
})

test('a link is refused where it does not belong or points somewhere private', async t => {
  const fetch = internet(t, () => assert.fail('must not be opened'), () => assert.fail('must not be sent'))
  for (const body of [{ ...request({ url: 'https://tally.example.com' }), tool: 'main' }, request({ url: '' }), request({ url: 5 }), request({ url: 'ftp://tally.example.com' }), request({ url: 'http://127.0.0.1/' }), request({ url: 'http://169.254.169.254/latest' }), request({ url: 'https://prismapi.arshamchabok.workers.dev/' })]) {
    assert.equal((await worker.fetch(post('/', body), workerEnv())).status, 400, JSON.stringify(body.url))
  }
  assert.equal(fetch.mock.callCount(), 0)
})

test('without a photo or page the request is as it was', () => {
  const { payload } = validateRequest(request())
  assert.equal(payload.messages[0].content, 'Product or brand description: payroll')
  assert.deepEqual(Object.keys(payload.output_config.format.schema.properties), ['personas'])
})

test('the browser sends a link by itself, tidied, and hears what was seen either way', async t => {
  for (const stream of [true, false]) {
    let body, heard
    const fetch = t.mock.method(globalThis, 'fetch', async (url, init) => {
      body = JSON.parse(init.body)
      const text = ['seen', { text: seen }]
      return stream
        ? new Response([text, ...personas('deploy').map((persona, index) => ['persona', { index, persona }]), ['done', {}]].map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join(''), { headers: { 'Content-Type': 'text/event-stream' } })
        : Response.json({ seen, ...apiResponse('deploy') })
    })
    await client.requestPersonas('deploy', '', 'tally.example.com/pricing?ref=1#top', undefined, { onPersona() {}, onSeen: text => { heard = text } })
    assert.equal(body.url, 'https://tally.example.com/pricing')
    assert.equal(heard, seen)
    fetch.mock.restore()
  }
  await assert.rejects(client.requestPersonas('deploy', '', ''), /short description/)
})

test('addresses are accepted the way people type them', () => {
  for (const [typed, expected] of [['example.com', 'https://example.com/'], [' www.example.com/a?b=1#c ', 'https://www.example.com/a'], ['http://example.com', 'http://example.com/'], ['example.com:443/x', 'https://example.com/x']]) assert.equal(cleanUrl(typed), expected)
  for (const typed of ['our website', 'localhost', 'javascript:alert(1)', 'mailto:a@example.com', 'https://a:b@example.com']) assert.throws(() => cleanUrl(typed), typed)
})

test('interviews and share links know what was read, at full length', async () => {
  const basis = `From tally.example.com: ${'x'.repeat(450)}`
  const description = contextOf('d'.repeat(800), basis)
  const people = validatePersonas(personas('deploy'), 'deploy')
  const payload = interviewPayload({ tool: 'deploy', persona: people[0], description, history: [], question: 'Why?' })
  assert.equal(JSON.parse(payload.messages[0].content).description, description)
  const shared = await decodeShare(await encodeShare({ kind: 'deploy', description: 'payroll', basis, personas: people }))
  assert.equal(shared.basis, basis)
  assert.equal('basis' in await decodeShare(await encodeShare({ kind: 'deploy', description: 'payroll', personas: people })), false)
  await assert.rejects(encodeShare({ kind: 'deploy', description: 'payroll', basis: 'x'.repeat(601), personas: people }))
})

test('the scanner hands over what comes before the profiles, however it is cut', () => {
  const text = JSON.stringify({ seen: 'A "[bowl]" {of} soup \\ €9', personas: [{ name: 'A' }, { name: 'B' }] })
  for (let size = 1; size < text.length; size++) {
    const heads = [], items = []
    const scan = createItemScanner({ onHead: head => heads.push(head), onItem: item => items.push(item.name) })
    for (let i = 0; i < text.length; i += size) scan(text.slice(i, i + size))
    assert.deepEqual(heads, [{ seen: 'A "[bowl]" {of} soup \\ €9', personas: [] }])
    assert.deepEqual(items, ['A', 'B'])
  }
  const heads = []
  createItemScanner({ onHead: head => heads.push(head) })('[{"a":[1]}]')
  assert.deepEqual(heads, [])
  assert.equal(seenOf(`  a\n\tb${'c'.repeat(900)}`).length, 450)
  assert.equal(seenOf(null), '')
})

test('a filler reaction is dropped, without losing the profile', () => {
  const [person] = personas('fashion')
  for (const filler of ['placeholder', 'N/A', '', 7]) assert.equal('imageReaction' in validatePersonas([1, 2, 3].map(() => ({ ...person, imageReaction: filler })), 'fashion')[0], false)
  const real = 'Zooms in on the stitching, then saves it.'
  assert.equal(validatePersonas([1, 2, 3].map(() => ({ ...person, imageReaction: real })), 'fashion')[0].imageReaction, real)
})
