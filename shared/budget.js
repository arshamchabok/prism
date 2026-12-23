// The spending caps: per day, per month, and per visitor per day. Rate limits are
// per Cloudflare location and reset every minute, so they slow abuse without
// bounding the bill. These do.
//
// The most a request could cost is reserved before Anthropic is called, and
// corrected to what was actually billed afterwards. A request whose real cost
// never arrives keeps its full reservation, so the total can only run high.
//
// Amounts are whole micro-dollars. A price in dollars per million tokens is the
// same number in micro-dollars per token.
export const PRICES = {
  'claude-sonnet-5': { input: 2, output: 10 },
  'claude-sonnet-5-6': { input: 2, output: 10 },
  'claude-opus-5-6': { input: 4, output: 20 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
}
// Haiku 5.5 costs five times as much once a prompt passes this many tokens.
const LONG_PROMPT = 100000
const LONG_PRICES = { 'claude-haiku-5-5': { input: 0.5, output: 2.5 } }
// Shares of the input price. The newest models read from the cache for half as much.
const CACHE_WRITE = 1.25
const CACHE_READ = 0.1
const CHEAPER_CACHE_READ = { 'claude-sonnet-5-6': 0.05, 'claude-opus-5-6': 0.05 }
// The most a single image is billed as on these models is 4,784 tokens.
const IMAGE_TOKENS = 5000
// Room for what the API adds itself, such as the structured output instructions.
const OVERHEAD_TOKENS = 1000

const priceOf = (model, promptTokens) => {
  if (!Object.hasOwn(PRICES, model)) throw new Error(`No price for ${model}.`)
  return promptTokens > LONG_PROMPT && LONG_PRICES[model] || PRICES[model]
}

// A token covers at least one byte, so the byte length bounds the token count
// in any language. Ordinary English comes in at about a quarter of it.
export function ceilingOf(payload) {
  let images = 0
  const text = JSON.stringify(payload, (key, value) => {
    if (value?.type === 'image') { images++; return undefined }
    return value
  })
  const input = new TextEncoder().encode(text).length + images * IMAGE_TOKENS + OVERHEAD_TOKENS
  const price = priceOf(payload.model, input)
  return Math.ceil(input * price.input * CACHE_WRITE + payload.max_tokens * price.output)
}

// Null when the usage is unusable, which leaves the reservation standing.
export function costOf(model, usage) {
  if (!Number.isFinite(usage?.input_tokens) || !Number.isFinite(usage?.output_tokens)) return null
  const written = usage.cache_creation_input_tokens || 0
  const read = usage.cache_read_input_tokens || 0
  const price = priceOf(model, usage.input_tokens + written + read)
  const input = usage.input_tokens + written * CACHE_WRITE + read * (CHEAPER_CACHE_READ[model] ?? CACHE_READ)
  return Math.ceil(input * price.input + usage.output_tokens * price.output)
}

const dayOf = now => new Date(now).toISOString().slice(0, 10)
const resetOf = day => new Date(Date.parse(day) + 86400000).toISOString()
const monthEnd = month => { const [year, number] = month.split('-').map(Number); return new Date(Date.UTC(year, number, 1)).toISOString() }

// Clocks can step back a little. Just after midnight that would look like a
// change of day and wipe the new total, so a day that has begun stays begun.
const CLOCK_DRIFT = 3600000
const currentDay = (today, now) => {
  const ahead = today ? Date.parse(today.day) - now : 0
  return ahead > 0 && ahead <= CLOCK_DRIFT ? today.day : dayOf(now)
}

// Tells visitors apart for one day without keeping an address. The random salt is
// replaced on the next day Prism is used, and yesterday's ids mean nothing then.
export async function visitorId(store, address, now = Date.now()) {
  let salt = store.get('salt')
  const day = currentDay(salt, now)
  if (salt?.day !== day) store.put('salt', salt = { day, value: crypto.randomUUID() })
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt.value}|${address}`))
  return Array.from(new Uint8Array(digest, 0, 8), byte => byte.toString(16).padStart(2, '0')).join('')
}

// In whole micro-dollars. A missing or mistyped limit is an error, not "no limit".
function limitOf(limits, name) {
  const value = limits?.[name]
  const dollars = typeof value === 'string' && !value.trim() ? NaN : Number(value ?? NaN)
  if (!(dollars >= 0 && dollars < Infinity)) throw new Error(`The ${name} budget is not a valid amount.`)
  return Math.floor(dollars * 1e6)
}

// The two operations below run inside the one Durable Object that holds the
// totals. They never wait on anything, so requests cannot interleave in them.
// `store` is its synchronous key-value storage. It holds this month's total, and
// today's with a share for each visitor who has spent anything; the day's limit
// is also what keeps that list short.
export function reserve(store, amount, limits, visitor, now = Date.now()) {
  const [perDay, perMonth, perVisitor] = ['day', 'month', 'visitor'].map(name => limitOf(limits, name))
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('Invalid reservation.')
  if (!visitor || typeof visitor !== 'string') throw new Error('Invalid visitor.')
  let today = store.get('today')
  const day = currentDay(today, now)
  if (today?.day !== day) today = { day, spent: 0 }
  const month = day.slice(0, 7)
  let total = store.get('month')
  // The first month starts from what the daily ledger had already counted.
  if (total?.month !== month) total = { month, spent: today.spent }
  const visitors = { ...today.visitors }
  const own = Object.hasOwn(visitors, visitor) ? visitors[visitor] : 0
  // The longest wait first, so nobody is told to return before it can work.
  if (total.spent + amount > perMonth) return { ok: false, scope: 'month', resetAt: monthEnd(month) }
  if (today.spent + amount > perDay) return { ok: false, scope: 'day', resetAt: resetOf(day) }
  if (own + amount > perVisitor) return { ok: false, scope: 'visitor', resetAt: resetOf(day) }
  store.put('month', { month, spent: total.spent + amount })
  store.put('today', { day, spent: today.spent + amount, visitors: { ...visitors, [visitor]: own + amount } })
  return { ok: true, day, visitor }
}

// `difference` is billed minus reserved. A day or month that has ended is left alone.
export function settle(store, { day, visitor }, difference) {
  if (!Number.isSafeInteger(difference)) return
  const total = store.get('month')
  if (total?.month === day.slice(0, 7)) store.put('month', { ...total, spent: Math.max(0, total.spent + difference) })
  const today = store.get('today')
  if (today?.day !== day) return
  const { [visitor]: held = 0, ...others } = today.visitors ?? {}
  const own = held + difference
  store.put('today', { day, spent: Math.max(0, today.spent + difference), visitors: own > 0 ? { ...others, [visitor]: own } : others })
}

// `scope` says whose limit it was: everyone's for the day or month, or this visitor's.
export class LimitError extends Error {
  constructor({ scope, resetAt }) {
    super('Spending limit reached.')
    this.status = 503
    this.scope = scope
    this.resetAt = resetAt
  }
}

// Reserves for every payload at once, or throws without reserving anything.
export async function openCharge(ledger, payloads, address) {
  const take = async amount => {
    const result = await ledger.reserve(amount, address)
    if (!result.ok) throw new LimitError(result)
    return result
  }
  const calls = payloads.map(payload => {
    const call = {
      held: ceilingOf(payload),
      most: null,
      cost: null,
      // A retry can allow a longer reply than the request it replaces.
      async cover(next) {
        payload = next
        const extra = ceilingOf(next) - call.held
        if (extra <= 0) return
        await take(extra)
        call.held += extra
      },
      // Once the input has been counted, only the output is still a guess. This is
      // what an abandoned reply is charged, so that leaving early does not use
      // up far more of someone's allowance than it could have cost.
      begun(usage) {
        const most = costOf(payload.model, { ...usage, output_tokens: payload.max_tokens })
        if (most !== null) call.most = Math.min(call.held, most)
      },
      bill(usage) { call.cost = costOf(payload.model, usage) },
    }
    return call
  })
  const { day, visitor } = await take(calls.reduce((sum, call) => sum + call.held, 0))
  return {
    calls,
    async settle() {
      const difference = calls.reduce((sum, call) => sum + (call.cost ?? call.most ?? call.held) - call.held, 0)
      if (difference) await ledger.settle({ day, visitor }, difference)
    },
  }
}
