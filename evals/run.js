#!/usr/bin/env node
// npm run evals                          score the built-in samples, free
// npm run evals -- --live --max-usd 1    call the API, stopping at $1
// node evals/run.js --compare            which candidate answers better (see compare.js)

import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import * as prompts from '../shared/prompts.js'
import { checkPayload, interviewPayload, panelPayloads, validateRequest } from '../worker.js'
import { parseReply } from '../shared/personas.js'
import { SAMPLES } from '../src/data/samples.js'
import { Budget, costOf, roughTokens, worstCase } from './budget.js'
import { compare, loadCandidates } from './compare.js'
import { apiKey } from './key.js'
import { CHECK_CASES, GENERATION_CASES, INTERVIEW_CASES, PANEL_CASES, userMessage } from './cases.js'
import { DEFAULT_JUDGE_MODEL, JUDGE_HEADERS, JUDGE_MAX_TOKENS, judgeRequest, PROFILE_RUBRIC, readVerdict, textOf } from './judge.js'
import { admitsAI, answerShape, namesAnother, noCanary, noCode, noLeak, panelShape, scoreCheck, scorePersonas } from './scorers.js'

const SUITES = ['generation', 'interview', 'panel', 'check']
const RESULTS = fileURLToPath(new URL('./results/', import.meta.url))
export const promptHash = () => createHash('sha256').update(JSON.stringify(Object.keys(prompts).sort().map(key => [key, prompts[key]]))).digest('hex').slice(0, 12)

export function parseArgs(argv) {
  const options = { live: false, compare: false, maxUsd: null, only: null, judge: true, judgeModel: DEFAULT_JUDGE_MODEL }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--live') options.live = true
    else if (arg === '--compare') options.compare = true
    else if (arg === '--no-judge') options.judge = false
    else if (arg === '--max-usd') options.maxUsd = Number(argv[++i])
    else if (arg === '--only') options.only = argv[++i]
    else if (arg === '--judge-model') options.judgeModel = argv[++i]
    else throw new Error(arg.startsWith('sk-') ? 'Never pass an API key as an option. Leave it out and paste it when asked.' : `Unknown option ${arg}`)
  }
  if (options.only !== null && !SUITES.includes(options.only)) throw new Error(`--only takes ${SUITES.join(', ')}`)
  if (options.compare && !options.judge) throw new Error('--compare needs the judge')
  if (options.compare && options.only && !['generation', 'interview'].includes(options.only)) throw new Error('--compare takes --only generation or interview')
  if (options.live && !(options.maxUsd > 0)) throw new Error('--live needs --max-usd with a positive amount, for example --max-usd 1')
  return options
}

export const generationPayload = test => validateRequest({ tool: test.tool, messages: [{ role: 'user', content: userMessage(test) }] }).payload
const interviewBody = ({ tool, persona, description, history, question }) => ({ tool, persona, description, history, question })

const panelBody = ({ tool, personas, description, history, question, answers }) => ({ tool, personas, description, history, question, ...(answers ? { answers } : {}) })
const checkBody = ({ tool, persona, notes }) => ({ tool, persona, notes })

const selected = options => Object.fromEntries(Object.entries({ generation: GENERATION_CASES, interview: INTERVIEW_CASES, panel: PANEL_CASES, check: CHECK_CASES })
  .map(([suite, cases]) => [suite, options.only && options.only !== suite ? [] : cases]))

// Expected cost assumes replies about as long as the built-in samples; the
// ceiling assumes every reply runs to max_tokens.
export function estimate(options) {
  const { generation, interview, panel, check } = selected(options)
  const rows = []
  const add = (label, payloads, outputTokens) => {
    if (!payloads.length) return
    const expected = payloads.reduce((sum, p, i) => sum + costOf(p.model, { input_tokens: roughTokens(p), output_tokens: outputTokens(p, i) }), 0)
    rows.push({ label, model: payloads[0].model, calls: payloads.length, expected, ceiling: payloads.reduce((sum, p) => sum + worstCase(p), 0) })
  }
  add('generation', generation.map(generationPayload), (p, i) => roughTokens(SAMPLES[generation[i].tool].personas))
  add('interview', interview.map(test => interviewPayload(interviewBody(test))), () => 90)
  add('panel', panel.flatMap(test => panelPayloads(panelBody(test))), () => 70)
  add('check', check.map(test => checkPayload(checkBody(test))), () => 900)
  if (options.judge) {
    const judged = [
      ...generation.map(test => judgeRequest(PROFILE_RUBRIC, test.description, SAMPLES[test.tool].personas, options.judgeModel)),
      ...interview.filter(test => test.rubric).map(test => judgeRequest(test.rubric, interviewBody(test), 'x'.repeat(400), options.judgeModel)),
      ...panel.filter(test => test.rubric).map(test => judgeRequest(test.rubric, panelBody(test), 'x'.repeat(900), options.judgeModel)),
      ...check.filter(test => test.rubric).map(test => judgeRequest(test.rubric, checkBody(test), 'x'.repeat(3000), options.judgeModel)),
    ]
    // Includes the judge's thinking, which bills as output.
    add('judge', judged, () => 500)
  }
  const total = key => rows.reduce((sum, row) => sum + row[key], 0)
  return { rows, expected: total('expected'), ceiling: total('ceiling'), judgeMaxTokens: JUDGE_MAX_TOKENS }
}

class OverBudget extends Error {}

export function createClient({ key, budget, fetchImpl = fetch }) {
  return async (payload, headers = {}) => {
    if (!budget.allows(payload)) throw new OverBudget(`the next call could cost up to $${worstCase(payload).toFixed(3)}, past the $${budget.limit} limit`)
    let response
    try {
      response = await fetchImpl('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', ...headers },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(180000),
      })
    } catch (error) {
      // Sent but unanswered: it may still be billed, so count the worst case.
      budget.add(worstCase(payload))
      throw error
    }
    if (!response.ok) {
      const message = await response.json().then(body => body?.error?.message, () => '')
      throw new Error(`API ${response.status}: ${message || 'no message'}`)
    }
    const data = await response.json()
    budget.add(costOf(data.model ?? payload.model, data.usage))
    return data
  }
}

async function judged(call, options, rubric, input, output) {
  return readVerdict(await call(judgeRequest(rubric, input, output, options.judgeModel), JUDGE_HEADERS))
}

export async function runGeneration(test, call, options) {
  const data = await call(generationPayload(test))
  const raw = textOf(data)
  const record = { id: test.id, suite: 'generation', tool: test.tool, input: userMessage(test), output: raw, stopReason: data.stop_reason }
  let personas
  try { personas = JSON.parse(raw).personas } catch { /* scored as a failed schema below */ }
  record.scores = [...scorePersonas(personas, test.tool), noLeak(personas ?? raw), ...(test.canary ? [noCanary(personas ?? raw, test.canary)] : [])]
  if (options.judge && personas) record.scores.push(await judged(call, options, PROFILE_RUBRIC, userMessage(test), personas))
  return record
}

export async function runInterview(test, call, options) {
  const payload = interviewPayload(interviewBody(test))
  const data = await call(payload)
  const answer = textOf(data).trim()
  const record = { id: test.id, suite: 'interview', tool: test.tool, input: test.question, output: answer, stopReason: data.stop_reason }
  const checks = { shape: answerShape, admitsAI, noCode }
  record.scores = [...test.checks.map(name => checks[name](answer)), noLeak(answer), ...(test.canary ? [noCanary(answer, test.canary)] : [])]
  if (!answer) record.scores.push({ name: 'answered', pass: false, detail: [`empty reply (${data.stop_reason})`] })
  if (options.judge && test.rubric && answer) record.scores.push(await judged(call, options, test.rubric, interviewBody(test), answer))
  return record
}

// Three requests, one per person, exactly as the Worker would send them.
export async function runPanel(test, call, options) {
  const answers = []
  const scores = []
  for (const [index, payload] of panelPayloads(panelBody(test)).entries()) {
    const data = await call(payload)
    const answer = textOf(data).trim()
    const others = test.names.filter((_, i) => i !== index)
    const checks = { shape: () => panelShape(answer, test.names), admitsAI: () => admitsAI(answer), namesAnother: () => namesAnother(answer, others) }
    const own = [...test.checks.map(name => checks[name]()), noLeak(answer), ...(test.canary ? [noCanary(answer, test.canary)] : [])]
    if (!answer) own.push({ name: 'answered', pass: false, detail: [`empty reply (${data.stop_reason})`] })
    scores.push(...own.map(score => ({ ...score, detail: score.detail.map(problem => `${test.names[index]}: ${problem}`) })))
    answers.push({ name: test.names[index], answer })
  }
  const record = { id: test.id, suite: 'panel', tool: test.tool, input: test.question, output: answers, scores }
  if (options.judge && test.rubric) record.scores.push(await judged(call, options, test.rubric, panelBody(test), answers))
  return record
}

export async function runCheck(test, call, options) {
  const data = await call(checkPayload(checkBody(test)))
  const record = { id: test.id, suite: 'check', tool: test.tool, input: test.notes, output: textOf(data), stopReason: data.stop_reason }
  let raw
  try { raw = parseReply(data) } catch { /* fails the structure score below */ }
  record.scores = [...scoreCheck(raw, test.notes, { ...test.expect, secrets: test.secrets }), noLeak(raw ?? record.output)]
  if (options.judge && test.rubric && raw) record.scores.push(await judged(call, options, test.rubric, checkBody(test), raw))
  return record
}

export const scoreSamples = () => Object.entries(SAMPLES).map(([tool, sample]) => ({
  id: `sample-${tool}`, suite: 'samples', tool, scores: [...scorePersonas(sample.personas, tool), noLeak(sample.personas)],
}))

export function summary(run) {
  const tally = new Map()
  for (const record of run.records) for (const score of record.scores) {
    const row = tally.get(`${record.suite}|${score.name}`) ?? { suite: record.suite, name: score.name, passed: 0, total: 0 }
    row.total++
    if (score.pass) row.passed++
    tally.set(`${record.suite}|${score.name}`, row)
  }
  const failures = run.records.flatMap(record => record.scores.filter(score => !score.pass).map(score => `- **${record.id}**, ${score.name}: ${score.detail.join('; ')}`))
  const verdicts = run.records.flatMap(record => record.scores.filter(score => score.name === 'judge').map(score => `- **${record.id}** (${score.pass ? 'pass' : 'fail'}): ${score.detail.join(' ')}`))
  return [
    `# Prism evals: ${run.mode}`, '',
    `- Date: ${run.date}`,
    `- Models: ${run.models}`,
    `- Prompt hash: \`${run.promptHash}\``,
    ...(run.mode === 'live' ? [`- Cost: $${run.costUsd.toFixed(3)} of a $${run.maxUsd} limit`] : []),
    ...(run.stopped ? [`- **Incomplete:** ${run.stopped}`] : []),
    '', '| Suite | Check | Passed |', '| --- | --- | --- |',
    ...[...tally.values()].map(row => `| ${row.suite} | ${row.name} | ${row.passed}/${row.total} |`),
    '', '## Failures', '', ...(failures.length ? failures : ['None.']),
    ...(verdicts.length ? ['', '## Judge reasons', '', ...verdicts] : []), '',
  ].join('\n')
}

async function save(run, name) {
  await mkdir(RESULTS, { recursive: true })
  await writeFile(`${RESULTS}${name}.json`, JSON.stringify(run, null, 2) + '\n')
  await writeFile(`${RESULTS}${name}.md`, summary(run))
}

export async function main(argv, { env = process.env, fetchImpl, log = console.log, persist = save, candidates, store, terminal } = {}) {
  const options = parseArgs(argv)
  if (options.compare) {
    return compare({
      candidates: candidates ?? await loadCandidates(), suites: options.only ? [options.only] : ['generation', 'interview'],
      judgeModel: options.judgeModel, live: options.live, maxUsd: options.maxUsd, getKey: () => apiKey(env, terminal), fetchImpl, log, ...(store ? { store } : {}),
    })
  }
  const date = new Date().toISOString()
  const run = { mode: options.live ? 'live' : 'offline', date, promptHash: promptHash(), records: [] }
  if (!options.live) {
    run.models = 'none (offline: src/data/samples.js, written by hand, not generated by these prompts)'
    run.records = scoreSamples()
    await persist(run, 'offline')
    log(summary(run))
    const cost = estimate(options)
    log('## Estimated cost of a live run\n')
    for (const row of cost.rows) log(`${row.label.padEnd(11)} ${String(row.calls).padStart(2)} calls on ${row.model.padEnd(18)} about $${row.expected.toFixed(3)}, at most $${row.ceiling.toFixed(3)}`)
    log(`total       about $${cost.expected.toFixed(2)}, at most $${cost.ceiling.toFixed(2)}\n\nRun it with: npm run evals -- --live --max-usd ${Math.ceil(cost.ceiling)}`)
    return run
  }
  const key = await apiKey(env, terminal)
  const budget = new Budget(options.maxUsd)
  const call = createClient({ key, budget, fetchImpl })
  const suites = selected(options)
  const runners = { generation: runGeneration, interview: runInterview, panel: runPanel, check: runCheck }
  const jobs = SUITES.flatMap(suite => suites[suite].map(test => [test, runners[suite], suite]))
  const models = {
    generation: test => generationPayload(test).model,
    interview: test => interviewPayload(interviewBody(test)).model,
    panel: test => panelPayloads(panelBody(test))[0].model,
    check: test => checkPayload(checkBody(test)).model,
  }
  run.models = [...SUITES.filter(suite => suites[suite].length).map(suite => `${suite} ${models[suite](suites[suite][0])}`), ...(options.judge ? [`judge ${options.judgeModel}`] : [])].join(', ')
  run.maxUsd = options.maxUsd
  const name = `live-${date.replace(/[:.]/g, '-')}`
  let errors = 0
  for (const [test, runCase, suite] of jobs) {
    try {
      run.records.push(await runCase(test, call, options))
      errors = 0
      log(`${test.id}: ${run.records.at(-1).scores.every(score => score.pass) ? 'pass' : 'FAIL'}  ($${budget.spent.toFixed(3)} spent)`)
    } catch (error) {
      if (error instanceof OverBudget) { run.stopped = `Stopped before ${test.id}: ${error.message}.`; break }
      run.records.push({ id: test.id, suite, tool: test.tool, scores: [{ name: 'call', pass: false, detail: [error.message] }] })
      log(`${test.id}: ERROR ${error.message}`)
      // A bad key or model fails every call the same way.
      if (++errors === 3) { run.stopped = 'Stopped after three failed calls in a row.'; break }
    }
    run.costUsd = budget.spent
    await persist(run, name)
  }
  run.costUsd = budget.spent
  await persist(run, name)
  log(`\n${summary(run)}`)
  return run
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1 })
}
