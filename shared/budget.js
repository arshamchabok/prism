// The daily spending cap. Rate limits are per Cloudflare location and reset
// every minute, so they slow abuse without bounding the bill. This does.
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

// Clocks can step back a little. Just after midnight that would look like a
// change of day and wipe the new total, so a day that has begun stays begun.
const CLOCK_DRIFT = 3600000
const currentDay = (today, now) => {
  const ahead = today ? Date.parse(today.day) - now : 0
  return ahead > 0 && ahead <= CLOCK_DRIFT ? today.day : dayOf(now)
}

// The two operations below run inside the one Durable Object that holds the
// total. They never wait on anything, so requests cannot interleave in them.
// `store` is its synchronous key-value storage; one record is all it holds.
export function reserve(store, amount, budget, now = Date.now()) {
  const dollars = typeof budget === 'string' && !budget.trim() ? NaN : Number(budget ?? NaN)
  if (!(dollars >= 0 && dollars < Infinity)) throw new Error('DAILY_BUDGET_USD is not a valid amount.')
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('Invalid reservation.')
  const today = store.get('today')
  const day = currentDay(today, now)
  const spent = today?.day === day ? today.spent : 0
  if (spent + amount > Math.floor(dollars * 1e6)) return { ok: false, resetAt: resetOf(day) }
  store.put('today', { day, spent: spent + amount })
  return { ok: true, day }
}

// `difference` is billed minus reserved. A day that has ended is left alone.
export function settle(store, day, difference) {
  const today = store.get('today')
  if (!Number.isSafeInteger(difference) || today?.day !== day) return
  store.put('today', { day, spent: Math.max(0, today.spent + difference) })
}

export class DailyLimitError extends Error {
  constructor(resetAt) {
    super('Daily limit reached.')
    this.status = 503
    this.resetAt = resetAt
  }
}

// Reserves for every payload at once, or throws without reserving anything.
export async function openCharge(ledger, payloads) {
  const take = async amount => {
    const result = await ledger.reserve(amount)
    if (!result.ok) throw new DailyLimitError(result.resetAt)
    return result.day
  }
  const calls = payloads.map(payload => {
    const call = {
      held: ceilingOf(payload),
      cost: null,
      // A retry can allow a longer reply than the request it replaces.
      async cover(next) {
        const extra = ceilingOf(next) - call.held
        if (extra <= 0) return
        await take(extra)
        call.held += extra
      },
      bill(usage) { call.cost = costOf(payload.model, usage) },
    }
    return call
  })
  const day = await take(calls.reduce((sum, call) => sum + call.held, 0))
  return {
    calls,
    async settle() {
      const difference = calls.reduce((sum, call) => sum + (call.cost ?? call.held) - call.held, 0)
      if (difference) await ledger.settle(day, difference)
    },
  }
}
