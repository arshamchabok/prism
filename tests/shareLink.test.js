import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deflateRawSync } from 'node:zlib'
import { decodeShare, encodeShare, MAX_DECODED, MAX_ENCODED } from '../src/utils/shareLink.js'
import { SAMPLES } from '../src/data/samples.js'

const pack = value => '1.' + deflateRawSync(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url')
const main = { kind: 'main', ...SAMPLES.main }

test('every sample survives a round trip as a URL-safe string', async () => {
  for (const [kind, sample] of Object.entries(SAMPLES)) {
    const encoded = await encodeShare({ kind, ...sample })
    assert.match(encoded, /^1\.[A-Za-z0-9_-]+$/)
    assert.ok(encoded.length <= MAX_ENCODED)
    assert.deepEqual(await decodeShare(encoded), { kind, ...sample })
  }
})

test('keeps non-Latin text intact and cuts an over-long description', async () => {
  const personas = structuredClone(main.personas)
  personas[0].name = 'Zoë 中村 Ахмед'
  const result = await decodeShare(await encodeShare({ kind: 'main', description: 'é'.repeat(900), personas }))
  assert.equal(result.personas[0].name, 'Zoë 中村 Ахмед')
  assert.equal(result.description.length, 800)
})

test('rejects damaged, foreign and oversized links with a readable error', async () => {
  const good = await encodeShare(main)
  for (const bad of [undefined, '', 'hello', '2.abc', '1.', '1.!!!', '1.a', good.slice(0, good.length / 2), pack('not json'), pack('null'), pack('[]')]) {
    await assert.rejects(decodeShare(bad), /share link/i, String(bad).slice(0, 40))
  }
  await assert.rejects(decodeShare('1.' + 'A'.repeat(MAX_ENCODED)), /too large/)
})

test('stops a zip bomb at the decompressed size cap', async () => {
  const bomb = pack(' '.repeat(MAX_DECODED * 100))
  assert.ok(bomb.length < MAX_ENCODED, 'the bomb must get past the length check to test the cap')
  await assert.rejects(decodeShare(bomb), /too large/)
})

test('treats the contents as untrusted', async () => {
  await assert.rejects(decodeShare(pack({ ...main, kind: 'constructor' })), /tool/)
  await assert.rejects(decodeShare(pack({ ...main, description: 'x'.repeat(801) })), /share link/)
  await assert.rejects(decodeShare(pack({ ...main, description: 5 })), /share link/)
  await assert.rejects(decodeShare(pack({ ...main, personas: main.personas.slice(1) })), /invalid/)
  const personas = structuredClone(main.personas)
  personas[0].injected = '<script>'
  const result = await decodeShare(pack({ ...main, personas, extra: true }))
  assert.equal('injected' in result.personas[0], false)
  assert.equal('extra' in result, false)
})

test('refuses to encode an invalid result', async () => {
  await assert.rejects(encodeShare({ kind: 'main', description: '', personas: [] }))
})
