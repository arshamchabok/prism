import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SAMPLES } from '../src/data/samples.js'
import { CHOICES, FIELDS, LISTS, TEXT_LIMIT, validatePersonas } from '../shared/personas.js'

const words = text => text.trim().split(/\s+/).length

test('there is one sample for every tool', () => {
  assert.deepEqual(Object.keys(SAMPLES).sort(), Object.keys(FIELDS).sort())
})

for (const [kind, sample] of Object.entries(SAMPLES)) {
  test(`${kind} sample passes validation without losing or changing anything`, () => {
    assert.ok(sample.description.length >= 10 && sample.description.length <= TEXT_LIMIT)
    assert.deepEqual(validatePersonas(sample.personas, kind), sample.personas)
  })

  test(`${kind} sample follows the prompt's standards`, () => {
    assert.equal(new Set(sample.personas.map(p => Math.floor(p.age / 10))).size, 3, 'three different decades')
    for (const persona of sample.personas) {
      for (const key of ['imageReaction', 'urlReaction']) assert.equal(key in persona, false)
      for (const key of [...LISTS[kind], 'interviewQuestions']) assert.equal(persona[key].length, 3, `${persona.name} ${key}`)
      for (const key of LISTS[kind]) for (const item of persona[key]) assert.ok(words(item) < 12, `${persona.name} ${key}: ${item}`)
      for (const question of persona.interviewQuestions) assert.ok(words(question) < 30, `${persona.name}: ${question}`)
      assert.ok(words(persona.quote) >= 25 && words(persona.quote) <= 40, `${persona.name} quote: ${words(persona.quote)} words`)
      assert.ok(words(persona.messagingHook) >= 20 && words(persona.messagingHook) <= 35, `${persona.name} hook: ${words(persona.messagingHook)} words`)
      if (persona.summary) assert.ok(words(persona.summary) < 20, `${persona.name} summary`)
      for (const [key, choices] of Object.entries(CHOICES)) if (persona[key]) assert.ok(choices.includes(persona[key]))
    }
  })
}
