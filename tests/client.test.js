// Covers the browser modules that read import.meta.env, which plain Node does
// not define, by loading them through Vite's own module runner.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createServer } from 'vite'
import { validatePersonas } from '../shared/personas.js'
import { apiResponse, personas } from './fixtures.js'

let server, client, pdf
before(async () => {
  server = await createServer({ configFile: false, envFile: false, logLevel: 'error', appType: 'custom', cacheDir: '.tmp/vite-test', optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false, hmr: false, watch: null } })
  client = await server.ssrLoadModule('/src/persona-client.js')
  pdf = await server.ssrLoadModule('/src/utils/downloadPdf.js')
})
after(() => server?.close())

test('sends only the tool and message, and returns validated profiles', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(apiResponse('fitness')))
  const result = await client.requestPersonas('fitness', '  A neighbourhood gym  ', 'Recovery')
  assert.equal(result[0].interviewQuestions.length, 3)
  const body = JSON.parse(fetch.mock.calls[0].arguments[1].body)
  assert.deepEqual(Object.keys(body), ['tool', 'messages'])
  assert.match(body.messages[0].content, /A neighbourhood gym\nFocus goal: Recovery/)
})

test('attaches the wait time to a rate-limit error only when it is readable', async t => {
  for (const [headers, expected] of [[{ 'Retry-After': '42' }, 42], [{}, undefined], [{ 'Retry-After': 'later' }, undefined]]) {
    const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 429, headers }))
    await assert.rejects(client.requestPersonas('main', 'A helpful service'), error => error.retryAfter === expected && /Too many requests/.test(error.message))
    fetch.mock.restore()
  }
  const now = Date.parse('2026-01-01T00:00:00Z')
  assert.equal(client.parseRetryAfter('Thu, 01 Jan 2026 00:00:30 GMT', now), 30)
  assert.equal(client.parseRetryAfter('Wed, 31 Dec 2025 00:00:00 GMT', now), undefined)
  assert.equal(client.parseRetryAfter('0'), undefined)
  assert.equal(client.parseRetryAfter('100000'), 600)
})

test('explains a refusal, a lost connection, and a cancelled request', async t => {
  let fetch = t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 422 }))
  await assert.rejects(client.requestPersonas('main', 'A helpful service'), /declined/)
  fetch.mock.restore()
  fetch = t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('Failed to fetch') })
  await assert.rejects(client.requestPersonas('main', 'A helpful service'), /Could not connect/)
  fetch.mock.restore()
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => { signal.throwIfAborted() })
  await assert.rejects(client.requestPersonas('main', 'A helpful service', null, AbortSignal.abort()), { name: 'AbortError' })
})

test('names the report after the tool, the brief, and the day', () => {
  const day = new Date(2026, 0, 5)
  assert.equal(pdf.reportFileName('main', 'A café: for busy, working families!', day), 'prism-a-cafe-for-busy-working-2026-01-05.pdf')
  assert.equal(pdf.reportFileName('plate', '', day), 'prism-plate-2026-01-05.pdf')
  assert.equal(pdf.reportFileName('main', '../../etc/passwd', day), 'prism-etc-passwd-2026-01-05.pdf')
  assert.ok(pdf.reportFileName('deploy', 'x'.repeat(800), day).length < 70)
})

test('lays out one page per profile, and spills rather than clips long text', async t => {
  const font = await readFile('public/fonts/NotoSans-Regular.ttf')
  t.mock.method(globalThis, 'fetch', async () => new Response(font))
  for (const kind of ['main', 'fashion', 'deploy', 'plate', 'fitness']) {
    const doc = await pdf.createPersonasPdf(validatePersonas(personas(kind), kind), 'A neighbourhood service', kind)
    assert.equal(doc.getNumberOfPages(), 4, kind)
  }
  const older = validatePersonas(personas('main'), 'main').map(({ interviewQuestions, ...persona }) => persona)
  assert.equal((await pdf.createPersonasPdf(older, '', 'main')).getNumberOfPages(), 4)
  const long = 'word '.repeat(399).trim()
  const extreme = validatePersonas(personas('main'), 'main').map(persona => ({ ...persona, goals: [long, long, long], messagingHook: long, interviewQuestions: [long, long, long] }))
  assert.ok((await pdf.createPersonasPdf(extreme, long, 'main')).getNumberOfPages() > 7)
})
