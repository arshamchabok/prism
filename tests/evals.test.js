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
import { builders, buildRequest, candidateProblems, compare, grade, report, schedule, signTest, tally, timedCall, verdictFor, outputs } from '../evals/compare.js'
import { CANDIDATES as REAL } from '../evals/candidates.js'
import { apiKey, promptHidden } from '../evals/key.js'
import { preferenceRequest, readPreference } from '../evals/judge.js'
import { COMPARE_GENERATION, COMPARE_INTERVIEW } from '../evals/cases.js'
import { sseEvent } from '../shared/sse.js'
import { EventEmitter } from 'node:events'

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

// ---- comparison mode

const entry = (id, settings = {}) => ({ id, label: id.toUpperCase(), settings })
const CANDIDATES = {
  generation: [entry('live'), entry('opus', { model: 'claude-opus-5-6' })],
  interview: [entry('live'), entry('sonnet', { model: 'claude-sonnet-5' }), entry('terse', { prompt: 'Answer in one sentence.' })],
}

const stream = (model, text) => new Response([
  sseEvent('message_start', { type: 'message_start', message: { model, usage: { input_tokens: 1000, output_tokens: 1 } } }),
  ...[text.slice(0, 40), text.slice(40)].map(part => sseEvent('content_block_delta', { type: 'content_block_delta', delta: { type: 'text_delta', text: part } })),
  sseEvent('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 500, output_tokens_details: { thinking_tokens: 200 } } }),
  sseEvent('message_stop', { type: 'message_stop' }),
].join(''))

// Every generation is a sample; the judge always prefers whichever reply says "claude-opus".
function api(log, { prefer = () => 'tie' } = {}) {
  return async (url, init) => {
    const body = JSON.parse(init.body)
    log.push(body)
    if (!body.stream) {
      const { A, B } = JSON.parse(body.messages[0].content)
      return Response.json({ model: body.model, stop_reason: 'end_turn', usage: { input_tokens: 2000, output_tokens: 300 }, content: [{ type: 'text', text: JSON.stringify({ reason: 'because', winner: prefer(A, B) }) }] })
    }
    const tool = body.output_config?.format ? COMPARE_GENERATION.find(c => body.messages[0].content.includes(c.description)).tool : null
    if (!tool) return stream(body.model, `I would check my binder first. Written by ${body.model} in one plain sentence.`)
    const personas = good(tool)
    personas[0].quote = `${personas[0].quote} ${body.model}`
    return stream(body.model, JSON.stringify({ personas }))
  }
}
const memory = () => { let state = null; const files = {}; return { files, load: async () => state && structuredClone(state), save: async (next, out) => { state = structuredClone(next); Object.assign(files, out) } } }
const options = (extra) => ({ candidates: CANDIDATES, suites: ['generation', 'interview'], judgeModel: 'claude-opus-5-6', live: true, maxUsd: 50, getKey: async () => 'secret-key', log: () => {}, ...extra })

test('compare: rejects candidates that are malformed or whose settings the request ignores', async t => {
  const problems = list => candidateProblems({ generation: list }, ['generation']).join(' | ')
  assert.match(problems([entry('live', { effort: 'low' })]), /empty settings/)
  assert.match(problems([entry('live'), entry('live')]), /not unique/)
  assert.match(problems([entry('live'), entry('x', { temperature: 1 })]), /unknown setting temperature/)
  assert.equal(problems([entry('live'), entry('x', { model: 'claude-opus-5-6', effort: 'high', thinking: { type: 'adaptive' }, maxTokens: 9000, prompt: { main: 'New main prompt.' } })]), '')
  assert.match(problems([entry('live'), entry('x', { effort: 'medium' })]), /same requests as live/)
  assert.match(problems([entry('live'), entry('x', { model: 'claude-unknown' })]), /no price/)
  assert.match(problems([entry('live'), entry('x', { model: 'claude-sonnet-5-6', thinking: { type: 'disabled' } })]), /could not be built/)
  assert.match(candidateProblems(undefined, ['interview']).join(), /no candidates/)
  const { validateRequest } = builders
  t.after(() => { builders.validateRequest = validateRequest })
  builders.validateRequest = body => validateRequest(body)
  assert.match(problems([entry('live'), entry('x', { model: 'claude-opus-5-6' })]), /ignores model/)
})

test('compare: the real candidates build, and a prompt map is resolved by tool', () => {
  assert.deepEqual(candidateProblems(REAL), [])
  for (const test of COMPARE_GENERATION) {
    const payload = buildRequest('generation', test, { prompt: { [test.tool]: `For ${test.tool}` } })
    assert.equal(payload.system[0].text, `For ${test.tool}`)
  }
})

test('compare: every candidate meets every case, and takes turns going first', () => {
  const jobs = schedule(CANDIDATES, ['generation', 'interview'])
  assert.equal(jobs.length, 2 * COMPARE_GENERATION.length + 3 * COMPARE_INTERVIEW.length)
  assert.deepEqual(jobs.slice(0, 4).map(j => j.candidate.id), ['live', 'opus', 'opus', 'live'])
})

test('compare: times the first complete profile and counts thinking in the tokens', async () => {
  let clock = 0
  const payload = { model: 'claude-sonnet-5', max_tokens: 100 }
  const budget = new Budget(1)
  const reply = await timedCall(payload, { key: 'k', budget, suite: 'generation', now: () => clock += 1000, fetchImpl: async () => stream(payload.model, JSON.stringify({ personas: good('main') })) })
  assert.ok(reply.firstSeconds > 0 && reply.firstSeconds < reply.totalSeconds)
  assert.equal(reply.outputTokens, 500)
  assert.equal(reply.thinkingTokens, 200)
  assert.equal(budget.spent, costOf(payload.model, { input_tokens: 1000, output_tokens: 500 }))
  await assert.rejects(timedCall(payload, { key: 'k', budget: new Budget(0), suite: 'generation', fetchImpl: () => assert.fail('over budget') }), /limit/)
  const refused = new Budget(1)
  await assert.rejects(timedCall(payload, { key: 'k', budget: refused, suite: 'interview', fetchImpl: async () => Response.json({ error: { message: 'no' } }, { status: 400 }) }), /400/)
  assert.equal(refused.spent, 0)
})

test('compare: the judge is blind, and its reply is checked', () => {
  const request = preferenceRequest('generation', 'input', 'one', 'two')
  const sent = JSON.parse(request.messages[0].content)
  assert.deepEqual(Object.keys(sent), ['criteria', 'input', 'A', 'B'])
  assert.doesNotMatch(request.messages[0].content, /claude|sonnet|haiku/i)
  const reply = text => ({ stop_reason: 'end_turn', content: [{ type: 'text', text }] })
  assert.equal(readPreference(reply('{"winner":"B","reason":"r"}')).winner, 'B')
  for (const bad of [reply('{"winner":"C","reason":"r"}'), reply('x'), { stop_reason: 'max_tokens' }]) assert.equal(readPreference(bad), null)
})

test('compare: only names a winner when the split is unlikely to be chance', () => {
  assert.equal(signTest(0, 0), 1)
  assert.equal(signTest(8, 0), 2 / 256)
  assert.equal(signTest(3, 3), 1)
  assert.equal(verdictFor(8, 0, 4).text, 'better than live')
  assert.equal(verdictFor(0, 8, 4).text, 'worse than live')
  assert.equal(verdictFor(6, 0, 1).text, 'better than live')
  assert.equal(verdictFor(6, 0, 4).text, 'no clear difference')
  assert.equal(verdictFor(5, 2, 1).text, 'no clear difference')
})

test('compare: an unusable reply is graded as one', () => {
  assert.equal(grade('generation', COMPARE_GENERATION[0], { text: JSON.stringify({ personas: good('main') }), stopReason: 'end_turn' }).usable, true)
  assert.equal(grade('generation', COMPARE_GENERATION[0], { text: '{"personas":[]}', stopReason: 'end_turn' }).usable, false)
  assert.equal(grade('interview', COMPARE_INTERVIEW[0], { text: '', stopReason: 'end_turn' }).usable, false)
})

test('compare: offline prints an estimate and calls nothing', async t => {
  const lines = []
  const { cost } = await compare(options({ live: false, store: memory(), log: line => lines.push(line), getKey: () => assert.fail('asked for a key'), fetchImpl: () => assert.fail('called') }))
  assert.ok(cost.expected > 0 && cost.expected < cost.ceiling)
  assert.match(lines.join('\n'), /--compare --live --max-usd \d+/)
})

test('compare: maps blind verdicts back to the right candidate, and resumes for free', async t => {
  const sent = []
  const store = memory()
  const prefer = (a, b) => JSON.stringify(a).includes('claude-opus') ? 'A' : JSON.stringify(b).includes('claude-opus') ? 'B' : 'tie'
  const { state } = await compare(options({ store, fetchImpl: api(sent, { prefer }) }))
  const [, opus] = tally(state, CANDIDATES, 'generation')
  assert.deepEqual([opus.wins, opus.ties, opus.losses], [8, 0, 0])
  assert.equal(opus.text, 'better than live')
  assert.ok(new Set(Object.values(state.verdicts).map(v => v.shownFirst)).size === 2, 'both orders were used')
  assert.doesNotMatch(JSON.stringify(state) + Object.values(store.files).join(), /secret-key/)
  assert.match(store.files['compare.md'], /8 \/ 0 \/ 0/)
  assert.match(store.files['compare-outputs.md'], /### OPUS/)
  assert.ok(sent.filter(body => body.stream).length === 2 * 8 + 3 * 8)

  const again = []
  const second = await compare(options({ store, fetchImpl: api(again, { prefer }) }))
  assert.equal(again.length, 0)
  assert.equal(second.state.spentUsd, state.spentUsd)

  // A changed candidate is run and judged again; the others are not.
  const changed = { ...CANDIDATES, generation: [CANDIDATES.generation[0], entry('opus', { model: 'claude-opus-5-6', effort: 'high' })] }
  const third = []
  await compare(options({ store, candidates: changed, fetchImpl: api(third, { prefer }) }))
  assert.equal(third.filter(body => body.stream).length, 8)
})

test('compare: stops at the limit, then finishes without repeating calls', async t => {
  const store = memory()
  const first = []
  const { state } = await compare(options({ store, maxUsd: 0.2, fetchImpl: api(first) }))
  assert.match(state.stopped, /limit.*again/)
  assert.ok(state.spentUsd <= 0.2)
  const rest = []
  const done = await compare(options({ store, fetchImpl: api(rest) }))
  assert.equal(done.state.stopped, undefined)
  assert.equal([...first, ...rest].filter(body => body.stream).length, 2 * 8 + 3 * 8)
})

test('key: from the environment, else a hidden prompt, else a clear error', async () => {
  const tty = { isTTY: true }
  assert.equal(await apiKey({ ANTHROPIC_API_KEY: 'env' }, { input: tty, output: tty, ask: () => assert.fail('asked') }), 'env')
  assert.equal(await apiKey({}, { input: tty, output: tty, ask: async () => 'typed' }), 'typed')
  await assert.rejects(apiKey({}, { input: {}, output: tty, ask: () => assert.fail('asked') }), /ANTHROPIC_API_KEY/)

  const input = Object.assign(new EventEmitter(), { setRawMode() {}, setEncoding() {}, resume() {}, pause() {} })
  let shown = ''
  const typed = promptHidden('Key: ', input, { write: text => { shown += text } })
  for (const chunk of ['sk-', 'x', '\b', '\u001b[200~abc\u001b[201~', '\r']) input.emit('data', chunk)
  assert.equal(await typed, 'sk-abc')
  assert.equal(shown, 'Key: \n')
})

test('a key that cannot be sent is refused without being repeated', async () => {
  const tty = { isTTY: true }
  for (const key of ['sk-ant-secret\nrest', 'sk-ant secret', 'sk-ant-sécret']) {
    for (const attempt of [apiKey({ ANTHROPIC_API_KEY: key }), apiKey({}, { input: tty, output: tty, ask: async () => key })]) {
      await assert.rejects(attempt, error => /stray character/.test(error.message) && !error.message.includes('sk-ant'))
    }
  }
  assert.equal(await apiKey({ ANTHROPIC_API_KEY: ' sk-ant-good\n' }), 'sk-ant-good')
  assert.throws(() => parseArgs(['sk-ant-secret']), error => !error.message.includes('secret'))
})
