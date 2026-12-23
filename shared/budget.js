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
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
}
const CACHE_WRITE = 1.25
const CACHE_READ = 0.1
// The most a single image is billed as on these models is 4,784 tokens.
const IMAGE_TOKENS = 5000
// Room for what the API adds itself, such as the structured output instructions.
const OVERHEAD_TOKENS = 1000

const priceOf = model => {
  if (!Object.hasOwn(PRICES, model)) throw new Error(`No price for ${model}.`)
  return PRICES[model]
}

// A token covers at least one byte, so the byte length bounds the token count
// in any language. Ordinary English comes in at about a quarter of it.
export function ceilingOf(payload) {
  const price = priceOf(payload.model)
  let images = 0
  const text = JSON.stringify(payload, (key, value) => {
    if (value?.type === 'image') { images++; return undefined }
    return value
  })
  const input = new TextEncoder().encode(text).length + images * IMAGE_TOKENS + OVERHEAD_TOKENS
  return Math.ceil(input * price.input * CACHE_WRITE + payload.max_tokens * price.output)
}

// Null when the usage is unusable, which leaves the reservation standing.
export function costOf(model, usage) {
  if (!Number.isFinite(usage?.input_tokens) || !Number.isFinite(usage?.output_tokens)) return null
  const price = priceOf(model)
  const input = usage.input_tokens + (usage.cache_creation_input_tokens || 0) * CACHE_WRITE + (usage.cache_read_input_tokens || 0) * CACHE_READ
  return Math.ceil(input * price.input + usage.output_tokens * price.output)
}

const dayOf = now => new Date(now).toISOString().slice(0, 10)
const resetOf = now => { const date = new Date(now); return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1)).toISOString() }

// The two operations below run inside the one Durable Object that holds the
// total. They never wait on anything, so requests cannot interleave in them.
// `store` is its synchronous key-value storage; one record is all it holds.
export function reserve(store, amount, budget, now = Date.now()) {
  const dollars = typeof budget === 'string' && !budget.trim() ? NaN : Number(budget ?? NaN)
  if (!(dollars >= 0 && dollars < Infinity)) throw new Error('DAILY_BUDGET_USD is not a valid amount.')
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('Invalid reservation.')
  const day = dayOf(now)
  const today = store.get('today')
  const spent = today?.day === day ? today.spent : 0
  if (spent + amount > Math.floor(dollars * 1e6)) return { ok: false, resetAt: resetOf(now) }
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
