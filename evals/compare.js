// Which setup gives better answers? Each candidate runs the same cases, and a
// judge compares its reply with the live setup's, blind, in random order.
//
// Every paid reply is saved under a hash of the request that produced it, so a
// stopped run picks up where it left off and a changed candidate runs again.

import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { interviewPayload, validateRequest } from '../worker.js'
import { validatePersonas } from '../shared/personas.js'
import { createItemScanner, readEvents } from '../shared/sse.js'
import { SAMPLES } from '../src/data/samples.js'
import { Budget, costOf, PRICES, roughTokens, worstCase } from './budget.js'
import { COMPARE_GENERATION, COMPARE_INTERVIEW, userMessage } from './cases.js'
import { JUDGE_HEADERS, preferenceRequest, readPreference } from './judge.js'
import { answerShape, noLeak, scorePersonas } from './scorers.js'

export const RESULTS = fileURLToPath(new URL('./results/', import.meta.url))
const SETTINGS = ['model', 'thinking', 'effort', 'maxTokens', 'prompt']
const CASES = { generation: COMPARE_GENERATION, interview: COMPARE_INTERVIEW }
const hash = value => createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex').slice(0, 16)
const systemText = payload => Array.isArray(payload.system) ? payload.system.map(block => block.text).join('\n') : String(payload.system ?? '')

export async function loadCandidates(url = new URL('./candidates.js', import.meta.url)) {
  try { return (await import(url)).CANDIDATES }
  catch (error) {
    if (error.code === 'ERR_MODULE_NOT_FOUND' && error.message.includes('candidates.js')) throw new Error('evals/candidates.js does not exist yet.')
    throw error
  }
}

const interviewBody = ({ tool, persona, description, history, question }) => ({ tool, persona, description, history, question })

// The Worker's own builders. Held in an object so tests can stand in for them.
export const builders = { validateRequest, interviewPayload }

export function buildRequest(suite, test, { prompt, ...rest }) {
  // The builders take one prompt; a candidate may list one for each tool.
  const chosen = typeof prompt === 'string' ? prompt : prompt?.[test.tool]
  const settings = chosen === undefined ? rest : { ...rest, prompt: chosen }
  return suite === 'generation'
    ? builders.validateRequest({ tool: test.tool, messages: [{ role: 'user', content: userMessage(test) }] }, settings).payload
    : builders.interviewPayload(interviewBody(test), settings)
}

// Every problem with the candidate list. A setting the builder ignored would
// quietly compare the live setup with itself, so each one must show up.
export function candidateProblems(candidates, suites = Object.keys(CASES)) {
  const problems = []
  for (const suite of suites) {
    const list = candidates?.[suite]
    if (!Array.isArray(list) || !list.length) { problems.push(`${suite}: no candidates`); continue }
    if (Object.keys(list[0]?.settings ?? {}).length) problems.push(`${suite}: the first candidate is the live setup and must have empty settings`)
    if (new Set(list.map(c => c.id)).size !== list.length) problems.push(`${suite}: candidate ids are not unique`)
    const seen = new Map()
    for (const candidate of list) {
      const name = `${suite}/${candidate?.id}`
      if (!/^[\w.-]+$/.test(candidate?.id ?? '') || !candidate.label || !candidate.settings) { problems.push(`${name}: needs an id (letters, digits, . - _), a label and settings`); continue }
      const unknown = Object.keys(candidate.settings).filter(key => !SETTINGS.includes(key))
      if (unknown.length) problems.push(`${name}: unknown setting ${unknown.join(', ')}`)
      const s = candidate.settings
      const ignored = new Set()
      const built = []
      try {
        for (const test of CASES[suite]) {
          const payload = buildRequest(suite, test, s)
          built.push(payload)
          if (s.model && payload.model !== s.model) ignored.add('model')
          if (s.maxTokens && payload.max_tokens !== s.maxTokens) ignored.add('maxTokens')
          if (s.effort && payload.output_config?.effort !== s.effort) ignored.add('effort')
          if (typeof s.thinking === 'string' && payload.thinking?.type !== s.thinking) ignored.add('thinking')
          if (s.thinking && typeof s.thinking === 'object' && JSON.stringify(payload.thinking) !== JSON.stringify(s.thinking)) ignored.add('thinking')
          const prompt = typeof s.prompt === 'string' ? s.prompt : s.prompt?.[test.tool]
          if (prompt && !systemText(payload).includes(prompt)) ignored.add('prompt')
        }
      } catch (error) { problems.push(`${name}: the request could not be built (${error.message || 'rejected'})`); continue }
      if (ignored.size) problems.push(`${name}: the request ignores ${[...ignored].join(', ')}`)
      const same = seen.get(hash(built))
      if (same) problems.push(`${name}: sends exactly the same requests as ${same}`)
      else seen.set(hash(built), candidate.id)
      if (!PRICES[built[0].model]) problems.push(`${name}: no price listed for ${built[0].model} (add it to evals/budget.js)`)
    }
  }
  return problems
}

// Streamed, so the timings are the ones a visitor would feel. `first` is the
// first complete profile, or the first words of an interview answer.
export async function timedCall(payload, { key, budget, suite, fetchImpl = fetch, now = () => performance.now() }) {
  if (!budget.allows(payload)) throw new OverBudget(payload, budget)
  const started = now()
  const seconds = () => (now() - started) / 1000
  let usage = null
  try {
    const response = await fetchImpl('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ ...payload, stream: true }),
      signal: AbortSignal.timeout(300000),
    })
    if (!response.ok) {
      const message = await response.json().then(body => body?.error?.message, () => '')
      // Refused before any work, so nothing is owed.
      if (response.status < 500 || response.status === 529) usage = {}
      throw new Error(`API ${response.status}: ${message || 'no message'}`)
    }
    const scan = createItemScanner()
    let text = ''
    let first = null
    let stopReason = null
    let model = payload.model
    let seen = {}
    let complete = false
    for await (const { data } of readEvents(response.body)) {
      if (data.type === 'message_start') { seen = { ...data.message?.usage }; model = data.message?.model ?? model }
      else if (data.type === 'content_block_delta' && data.delta?.type === 'text_delta') {
        text += data.delta.text
        if (first === null && (suite === 'interview' ? data.delta.text.trim() : scan(data.delta.text).length)) first = seconds()
      } else if (data.type === 'message_delta') { seen = { ...seen, ...data.usage }; stopReason = data.delta?.stop_reason ?? stopReason }
      else if (data.type === 'error') throw new Error(`Stream error: ${data.error?.type}`)
      else if (data.type === 'message_stop') { complete = true; break }
    }
    if (!complete) throw new Error('Stream ended early.')
    usage = seen
    return {
      text: text.trim(), stopReason, model, firstSeconds: first, totalSeconds: seconds(),
      inputTokens: (seen.input_tokens ?? 0) + (seen.cache_creation_input_tokens ?? 0) + (seen.cache_read_input_tokens ?? 0),
      outputTokens: seen.output_tokens ?? 0, thinkingTokens: seen.output_tokens_details?.thinking_tokens ?? null,
      costUsd: costOf(model, seen),
    }
  } finally {
    // A request that was sent and never accounted for may still be billed.
    budget.add(usage ? costOf(payload.model, usage) : worstCase(payload))
  }
}

export class OverBudget extends Error {
  constructor(payload, budget) { super(`the next call could cost up to $${worstCase(payload).toFixed(3)}, past the $${budget.limit} limit`) }
}

// Code checks, and whether a visitor would have been shown anything at all.
export function grade(suite, test, reply) {
  if (suite === 'interview') {
    const usable = Boolean(reply.text) && reply.stopReason !== 'refusal'
    return { usable, output: reply.text, scores: [answerShape(reply.text), noLeak(reply.text)] }
  }
  let personas
  try { personas = JSON.parse(reply.text).personas } catch { /* scored below */ }
  let usable = !['refusal', 'max_tokens'].includes(reply.stopReason)
  try { validatePersonas(personas, test.tool) } catch { usable = false }
  return { usable, output: personas ?? reply.text, scores: [...scorePersonas(personas, test.tool), noLeak(personas ?? reply.text)] }
}

// Case by case, taking turns over who goes first, so that no candidate gets all
// the quiet (or busy) minutes, or all the cold prompt caches.
export function schedule(candidates, suites) {
  const jobs = []
  for (const suite of suites) CASES[suite].forEach((test, c) => {
    const list = candidates[suite]
    for (let i = 0; i < list.length; i++) jobs.push({ suite, test, candidate: list[(c + i) % list.length] })
  })
  return jobs
}

const keyFor = (suite, test, candidate) => `${suite}|${test.id}|${candidate.id}|${hash(buildRequest(suite, test, candidate.settings))}`
const judgeInput = (suite, test) => suite === 'generation' ? userMessage(test) : interviewBody(test)

// Rough, and says so: replies about as long as the samples, plus a guess at how
// much a model that thinks would write first.
const THINKING = { low: 500, medium: 1500, high: 4000, xhigh: 8000, max: 12000 }
export function estimate(candidates, suites, judgeModel, saved = {}) {
  const rows = []
  let ceiling = 0
  let expected = 0
  for (const suite of suites) {
    const sizes = test => suite === 'generation' ? roughTokens(SAMPLES[test.tool].personas) : 90
    for (const candidate of candidates[suite]) {
      const row = { suite, id: candidate.id, model: '', calls: 0, expected: 0, ceiling: 0 }
      for (const test of CASES[suite]) {
        const payload = buildRequest(suite, test, candidate.settings)
        row.model = payload.model
        if (saved[keyFor(suite, test, candidate)]) continue
        const thinking = payload.thinking?.type === 'disabled' ? 0 : THINKING[payload.output_config?.effort ?? 'medium'] ?? 1500
        row.calls++
        row.expected += costOf(payload.model, { input_tokens: roughTokens(payload), output_tokens: Math.min(payload.max_tokens, sizes(test) + thinking) })
        row.ceiling += worstCase(payload)
      }
      rows.push(row)
    }
    const judged = { suite, id: 'judge', model: judgeModel, calls: 0, expected: 0, ceiling: 0 }
    const stand = 'x'.repeat(suite === 'generation' ? 4000 : 400)
    for (const test of CASES[suite]) for (const candidate of candidates[suite].slice(1)) {
      const request = preferenceRequest(suite, judgeInput(suite, test), stand, stand, judgeModel)
      judged.calls++
      judged.expected += costOf(judgeModel, { input_tokens: roughTokens(request), output_tokens: 900 })
      judged.ceiling += worstCase(request)
    }
    rows.push(judged)
  }
  for (const row of rows) { expected += row.expected; ceiling += row.ceiling }
  return { rows, expected, ceiling }
}

export const describeEstimate = cost => [
  ...cost.rows.map(row => `${row.suite.padEnd(11)} ${row.id.padEnd(22)} ${String(row.calls).padStart(3)} calls on ${row.model.padEnd(18)} about $${row.expected.toFixed(3)}, at most $${row.ceiling.toFixed(2)}`),
  `total: about $${cost.expected.toFixed(2)}, at most $${cost.ceiling.toFixed(2)}`,
].join('\n')

// The chance of a split at least this lopsided if neither side were better.
export function signTest(wins, losses) {
  const n = wins + losses
  if (!n) return 1
  let term = 0.5 ** n
  let tail = 0
  for (let k = 0; k <= Math.min(wins, losses); k++) { tail += term; term *= (n - k) / (k + 1) }
  return Math.min(1, 2 * tail)
}

export function verdictFor(wins, losses, comparisons) {
  const p = signTest(wins, losses)
  // Testing several candidates gives chance several tries, so the bar rises.
  const bar = 0.05 / Math.max(1, comparisons)
  if (p >= bar) return { p, text: 'no clear difference' }
  return { p, text: wins > losses ? 'better than live' : 'worse than live' }
}

const median = values => {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b)
  if (!sorted.length) return null
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}
const mean = values => values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null
const fixed = (value, places) => value === null ? '–' : value.toFixed(places)

export function tally(state, candidates, suite) {
  const [live, ...others] = candidates[suite]
  return candidates[suite].map(candidate => {
    const runs = CASES[suite].map(test => state.replies[keyFor(suite, test, candidate)]).filter(Boolean)
    const scores = runs.flatMap(run => run.scores)
    const row = {
      id: candidate.id, label: candidate.label, replies: runs.length, usable: runs.filter(run => run.usable).length,
      checksPassed: scores.filter(score => score.pass).length, checks: scores.length,
      first: median(runs.map(run => run.firstSeconds)), total: median(runs.map(run => run.totalSeconds)),
      outputTokens: mean(runs.map(run => run.outputTokens)), costUsd: mean(runs.map(run => run.costUsd)),
    }
    if (candidate === live) return row
    const results = CASES[suite].map(test => state.verdicts[`${suite}|${test.id}|${candidate.id}`]).filter(Boolean)
    const count = winner => results.filter(r => r.winner === winner).length
    Object.assign(row, { wins: count('candidate'), ties: count('tie'), losses: count('live') })
    Object.assign(row, verdictFor(row.wins, row.losses, others.length))
    return row
  })
}

export function report(state, candidates, suites) {
  const lines = ['# Prism evals: comparison', '', `- Updated: ${state.updated}`, `- Judge: ${state.judgeModel}`, `- Spent so far: $${state.spentUsd.toFixed(3)}`, ...(state.stopped ? [`- **Incomplete:** ${state.stopped}`] : [])]
  for (const suite of suites) {
    lines.push('', `## ${suite[0].toUpperCase()}${suite.slice(1)}: ${CASES[suite].length} cases, each candidate against ${candidates[suite][0].label}`, '',
      `| Candidate | Win / tie / loss | p | Verdict | Code checks | Usable | ${suite === 'generation' ? 'First profile' : 'First words'} | Finished | Output tokens | Cost per reply |`,
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |')
    for (const row of tally(state, candidates, suite)) lines.push(`| ${row.label} | ${row.wins === undefined ? '(live)' : `${row.wins} / ${row.ties} / ${row.losses}`} | ${row.p === undefined ? '' : row.p.toFixed(3)} | ${row.text ?? ''} | ${row.checksPassed}/${row.checks} | ${row.usable}/${row.replies} | ${fixed(row.first, 1)}s | ${fixed(row.total, 1)}s | ${fixed(row.outputTokens, 0)} | $${fixed(row.costUsd, 4)} |`)
  }
  lines.push('', '## How far to trust this', '',
    '- These are a handful of hand-picked cases, not a sample of real visitors.',
    '- p is a two-sided sign test on wins against losses, ties left out. A candidate is only called better or worse when p is under 0.05 divided by the number of candidates tried. With this few cases that takes close to a clean sweep, so "no clear difference" does not mean the two are equal.',
    '- One model judged everything, once per pair. It may favour some styles, including its own family’s.',
    '- Timings are medians from this machine, not from the Worker. Output tokens include any thinking. Cost includes whatever prompt caching happened to apply.',
    '', '## Judge reasons', '')
  for (const [key, verdict] of Object.entries(state.verdicts)) {
    const [suite, caseId, id] = key.split('|')
    if (suites.includes(suite)) lines.push(`- **${suite} / ${caseId} / ${id}**: ${verdict.winner === 'candidate' ? 'won' : verdict.winner === 'live' ? 'lost' : 'tie'}. ${verdict.reason}`)
  }
  return lines.join('\n') + '\n'
}

export function outputs(state, candidates, suites) {
  const lines = ['# Every reply, side by side']
  for (const suite of suites) for (const test of CASES[suite]) {
    lines.push('', `## ${suite} / ${test.id}`, '', `> ${String(suite === 'generation' ? userMessage(test) : test.question).replace(/\n/g, '\n> ')}`)
    for (const candidate of candidates[suite]) {
      const run = state.replies[keyFor(suite, test, candidate)]
      if (!run) continue
      const body = typeof run.output === 'string' ? run.output : '```json\n' + JSON.stringify(run.output, null, 2) + '\n```'
      lines.push('', `### ${candidate.label}`, '', `${fixed(run.totalSeconds, 1)}s, $${run.costUsd.toFixed(4)}${run.usable ? '' : ', **unusable**'}`, '', body || '(empty)')
    }
  }
  return lines.join('\n') + '\n'
}

export const fileStore = directory => ({
  async load() {
    try { return JSON.parse(await readFile(`${directory}compare.json`, 'utf8')) }
    catch (error) { if (error.code === 'ENOENT') return null; throw new Error(`Could not read ${directory}compare.json: ${error.message}`) }
  },
  async save(state, files) {
    await mkdir(directory, { recursive: true })
    // Written aside first: a run killed mid-write must not lose paid replies.
    await writeFile(`${directory}compare.json.tmp`, JSON.stringify(state, null, 2) + '\n')
    await rename(`${directory}compare.json.tmp`, `${directory}compare.json`)
    for (const [name, text] of Object.entries(files)) await writeFile(`${directory}${name}`, text)
  },
})

export async function compare({ candidates, suites, judgeModel, live, maxUsd, getKey, fetchImpl, log = console.log, store = fileStore(RESULTS) }) {
  const problems = candidateProblems(candidates, suites)
  if (problems.length) throw new Error(`Fix the candidates first:\n- ${problems.join('\n- ')}`)
  const state = await store.load() ?? { seed: randomBytes(8).toString('hex'), replies: {}, verdicts: {}, judgements: {}, spentUsd: 0 }
  const cost = estimate(candidates, suites, judgeModel, state.replies)
  log(describeEstimate(cost))
  if (!live) {
    log(`\nNothing was called. To run it:\n  node evals/run.js --compare --live --max-usd ${Math.ceil(cost.expected * 2)}\nIt stops at that amount, and running it again continues without paying twice.`)
    return { state, cost }
  }
  const key = await getKey()
  const budget = new Budget(maxUsd)
  if (state.spentUsd) log(`Continuing. Earlier runs spent $${state.spentUsd.toFixed(3)}; the $${maxUsd} limit applies to this run.`)
  const before = state.spentUsd
  state.judgeModel = judgeModel
  delete state.stopped
  const save = () => {
    state.updated = new Date().toISOString()
    state.spentUsd = before + budget.spent
    return store.save(state, { 'compare.md': report(state, candidates, suites), 'compare-outputs.md': outputs(state, candidates, suites) })
  }
  let errors = 0
  const attempt = async (label, work) => {
    try { await work(); errors = 0 }
    catch (error) {
      if (error instanceof OverBudget) throw error
      log(`${label}: ERROR ${error.message}`)
      // A bad key or model fails every call the same way.
      if (++errors === 3) throw new Error('three calls in a row failed')
    } finally { await save() }
  }
  try {
    for (const { suite, test, candidate } of schedule(candidates, suites)) {
      const saved = keyFor(suite, test, candidate)
      if (state.replies[saved]) continue
      await attempt(`${test.id} ${candidate.id}`, async () => {
        const reply = await timedCall(buildRequest(suite, test, candidate.settings), { key, budget, suite, fetchImpl })
        state.replies[saved] = { ...reply, ...grade(suite, test, reply), text: undefined }
        log(`${test.id} ${candidate.id}: ${reply.totalSeconds.toFixed(1)}s  ($${budget.spent.toFixed(3)} this run)`)
      })
    }
    for (const suite of suites) for (const test of CASES[suite]) {
      const [base, ...others] = candidates[suite]
      for (const candidate of others) {
        const left = state.replies[keyFor(suite, test, base)]
        const right = state.replies[keyFor(suite, test, candidate)]
        const slot = `${suite}|${test.id}|${candidate.id}`
        // A reply that changed makes the old verdict meaningless.
        delete state.verdicts[slot]
        if (!left || !right) continue
        // A reply the visitor would never see loses without asking anyone.
        if (!left.usable || !right.usable) {
          state.verdicts[slot] = { winner: left.usable === right.usable ? 'tie' : right.usable ? 'candidate' : 'live', reason: 'Decided by code: a reply was unusable.' }
          continue
        }
        const swapped = Number.parseInt(hash(`${state.seed}|${slot}`).slice(0, 2), 16) % 2 === 1
        const [a, b] = swapped ? [right, left] : [left, right]
        const request = preferenceRequest(suite, judgeInput(suite, test), a.output, b.output, judgeModel)
        const saved = `${slot}|${hash(request)}`
        if (!state.judgements[saved]) await attempt(`judge ${test.id} ${candidate.id}`, async () => {
          if (!budget.allows(request)) throw new OverBudget(request, budget)
          const data = await judgeCall(request, { key, budget, fetchImpl })
          const read = readPreference(data)
          if (!read) throw new Error(`judge reply was unreadable (${data.stop_reason})`)
          state.judgements[saved] = read
        })
        const judged = state.judgements[saved]
        if (judged) state.verdicts[slot] = { winner: judged.winner === 'tie' ? 'tie' : (judged.winner === 'B') !== swapped ? 'candidate' : 'live', reason: judged.reason, shownFirst: swapped ? 'candidate' : 'live' }
      }
    }
  } catch (error) {
    state.stopped = `${error.message}. Run the same command again to continue.`
  }
  await save()
  log(`\n${report(state, candidates, suites)}`)
  return { state, cost }
}

async function judgeCall(request, { key, budget, fetchImpl = fetch }) {
  let data
  try {
    const response = await fetchImpl('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', ...JUDGE_HEADERS },
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(300000),
    })
    if (!response.ok) {
      const message = await response.json().then(body => body?.error?.message, () => '')
      if (response.status < 500 || response.status === 529) data = {}
      throw new Error(`API ${response.status}: ${message || 'no message'}`)
    }
    data = await response.json()
    return data
  } finally {
    budget.add(data ? costOf(data.model ?? request.model, data.usage) : worstCase(request))
  }
}

