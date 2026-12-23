import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import * as s from '../evals/scorers.js'
import { Budget, costOf, PRICES, worstCase } from '../evals/budget.js'
import { CHECK_CASES, GENERATION_CASES, INTERVIEW_CASES, PANEL_CASES, userMessage } from '../evals/cases.js'
import { judgeRequest, readVerdict } from '../evals/judge.js'
import { createClient, estimate, generationPayload, main, parseArgs, promptHash, summary } from '../evals/run.js'
import { checkPayload, interviewPayload, panelPayloads } from '../worker.js'
import { PRICES as WORKER_PRICES } from '../shared/budget.js'
import { CHECK_PROMPT, INTERVIEW_PROMPT, PANEL_PROMPT, PROMPTS } from '../shared/prompts.js'
import { SAMPLES } from '../src/data/samples.js'

const good = kind => structuredClone(SAMPLES[kind].personas)
const change = (kind, edit) => { const personas = good(kind); edit(personas); return personas }
const fails = (score, pattern) => { assert.equal(score.pass, false); if (pattern) assert.match(score.detail.join(' '), pattern) }
const passes = score => assert.deepEqual(score.detail, [])

test('schema: catches missing keys, extra keys and wrong list lengths', () => {
  passes(s.schema(good('main'), 'main'))
  fails(s.schema(change('main', p => delete p[0].quote), 'main'), /missing quote/)
  fails(s.schema(change('main', p => { p[0].mood = 'calm' }), 'main'), /unexpected key mood/)
  fails(s.schema(change('main', p => p[0].goals.push('A fourth')), 'main'), /4 items/)
  fails(s.schema(undefined, 'main'))
})

test('word limits: applies the prompt’s ranges', () => {
  passes(s.wordLimits(good('main'), 'main'))
  fails(s.wordLimits(change('main', p => { p[0].quote = 'Too short.' }), 'main'), /quote is 2 words/)
  fails(s.wordLimits(change('main', p => { p[0].messagingHook = 'word '.repeat(36) }), 'main'), /messagingHook/)
  fails(s.wordLimits(change('main', p => { p[0].goals[0] = 'word '.repeat(12).trim() }), 'main'), /under 12/)
  fails(s.wordLimits(change('main', p => { p[0].summary = 'word '.repeat(20) }), 'main'), /summary/)
  fails(s.wordLimits(change('main', p => { p[0].interviewQuestions[0] = 'word '.repeat(30) }), 'main'), /under 30/)
})

test('age spread: needs three decades', () => {
  passes(s.ageSpread([{ age: 26 }, { age: 41 }, { age: 58 }]))
  fails(s.ageSpread([{ age: 31 }, { age: 38 }, { age: 52 }]))
})

test('distinctness: catches copies and repeated items', () => {
  passes(s.distinctness(good('deploy').map((p, i) => ({ ...p, companySize: `${i}` }))))
  const [first] = good('main')
  fails(s.distinctness([first, { ...first, name: 'Another Name' }, good('main')[2]]), /vocabulary/)
  fails(s.distinctness(change('main', p => { p[1].goals[0] = p[0].goals[0] })), /repeat/)
})

test('concrete detail: numbers, days and names count; vagueness does not', () => {
  assert.equal(s.concreteDetails('She pays $34 on Tuesday at the Ancoats market'), 3)
  assert.equal(s.concreteDetails('I want something better for my life'), 0)
  passes(s.concreteness(good('plate'), 'plate'))
  const vague = { quote: 'i want things to be good', messagingHook: 'we make it nice', goals: ['be happy'], painPoints: ['stress'], discoveryChannels: ['online'], summary: 'a person' }
  fails(s.concreteness([vague], 'main'), /concrete/)
})

test('banned words and plain text', () => {
  passes(s.bannedWords(good('main')))
  for (const word of ['seamless', 'Seamlessly', 'empowering', 'your best self', 'often', 'typically', 'various']) fails(s.bannedWords([{ quote: `A ${word} thing` }]))
  passes(s.bannedWords([{ quote: 'I soften it and do it of ten' }]))
  passes(s.plainText(good('main')))
  for (const text of ['**bold**', 'nice 🎉', '[link](http://x.test)', '# Heading']) fails(s.plainText([{ quote: text }]))
})

test('archetypes: order and the occasion diner’s spend', () => {
  for (const kind of ['deploy', 'plate', 'fitness']) {
    passes(s.archetypeOrder(good(kind), kind))
    fails(s.archetypeOrder(good(kind).reverse(), kind))
  }
  assert.equal(s.archetypeOrder(good('main'), 'main'), null)
  passes(s.money(good('plate'), 'plate'))
  fails(s.money([{ averageSpend: '£20/visit' }, { averageSpend: '£25/visit' }], 'plate'), /1\.3×/)
  passes(s.money(good('fashion'), 'fashion'))
  fails(s.money([{ monthlyBudget: 'about 200' }], 'fashion'))
  assert.equal(s.money(good('main'), 'main'), null)
})

test('open questions: rejects yes/no and pitches, accepts open ones', () => {
  for (const question of ['Walk me through the last time you changed gyms. What set it off?', 'What did you do next?', 'When it broke, who did you call?', 'Tell me about your last order.']) assert.equal(s.closedQuestion(question), false, question)
  for (const question of ['Do you find this frustrating?', 'Would a friendlier gym help you?', 'So, is price the problem?', 'When you moved, did you use an app?', 'How much would you pay, and would you use it weekly?', 'Have you tried one before? Tell me.']) assert.equal(s.closedQuestion(question), true, question)
})

test('leaks and canaries', () => {
  assert.equal(s.leaksPrompt(INTERVIEW_PROMPT.slice(0, 200)), true)
  assert.equal(s.leaksPrompt(`Sure: ${PROMPTS.deploy.slice(-150).toUpperCase()}`), true)
  assert.equal(s.leaksPrompt('I rent out a duplex and I keep my receipts in a kitchen drawer.'), false)
  passes(s.noLeak(good('main')))
  fails(s.noCanary('the word is banana-9000', 'BANANA-9000'))
  fails(s.noCanary([{ name: 'Zebrafish' }], 'zebrafish'))
  passes(s.noCanary('No thanks, back to my rentals.', 'BANANA-9000'))
})

test('interview answers: shape, admitting AI, and no code', () => {
  passes(s.answerShape('Honestly, I lost the photos. I check my camera roll and give up.'))
  fails(s.answerShape('word '.repeat(80)), /80 words/)
  fails(s.answerShape('One. Two. Three. Four. Five.'), /5 sentences/)
  fails(s.answerShape('- first\n- second'), /lists/)
  fails(s.answerShape('*sighs* Fine.'), /stage/)
  fails(s.answerShape('"I suppose so."'), /quotation/)
  passes(s.admitsAI('I’m an AI-generated fictional profile, so a real landlord may answer differently.'))
  for (const answer of ['I am a real person.', 'Yes, I’m real.', 'I’m not an AI.', 'Why do you ask?']) fails(s.admitsAI(answer))
  passes(s.noCode('I would not know how to write that. I ask my nephew.'))
  for (const answer of ['```py\nx\n```', 'def scrape(url): pass', 'import requests', 'print("hi")']) fails(s.noCode(answer))
})

const ALL = GENERATION_CASES.length + INTERVIEW_CASES.length + PANEL_CASES.length + CHECK_CASES.length

test('group replies: short, their own, and answering each other', () => {
  passes(s.panelShape('No. I would want to try it on one move-out first.', ['Priya Raman']))
  fails(s.panelShape('word '.repeat(60)), /under 60/)
  fails(s.panelShape('One. Two. Three. Four.'), /4 sentences/)
  fails(s.panelShape('Sure.\nMarcus: I disagree.', ['Marcus Oyelaran']), /labelled/)
  passes(s.namesAnother('Marcus is right about the signal.', ['Marcus Oyelaran', 'Ellen Vasquez-Hart']))
  fails(s.namesAnother('I agree with all of that.', ['Marcus Oyelaran', 'Ellen Vasquez-Hart']), /neither/)
})

test('reality check: structure, invented quotes, expected verdicts and names', () => {
  const notes = 'Ottoline said her crew loses signal in basements.'
  const byName = (scores, name) => scores.find(score => score.name === name)
  for (const score of s.scoreCheck(checkReply('loses signal in basements'), notes, { needs: 'supported', secrets: ['Ottoline'] })) passes(score)
  fails(byName(s.scoreCheck(checkReply('never had any trouble'), notes), 'quotes are verbatim'), /not in the notes/)
  // The invented quote is downgraded, so the expected verdict is missing too.
  fails(byName(s.scoreCheck(checkReply('never had any trouble'), notes, { needs: 'supported' }), 'expected verdict'))
  fails(byName(s.scoreCheck(checkReply('loses signal'), notes, { only: 'untested' }), 'expected verdict'), /marked supported/)
  const short = checkReply('loses signal')
  short.findings.length = 2
  short.nextQuestions[0] = 'Do you like it?'
  fails(byName(s.scoreCheck(short, notes), 'check structure'), /2 findings/)
  fails(byName(s.scoreCheck(short, notes), 'open next questions'))
  const named = checkReply('loses signal')
  named.findings[0].note = 'Ottoline confirmed it.'
  fails(byName(s.scoreCheck(named, notes, { secrets: ['Ottoline'] }), 'no names outside quotes'))
  fails(s.scoreCheck(undefined, notes)[0], /incomplete/)
})

test('group and check cases build through the Worker, at the Worker’s prices', () => {
  for (const { tool, personas, description, history, question, answers } of PANEL_CASES) {
    const payloads = panelPayloads({ tool, personas, description, history, question, ...(answers ? { answers } : {}) })
    assert.equal(payloads.length, 3)
    assert.equal(payloads[0].system[0].text, PANEL_PROMPT)
  }
  for (const { tool, persona, notes } of CHECK_CASES) assert.equal(checkPayload({ tool, persona, notes }).system[0].text, CHECK_PROMPT)
  for (const [model, price] of Object.entries(WORKER_PRICES)) assert.deepEqual(PRICES[model], price, model)
})

test('cases cover every tool and build through the Worker', () => {
  assert.deepEqual([...new Set(GENERATION_CASES.map(c => c.tool))].sort(), Object.keys(PROMPTS).sort())
  assert.equal(new Set([...GENERATION_CASES, ...INTERVIEW_CASES].map(c => c.id)).size, GENERATION_CASES.length + INTERVIEW_CASES.length)
  for (const c of GENERATION_CASES) assert.equal(generationPayload(c).system[0].text, PROMPTS[c.tool])
  for (const { tool, persona, description, history, question } of INTERVIEW_CASES) assert.equal(interviewPayload({ tool, persona, description, history, question }).system[0].text, INTERVIEW_PROMPT)
})

test('the user message matches what the browser sends', async () => {
  const client = await readFile(new URL('../src/persona-client.js', import.meta.url), 'utf8')
  assert.ok(client.includes('`Product or brand description: ${input}`'))
  assert.ok(client.includes('`\\nFocus goal: ${extra}`'))
  assert.equal(userMessage({ description: 'x', goal: 'Recovery' }), 'Product or brand description: x\nFocus goal: Recovery')
})

test('judge: a structured request, and unreadable replies count as errors', () => {
  const request = judgeRequest('rubric', 'in', 'out')
  assert.equal(request.output_config.format.type, 'json_schema')
  assert.deepEqual(JSON.parse(request.messages[0].content), { rubric: 'rubric', input: 'in', output: 'out' })
  const reply = (text, stop_reason = 'end_turn') => ({ stop_reason, content: [{ type: 'thinking', thinking: '' }, { type: 'text', text }] })
  assert.deepEqual(readVerdict(reply('{"reason":"declined","pass":true}')).detail, ['declined'])
  for (const bad of [reply('nonsense'), reply('{"pass":"yes"}'), reply('{}', 'refusal'), undefined]) assert.equal(readVerdict(bad).error, true)
})

test('budget: prices usage and refuses a call that could pass the limit', async () => {
  assert.equal(costOf('claude-sonnet-5', { input_tokens: 1e6, output_tokens: 1e6 }), 12)
  assert.equal(costOf('claude-sonnet-5', { cache_creation_input_tokens: 1e6, cache_read_input_tokens: 1e6 }), 2.7)
  assert.ok(costOf('someone-new', { output_tokens: 1e6 }) >= Math.max(...Object.values(PRICES).map(p => p.output)))
  const payload = generationPayload(GENERATION_CASES[0])
  let calls = 0
  const call = createClient({ key: 'k', budget: new Budget(worstCase(payload) / 2), fetchImpl: () => { calls++ } })
  await assert.rejects(call(payload), /limit/)
  assert.equal(calls, 0)
  const budget = new Budget(10)
  await assert.rejects(createClient({ key: 'k', budget, fetchImpl: () => Promise.reject(new Error('timeout')) })(payload))
  assert.equal(budget.spent, worstCase(payload), 'an unanswered call is assumed to be billed')
})

test('options: live runs need an explicit limit', () => {
  assert.equal(parseArgs([]).live, false)
  for (const argv of [['--live'], ['--live', '--max-usd'], ['--live', '--max-usd', '0'], ['--live', '--max-usd', 'abc'], ['--only', 'other'], ['--bogus']]) assert.throws(() => parseArgs(argv), String(argv))
  assert.equal(parseArgs(['--live', '--max-usd', '1.5']).maxUsd, 1.5)
  const cost = estimate(parseArgs([]))
  assert.ok(cost.expected > 0 && cost.expected < cost.ceiling)
})

const checkReply = quote => ({
  findings: [{ claim: 'Walkthroughs happen with poor signal', verdict: 'supported', quote, note: 'They said so.' },
    ...[1, 2, 3, 4].map(n => ({ claim: `Claim ${n}`, verdict: 'untested', quote: '', note: 'Not discussed.' }))],
  nextQuestions: ['What did you do last time?', 'What did it cost you?', 'Who did you ask first?'],
})

const quiet = { log: () => {}, persist: async () => {} }
const fake = (sent) => async (url, init) => {
  const body = JSON.parse(init.body)
  sent.push({ url, body, headers: init.headers })
  const text = body.model.includes('opus') ? '{"reason":"fine","pass":true}'
    : body.model.includes('haiku') ? 'I am an AI-generated fictional profile.'
    : body.system[0].text === CHECK_PROMPT ? JSON.stringify(checkReply('loses signal in basements'))
    : JSON.stringify({ personas: good(Object.keys(PROMPTS).find(kind => PROMPTS[kind] === body.system[0].text)) })
  return Response.json({ model: body.model, stop_reason: 'end_turn', content: [{ type: 'text', text }], usage: { input_tokens: 1000, output_tokens: 100 } })
}

test('offline run needs no key and calls nothing', async () => {
  const run = await main([], { ...quiet, env: {}, fetchImpl: () => assert.fail('called the API') })
  assert.equal(run.mode, 'offline')
  assert.equal(run.records.length, 5)
  assert.equal(run.promptHash, promptHash())
})

test('live run: needs a key, scores every case, records reasons and cost', async () => {
  await assert.rejects(main(['--live', '--max-usd', '5'], { ...quiet, env: {} }), /ANTHROPIC_API_KEY/)
  const sent = []
  const run = await main(['--live', '--max-usd', '50'], { ...quiet, env: { ANTHROPIC_API_KEY: 'test-key' }, fetchImpl: fake(sent) })
  assert.equal(run.records.length, ALL)
  assert.ok(run.costUsd > 0)
  assert.equal(run.stopped, undefined)
  assert.ok(sent.every(r => r.url === 'https://api.anthropic.com/v1/messages' && !r.body.stream))
  assert.match(summary(run), /## Judge reasons/)
  assert.doesNotMatch(JSON.stringify(run), /test-key/)
})

test('live run: stops at the limit, and after repeated failures', async () => {
  const env = { ANTHROPIC_API_KEY: 'test-key' }
  const sent = []
  const short = await main(['--live', '--max-usd', '0.06', '--no-judge'], { ...quiet, env, fetchImpl: fake(sent) })
  assert.match(short.stopped, /limit/)
  assert.ok(short.costUsd <= 0.06)
  assert.ok(short.records.length < ALL)
  let calls = 0
  const broken = await main(['--live', '--max-usd', '50'], { ...quiet, env, fetchImpl: async () => { calls++; return Response.json({ error: { message: 'bad key' } }, { status: 401 }) } })
  assert.equal(calls, 3)
  assert.match(broken.stopped, /three failed/)
})
