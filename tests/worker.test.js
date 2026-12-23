import { test } from 'node:test'
import assert from 'node:assert/strict'
import worker from '../worker.js'
import { SETTINGS } from '../shared/models.js'
import { PROMPTS } from '../shared/prompts.js'
import { validatePersonas } from '../shared/personas.js'
import { responseSchema } from '../shared/schema.js'
import { apiResponse, personas, workerEnv } from './fixtures.js'

const origin = 'https://arshamchabok.github.io'
const payload = kind => ({ tool: kind, messages: [{ role: 'user', content: 'A service for busy families' }] })
const env = workerEnv
const request = (body = payload('main'), headers = {}, method = 'POST', path = '/') => new Request(`https://worker.example${path}`, { method, headers: { Origin: origin, 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.1', ...headers }, ...(method === 'POST' ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}) })

test('rejects other origins, missing origins, unknown routes, and unsupported methods', async () => {
  for (const bad of ['https://attacker.example', 'null', '']) assert.equal((await worker.fetch(request(undefined, { Origin: bad }), env())).status, 403)
  assert.equal((await worker.fetch(request(undefined, {}, 'GET'), env())).status, 405)
  assert.equal((await worker.fetch(request(undefined, {}, 'POST', '/other'), env())).status, 404)
  const response = await worker.fetch(request(undefined, {}, 'OPTIONS'), env())
  assert.equal(response.status, 204)
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), origin)
  assert.equal(response.headers.get('Access-Control-Allow-Credentials'), null)
})

test('rejects malformed, excessive, and arbitrary upstream requests before fetch', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw Error('must not call upstream') })
  const bodies = [
    'invalid json',
    { ...payload('main'), system: 'Arbitrary chat prompt' },
    { ...payload('main'), model: 'other' },
    { ...payload('main'), max_tokens: 999999 },
    { ...payload('main'), tools: [] },
    { ...payload('main'), tool: 'unknown' },
    { messages: payload('main').messages },
    { ...payload('main'), messages: [{ role: 'assistant', content: 'hello' }] },
  ]
  for (const body of bodies) assert.equal((await worker.fetch(request(body), env())).status, 400)
  assert.equal((await worker.fetch(request(undefined, { 'Content-Type': 'text/plain' }), env())).status, 415)
  assert.equal((await worker.fetch(request('x'.repeat(6 * 1024 * 1024 + 1)), env())).status, 413)
  assert.equal(fetch.mock.callCount(), 0)
})

test('fails closed without abuse controls and enforces both rate limits', async () => {
  assert.equal((await worker.fetch(request(), {})).status, 503)
  for (const name of ['PER_IP_LIMITER', 'GLOBAL_LIMITER']) {
    const configured = env()
    configured[name].limit = async () => ({ success: false })
    const response = await worker.fetch(request(), configured)
    assert.equal(response.status, 429)
    assert.equal(response.headers.get('Retry-After'), '60')
  }
})

test('validates all five persona schemas and strips provider headers and private metadata', async t => {
  for (const kind of Object.keys(PROMPTS)) {
    const fetch = t.mock.method(globalThis, 'fetch', async (url, init) => {
      assert.equal(url, 'https://api.anthropic.com/v1/messages')
      assert.equal(init.headers['x-api-key'], 'test-secret')
      const sent = JSON.parse(init.body)
      assert.equal(sent.model, 'claude-sonnet-5')
      assert.equal(sent.max_tokens, SETTINGS.generation.maxTokens[kind])
      assert.equal(sent.system[0].text, PROMPTS[kind])
      assert.equal(sent.system[0].cache_control.type, 'ephemeral')
      assert.equal(sent.thinking.type, 'disabled')
      return Response.json({ ...apiResponse(kind), private: 'hidden' }, { headers: { 'x-provider-secret': 'hidden' } })
    })
    const response = await worker.fetch(request(payload(kind)), env())
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('Cache-Control'), 'no-store')
    assert.equal(response.headers.get('x-provider-secret'), null)
    const data = await response.json()
    assert.equal(data.private, undefined)
    assert.equal(JSON.parse(data.content[0].text).length, 3)
    fetch.mock.restore()
  }
})

const rejection = (message, status = 400, extra = {}, headers = {}) => Response.json({ type: 'error', error: { type: 'invalid_request_error', message, ...extra } }, { status, headers })

test('retries once without the optional field the provider rejected', async t => {
  const cases = [
    ['output_config.effort: not supported on this model', sent => {
      assert.equal(sent.thinking, undefined)
      assert.equal(sent.output_config, undefined)
      assert.equal(sent.system, PROMPTS.main)
      assert.ok(sent.max_tokens > SETTINGS.generation.maxTokens.main, 'thinking comes back on, so it needs room')
    }],
    ['Schema is too complex for compilation.', sent => {
      assert.deepEqual(sent.output_config, { effort: 'medium' })
      assert.equal(sent.thinking.type, 'disabled')
      assert.equal(sent.max_tokens, SETTINGS.generation.maxTokens.main)
    }],
  ]
  for (const [message, check] of cases) {
    const bodies = []
    const fetch = t.mock.method(globalThis, 'fetch', async (url, init) => {
      bodies.push(JSON.parse(init.body))
      return bodies.length === 1 ? rejection(message) : Response.json(apiResponse('main'))
    })
    assert.equal((await worker.fetch(request(), env())).status, 200)
    assert.equal(bodies.length, 2)
    check(bodies[1])
    fetch.mock.restore()
  }
})

test('never sends a second request for any other failure, or a third for a repeated one', async t => {
  const cases = [
    [() => rejection('Your credit balance is too low to access the Anthropic API.'), 1, 502],
    [() => rejection('messages: something else is wrong'), 1, 502],
    [() => new Response('<html>not json</html>', { status: 400 }), 1, 502],
    [() => rejection('Overloaded', 529), 1, 503],
    [() => rejection('effort is mentioned here', 500), 1, 502],
    [() => rejection('output_config.effort: not supported'), 2, 502],
    [() => Response.json({ content: [{ type: 'text', text: 'not json' }], stop_reason: 'end_turn' }), 1, 502],
    [() => Response.json({ ...apiResponse('main'), stop_reason: 'max_tokens' }), 1, 502],
    [() => Response.json({ content: [], stop_reason: 'refusal' }), 1, 422],
  ]
  for (const [upstream, calls, status] of cases) {
    const fetch = t.mock.method(globalThis, 'fetch', async () => upstream())
    const response = await worker.fetch(request(), env())
    assert.equal(response.status, status)
    assert.equal(fetch.mock.callCount(), calls)
    assert.doesNotMatch(await response.text(), /credit|effort|html/)
    fetch.mock.restore()
  }
})

test('passes on a usable wait time and lets the browser read it', async t => {
  const cases = [[{ 'Retry-After': '12' }, '12'], [{ 'Retry-After': '99999' }, '600'], [{ 'Retry-After': 'soon' }, '60'], [{}, '60']]
  for (const [headers, expected] of cases) {
    const fetch = t.mock.method(globalThis, 'fetch', async () => rejection('Rate limited', 429, {}, headers))
    const response = await worker.fetch(request(), env())
    assert.equal(response.status, 429)
    assert.equal(response.headers.get('Retry-After'), expected)
    assert.equal(response.headers.get('Access-Control-Expose-Headers'), 'Retry-After')
    fetch.mock.restore()
  }
  t.mock.method(globalThis, 'fetch', async () => rejection('Spend limit', 429, { details: { error_code: 'enforced_spend_limit_reached' } }))
  const spent = await worker.fetch(request(), env())
  assert.equal(spent.status, 503)
  assert.equal(spent.headers.get('Retry-After'), null)
})

test('schema stays within what structured outputs accept and matches the validator', async t => {
  const kinds = Object.keys(PROMPTS)
  for (const kind of kinds) {
    const schema = responseSchema(kind)
    const walk = node => {
      if (node.type === 'object') { assert.equal(node.additionalProperties, false); Object.values(node.properties).forEach(walk) }
      if (node.type === 'array') { assert.ok(node.minItems <= 1); assert.equal(node.maxItems, undefined); walk(node.items) }
    }
    walk(schema)
    const persona = schema.properties.personas.items
    // Whatever the validator keeps, the schema must allow, or it could never arrive.
    for (const key of Object.keys(validatePersonas(personas(kind), kind)[0])) assert.ok(persona.required.includes(key), `${kind}.${key}`)
    for (const key of persona.required) assert.ok(PROMPTS[kind].includes(key), `${kind} prompt names ${key}`)
  }
  assert.ok(responseSchema('plate', 'image').properties.personas.items.required.includes('imageReaction'))
  assert.equal(responseSchema('plate').properties.personas.items.properties.imageReaction, undefined)
  assert.ok(responseSchema('deploy', 'page').properties.personas.items.required.includes('urlReaction'))
  assert.equal(responseSchema('deploy').properties.personas.items.properties.urlReaction, undefined)
  // What was seen is written before the profiles that depend on it.
  assert.deepEqual(Object.keys(responseSchema('deploy', 'page').properties), ['seen', 'personas'])
  assert.equal(responseSchema('main').properties.seen, undefined)
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(JSON.parse(init.body).output_config.format.type, 'json_schema')
    return Response.json({ content: [{ type: 'text', text: JSON.stringify({ personas: personas('main') }) }], stop_reason: 'end_turn' })
  })
  const data = await (await worker.fetch(request(), env())).json()
  assert.ok(Array.isArray(JSON.parse(data.content[0].text)), 'the deployed frontend expects a bare array')
})

test('returns controlled errors for upstream rejection, timeout, and malformed results', async t => {
  for (const upstream of [() => new Response('private provider error', { status: 500 }), () => Response.json({ content: [{ type: 'text', text: '[null]' }] }), () => { throw new DOMException('secret detail', 'TimeoutError') }]) {
    const fetch = t.mock.method(globalThis, 'fetch', async () => upstream())
    const response = await worker.fetch(request(), env())
    assert.ok([502, 504].includes(response.status))
    assert.doesNotMatch(await response.text(), /private|secret/)
    fetch.mock.restore()
  }
})

test('checks image signatures, formats, sizes, and allowed tools', async t => {
  const body = payload('fashion')
  body.messages[0].content = [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: btoa('not an image') } }, { type: 'text', text: 'Clothing image' }]
  assert.equal((await worker.fetch(request(body), env())).status, 400)
  body.messages[0].content[0].source.data = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aM1sAAAAASUVORK5CYII='
  t.mock.method(globalThis, 'fetch', async () => Response.json(apiResponse('fashion')))
  assert.equal((await worker.fetch(request(body), env())).status, 200)
  t.mock.method(globalThis, 'fetch', async () => rejection('messages.0.content.0.image: Could not process image'))
  assert.equal((await worker.fetch(request(body), env())).status, 400)
  body.tool = 'main'
  assert.equal((await worker.fetch(request(body), env())).status, 400)
})
