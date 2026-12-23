// Prices in US dollars per million tokens (Anthropic first-party list prices,
// checked December 2026). Cache writes bill at 1.25× input, reads at 0.1×.
export const PRICES = {
  'claude-sonnet-5': { input: 2, output: 10 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
  'claude-opus-5-6': { input: 4, output: 20 },
}
// An unlisted model (a fallback, say) is charged at the highest listed rate.
const DEAREST = { input: 10, output: 50 }
const price = model => PRICES[model] ?? DEAREST

export function costOf(model, usage = {}) {
  const { input, output } = price(model)
  return ((usage.input_tokens ?? 0) * input
    + (usage.cache_creation_input_tokens ?? 0) * input * 1.25
    + (usage.cache_read_input_tokens ?? 0) * input * 0.1
    + (usage.output_tokens ?? 0) * output) / 1e6
}

// The most a request could cost: a token covers at least one byte, so the byte
// length bounds the input, and the reply is taken to fill max_tokens. The same
// reasoning as the Worker's daily cap (shared/budget.js).
export function worstCase(payload) {
  const { input, output } = price(payload.model)
  return ((Buffer.byteLength(JSON.stringify(payload)) + 1000) * input * 1.25 + payload.max_tokens * output) / 1e6
}

export const roughTokens = value => Math.ceil((typeof value === 'string' ? value : JSON.stringify(value)).length / 3.5)

export class Budget {
  constructor(limit) { this.limit = limit; this.spent = 0 }
  allows(payload) { return this.spent + worstCase(payload) <= this.limit }
  add(dollars) { this.spent += dollars }
}
