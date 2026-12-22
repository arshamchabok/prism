import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cleanUrl, parsePersonas, validatePersonas } from '../shared/personas.js'
import { apiResponse, personas } from './fixtures.js'

test('validates each tool and rejects shapes that would crash React', () => {
  for (const kind of ['main', 'fashion', 'deploy', 'plate', 'fitness']) assert.equal(parsePersonas(apiResponse(kind), kind).length, 3)
  for (const field of ['name', 'age', 'goals', 'quote']) {
    const data = personas('main')
    data[0][field] = { unsafe: 'object' }
    assert.throws(() => validatePersonas(data, 'main'))
  }
  assert.throws(() => validatePersonas([null, null, null], 'main'))
  assert.throws(() => validatePersonas(personas('main').slice(1), 'main'))
  assert.throws(() => parsePersonas({ ...apiResponse('main'), stop_reason: 'max_tokens' }, 'main'))
  const fenced = apiResponse('main')
  fenced.content[0].text = '```json\n' + fenced.content[0].text + '\n```'
  assert.equal(parsePersonas(fenced, 'main').length, 3)
})

test('removes query tokens and fragments and rejects credential-bearing URLs', () => {
  assert.equal(cleanUrl('https://example.com/product?token=secret#private'), 'https://example.com/product')
  for (const url of ['javascript:alert(1)', 'https://user:password@example.com', 'not a url', 'file:///private']) assert.throws(() => cleanUrl(url))
  assert.equal(cleanUrl(''), '')
})

test('keeps valid interview questions and tolerates missing or malformed ones', () => {
  for (const kind of ['main', 'fashion', 'deploy', 'plate', 'fitness']) assert.equal(validatePersonas(personas(kind), kind)[0].interviewQuestions.length, 3)
  for (const value of [undefined, null, 'one string', [], ['only', 'two'], ['a', '', 'c'], [{}, {}, {}]]) {
    const data = personas('main').map(persona => ({ ...persona, interviewQuestions: value }))
    assert.equal('interviewQuestions' in validatePersonas(data, 'main')[0], false)
  }
})

test('repairs harmless deviations and drops unknown keys', () => {
  const data = personas('deploy')
  data[0].buyingRole = 'economic buyer'
  data[0].goals = [' one ', 'two', 'three', 'four']
  data[0].extra = '<script>'
  const [first] = validatePersonas(data, 'deploy')
  assert.equal(first.buyingRole, 'Economic Buyer')
  assert.deepEqual(first.goals, ['one', 'two', 'three'])
  assert.equal(first.extra, undefined)
  data[0].goals = ['one', 'two']
  assert.throws(() => validatePersonas(data, 'deploy'))
})

test('reads wrapped and bare replies and reports a refusal', () => {
  const wrapped = { content: [{ type: 'text', text: JSON.stringify({ personas: personas('main') }) }], stop_reason: 'end_turn' }
  assert.equal(parsePersonas(wrapped, 'main').length, 3)
  for (const text of ['{}', 'null', '"text"', '']) assert.throws(() => parsePersonas({ content: [{ type: 'text', text }] }, 'main'), /AI returned/)
  assert.throws(() => parsePersonas({ content: [], stop_reason: 'refusal' }, 'main'), /declined/)
})
