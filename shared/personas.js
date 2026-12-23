export const TEXT_LIMIT = 800
// What came with a description, in words: the goal, or what was read from an
// image or page. Interviews get it too, or they would not know the business.
export const BASIS_LIMIT = 600
export const CONTEXT_LIMIT = TEXT_LIMIT + BASIS_LIMIT + 10
export const contextOf = (description, basis) => [description, basis].filter(Boolean).join('\n')
export const IMAGE_LIMIT = 4 * 1024 * 1024
export const GOALS = ['Weight Loss', 'Muscle Gain', 'General Health', 'Recovery', 'Performance']
export const COMMON = ['name', 'jobTitle', 'location', 'quote', 'messagingHook']
export const FIELDS = {
  main: ['summary'],
  fashion: ['styleArchetype', 'monthlyBudget'],
  deploy: ['buyingRole', 'companySize', 'technicalLevel', 'roleInBuyingDecision'],
  plate: ['diningPersona', 'averageSpend', 'diningFrequency', 'occasionType', 'discoveryChannel', 'loyaltyDriver'],
  fitness: ['fitnessPersona', 'fitnessGoal', 'experienceLevel', 'motivationStyle', 'biggestObstacle', 'commitmentDriver'],
}
export const LISTS = {
  main: ['goals', 'painPoints', 'discoveryChannels'],
  fashion: ['goals', 'shoppingBehavior', 'discoveryChannels'],
  deploy: ['goals', 'adoptionBlockers', 'churnRisks'],
  plate: ['goals'], fitness: ['goals'],
}
// Fields the prompt restricts to a fixed set. The cards style themselves on the
// exact spelling, and the model can return a value in different capitals.
export const CHOICES = {
  buyingRole: ['Economic Buyer', 'Champion', 'End User'],
  technicalLevel: ['Non-technical', 'Business-savvy', 'Technical', 'Highly technical'],
  diningPersona: ['The Regular', 'The Occasion Diner', 'The Discoverer'],
  fitnessPersona: ['The Beginner', 'The Committed Regular', 'The Comeback'],
  experienceLevel: ['Beginner', 'Intermediate', 'Advanced'],
}
const canonical = (key, value) => CHOICES[key]?.find(choice => choice.toLowerCase() === value.toLowerCase()) ?? value
const text = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 2000

export function validatePersona(persona, kind) {
  if (!Object.hasOwn(FIELDS, kind)) throw new Error('Unknown tool.')
  if (!persona || typeof persona !== 'object' || !Number.isInteger(persona.age) || persona.age < 1 || persona.age > 120) throw new Error('The AI returned an invalid profile. Please try again.')
  const result = { age: persona.age }
  for (const key of [...COMMON, ...FIELDS[kind]]) {
    if (!text(persona[key])) throw new Error('The AI returned an incomplete profile. Please try again.')
    result[key] = canonical(key, persona[key].trim())
  }
  for (const key of LISTS[kind]) {
    if (!Array.isArray(persona[key]) || persona[key].length < 3 || !persona[key].slice(0, 3).every(text)) throw new Error('The AI returned incomplete profile details. Please try again.')
    // A fourth item is not worth discarding a generation that was paid for.
    result[key] = persona[key].slice(0, 3).map(item => item.trim())
  }
  // Supplementary: an older Worker does not send it, and a malformed set
  // should cost the reader this section rather than the whole result.
  const questions = persona.interviewQuestions
  if (Array.isArray(questions) && questions.length >= 3 && questions.slice(0, 3).every(text)) result.interviewQuestions = questions.slice(0, 3).map(item => item.trim())
  // The same goes for a reaction. One too short to be a sentence is filler, such
  // as the word "placeholder", which the model has been seen to write.
  for (const key of ['imageReaction', 'urlReaction']) {
    if (text(persona[key]) && persona[key].trim().length >= 20) result[key] = persona[key].trim()
  }
  return result
}

// The one-line reading of an image or page. Empty when there is none worth showing.
export const seenOf = value => typeof value === 'string' ? Array.from(value.replace(/[\p{Cc}\s]+/gu, ' ').trim()).slice(0, 450).join('') : ''

// The first glimpse of a profile, sent while the rest is still being written.
// Null until there is something to show under both headings.
export function sketchOf(name, jobTitle) {
  const clean = (value, limit) => typeof value === 'string' ? Array.from(value.replace(/[\p{Cc}\s]+/gu, ' ').trim()).slice(0, limit).join('') : ''
  const sketch = { name: clean(name, 80), jobTitle: clean(jobTitle, 120) }
  return sketch.name && sketch.jobTitle ? sketch : null
}

export function validatePersonas(value, kind) {
  if (!Object.hasOwn(FIELDS, kind) || !Array.isArray(value) || value.length !== 3) throw new Error('The AI returned incomplete profiles. Please try again.')
  return value.map(persona => validatePersona(persona, kind))
}

// The JSON value in an Anthropic reply, or an error a visitor can read.
export function parseReply(data) {
  if (data?.stop_reason === 'max_tokens') throw new Error('The AI response was cut short. Please try again.')
  if (data?.stop_reason === 'refusal') throw new Error('The AI declined to write profiles for this description. Please reword it and try again.')
  if (data?.stop_reason === 'schema_enforcement_failed') throw new Error('The AI returned incomplete profiles. Please try again.')
  const raw = Array.isArray(data?.content) ? data.content.filter(block => block.type === 'text').map(block => block.text).join('\n') : ''
  try { return JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')) }
  catch { throw new Error('The AI returned unreadable profiles. Please try again.') }
}

export function parsePersonas(data, kind) {
  const value = parseReply(data)
  // Structured outputs wrap the array in an object; the Worker unwraps it for the browser.
  return validatePersonas(Array.isArray(value) ? value : value?.personas, kind)
}

export function cleanUrl(value) {
  if (!value?.trim()) return ''
  // Most people type an address without the https:// in front.
  const typed = /^[a-z][a-z\d+.-]*:/i.test(value.trim()) && !/^[^/:]+:\d/.test(value.trim()) ? value.trim() : `https://${value.trim()}`
  let url
  try { url = new URL(typed) } catch { throw new Error('That does not look like a web address. Try something like example.com/pricing.') }
  if (!url.hostname.includes('.')) throw new Error('That does not look like a web address. Try something like example.com/pricing.')
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.href.length > 2048) throw new Error('Use a public http or https URL without login credentials.')
  // Query strings and fragments frequently contain tracking IDs or access tokens.
  url.search = ''
  url.hash = ''
  return url.href
}
