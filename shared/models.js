// Which model answers each kind of request, and how it is set. The Worker uses
// these as they stand. The evals pass overrides to compare setups on the same
// payloads; nothing in the HTTP path can.
//
// Cost controls, in the order they matter here:
// - thinking off: this is structured writing, not reasoning, and thinking
//   tokens bill at output rates.
// - effort: enough for the job, less spend than the default.
// - maxTokens: only tokens actually written are billed, while a truncated reply
//   is billed and then lost, so the caps lean generous but still bound a runaway.
const OFF = { type: 'disabled' }

export const SETTINGS = {
  // A tool with more fields per persona gets more room.
  generation: { model: 'claude-sonnet-5', thinking: OFF, effort: 'medium', maxTokens: { main: 3400, fashion: 3800, deploy: 4400, plate: 4200, fitness: 4200 } },
  // A few sentences in character is well within the smallest current model, at a
  // twentieth of the price per token.
  interview: { model: 'claude-haiku-5-5', thinking: OFF, effort: 'low', maxTokens: 320 },
  panel: { model: 'claude-haiku-5-5', thinking: OFF, effort: 'low', maxTokens: 240 },
  // Weighing evidence is judgement, and it is asked for rarely, so this stays on
  // the larger model.
  check: { model: 'claude-sonnet-5', thinking: OFF, effort: 'medium', maxTokens: 1800 },
}

// These answer a request to turn thinking off with a 400.
const ALWAYS_THINKS = new Set(['claude-sonnet-5-6', 'claude-opus-5-6', 'claude-opus-5-5', 'claude-sonnet-5-5'])
const KEYS = ['model', 'thinking', 'effort', 'maxTokens', 'prompt']

// Thinking is spent from the same allowance as the reply.
export const roomToThink = maxTokens => maxTokens * 2 + 1000

// The settings for one request. An override is used exactly as given or refused
// with an error, never quietly dropped. Only a default gives way: on a model
// that always thinks, "off" becomes adaptive, with room to do it.
export function resolveSettings(type, overrides = {}, tool) {
  const unknown = Object.keys(overrides).filter(key => !KEYS.includes(key))
  if (unknown.length) throw new Error(`Unknown setting: ${unknown.join(', ')}.`)
  const given = Object.fromEntries(Object.entries(overrides).filter(([, value]) => value !== undefined))
  const base = SETTINGS[type]
  const settings = { ...base, maxTokens: base.maxTokens[tool] ?? base.maxTokens, ...given }
  const off = settings.thinking?.type === 'disabled'
  if (off && ALWAYS_THINKS.has(settings.model)) {
    if (given.thinking) throw new Error(`${settings.model} cannot turn thinking off.`)
    settings.thinking = { type: 'adaptive' }
  } else if (off && ['xhigh', 'max'].includes(settings.effort)) throw new Error(`Thinking cannot be off at ${settings.effort} effort.`)
  if (settings.thinking?.type !== 'disabled' && given.maxTokens === undefined) settings.maxTokens = roomToThink(settings.maxTokens)
  return settings
}
