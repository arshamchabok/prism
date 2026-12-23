// Reads a public web page the visitor points at, and returns the parts that say
// what the business is. The address and everything behind it are untrusted: the
// address must not reach anything private, and the page must not be able to
// stall, flood or confuse the Worker. What comes back is data, never instructions.

export const PAGE_TEXT_LIMIT = 6000

const TIME_LIMIT = 6000
const BYTE_LIMIT = 1024 * 1024
const MAX_REDIRECTS = 4
// Far more text than is ever returned; past this, parsing stops.
const TEXT_ENOUGH = 60000
// Several times what a large real page holds.
const TAGS_ENOUGH = 40000

const MESSAGES = {
  address: 'That address cannot be read. Use the full public address of a page.',
  unreachable: 'That page could not be reached.',
  refused: 'That site does not let automated readers in.',
  'not-a-page': 'That address is a file, not a web page.',
  empty: 'That page has no readable text.',
}

export class PageError extends Error {
  constructor(reason) {
    super(MESSAGES[reason])
    this.name = 'PageError'
    this.reason = reason
  }
}

// Names that are private, reserved, or lead back to a private address by design.
// workers.dev is where this Worker itself lives.
const CLOSED_SUFFIXES = [
  'localhost', 'local', 'internal', 'intranet', 'private', 'corp', 'home', 'lan', 'localdomain',
  'test', 'example', 'invalid', 'onion', 'arpa', 'workers.dev',
  'nip.io', 'sslip.io', 'xip.io', 'localtest.me', 'lvh.me', 'vcap.me',
]

// URL parsing already turns every spelling of an IPv4 address (decimal, hex,
// octal, shortened, full-width digits) into dotted numbers, so one rule covers
// them: the last label of a public name is never a number.
function checkAddress(address, base) {
  let url
  try { url = new URL(address, base) } catch { throw new PageError('address') }
  const host = url.hostname.replace(/\.$/, '')
  const labels = host.split('.')
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port || url.href.length > 2048
    || labels.length < 2 || labels.some(label => !label) || !/^(?:[a-z]{2,}|xn--[a-z0-9-]+)$/.test(labels.at(-1))
    || CLOSED_SUFFIXES.some(suffix => host === suffix || host.endsWith(`.${suffix}`))) throw new PageError('address')
  url.hash = ''
  return url
}

// Settles with `promise`, or rejects once the signal fires even if whatever is
// behind the promise ignores it.
function until(signal, promise) {
  promise.catch(() => {})
  if (signal.aborted) return Promise.reject(signal.reason)
  let stop
  const stopped = new Promise((_, reject) => { stop = () => reject(signal.reason); signal.addEventListener('abort', stop, { once: true }) })
  return Promise.race([promise, stopped]).finally(() => signal.removeEventListener('abort', stop))
}

const discard = response => { response.body?.cancel().catch(() => {}) }

async function open(address, signal, fetch) {
  let url = checkAddress(address)
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const response = await until(signal, fetch(url.href, {
      method: 'GET', redirect: 'manual', signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; PageReader/1.0)', Accept: 'text/html,application/xhtml+xml;q=0.9', 'Accept-Language': 'en;q=0.9,*;q=0.5' },
    }))
    if (![301, 302, 303, 307, 308].includes(response.status)) return { url, response }
    discard(response)
    const next = response.headers.get('Location')
    if (!next) break
    url = checkAddress(next, url)
  }
  throw new PageError('unreachable')
}

function checkResponse(response) {
  const { status, headers } = response
  // How the common bot filters mark a challenge, whatever status they send.
  if (headers.get('cf-mitigated') || headers.get('x-amzn-waf-action')) throw new PageError('refused')
  if ([401, 402, 403, 405, 406, 407, 429, 451, 999].includes(status)) throw new PageError('refused')
  if (status < 200 || status > 299) throw new PageError('unreachable')
  const type = headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()
  if (type && !['text/html', 'application/xhtml+xml'].includes(type)) throw new PageError('not-a-page')
}

async function readBytes(response, signal) {
  const reader = response.body?.getReader()
  if (!reader) return new Uint8Array()
  const chunks = []
  let size = 0
  try {
    while (size < BYTE_LIMIT) {
      const { done, value } = await until(signal, reader.read())
      if (done) break
      chunks.push(value.subarray(0, BYTE_LIMIT - size))
      size += chunks.at(-1).length
    }
  } finally { reader.cancel().catch(() => {}) }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length }
  return bytes
}

function decode(bytes, contentType) {
  const start = new TextDecoder('latin1').decode(bytes.subarray(0, 4096))
  let label = /charset\s{0,9}=\s{0,9}["']?([\w-]{1,40})/i.exec(contentType ?? '')?.[1] ?? /<meta[^>]{0,200}charset\s{0,9}=\s{0,9}["']?([\w-]{1,40})/i.exec(start)?.[1] ?? 'utf-8'
  if (start.startsWith('\xef\xbb\xbf')) label = 'utf-8'
  else if (start.startsWith('\xff\xfe')) label = 'utf-16le'
  else if (start.startsWith('\xfe\xff')) label = 'utf-16be'
  try { return new TextDecoder(label).decode(bytes) } catch { return new TextDecoder().decode(bytes) }
}

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ensp: ' ', emsp: ' ', thinsp: ' ', shy: '', zwnj: '\u200c', zwj: '\u200d',
  copy: '©', reg: '®', trade: '™', hellip: '…', mdash: '—', ndash: '–', minus: '−', lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„', laquo: '«', raquo: '»', lsaquo: '‹', rsaquo: '›',
  bull: '•', middot: '·', sect: '§', para: '¶', deg: '°', plusmn: '±', times: '×', divide: '÷', frac12: '½', frac14: '¼', frac34: '¾', sup2: '²', sup3: '³', micro: 'µ', infin: '∞', ne: '≠', le: '≤', ge: '≥',
  euro: '€', pound: '£', yen: '¥', cent: '¢', curren: '¤', iexcl: '¡', iquest: '¿', ordf: 'ª', ordm: 'º', larr: '←', rarr: '→', uarr: '↑', darr: '↓', check: '✓', star: '☆', starf: '★', hearts: '♥',
  Agrave: 'À', Aacute: 'Á', Acirc: 'Â', Atilde: 'Ã', Auml: 'Ä', Aring: 'Å', AElig: 'Æ', Ccedil: 'Ç', Egrave: 'È', Eacute: 'É', Ecirc: 'Ê', Euml: 'Ë', Igrave: 'Ì', Iacute: 'Í', Icirc: 'Î', Iuml: 'Ï', Ntilde: 'Ñ', Ograve: 'Ò', Oacute: 'Ó', Ocirc: 'Ô', Otilde: 'Õ', Ouml: 'Ö', Oslash: 'Ø', OElig: 'Œ', Scaron: 'Š', Ugrave: 'Ù', Uacute: 'Ú', Ucirc: 'Û', Uuml: 'Ü', Yacute: 'Ý', szlig: 'ß',
  agrave: 'à', aacute: 'á', acirc: 'â', atilde: 'ã', auml: 'ä', aring: 'å', aelig: 'æ', ccedil: 'ç', egrave: 'è', eacute: 'é', ecirc: 'ê', euml: 'ë', igrave: 'ì', iacute: 'í', icirc: 'î', iuml: 'ï', ntilde: 'ñ', ograve: 'ò', oacute: 'ó', ocirc: 'ô', otilde: 'õ', ouml: 'ö', oslash: 'ø', oelig: 'œ', scaron: 'š', ugrave: 'ù', uacute: 'ú', ucirc: 'û', uuml: 'ü', yacute: 'ý', yuml: 'ÿ',
}
// What browsers show for the numeric references 128-159.
const WINDOWS_1252 = '€\x81‚ƒ„…†‡ˆ‰Š‹Œ\x8dŽ\x8f\x90‘’“”•–—˜™š›œ\x9džŸ'

function decodeEntities(text) {
  if (!text.includes('&')) return text
  return text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z][a-z0-9]{1,30}));?/gi, (whole, hex, decimal, name) => {
    if (name) return Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : whole
    const code = hex ? parseInt(hex, 16) : Number(decimal)
    if (code >= 128 && code < 160) return WINDOWS_1252[code - 128]
    return code === 0 || code > 0x10ffff || (code >= 0xd800 && code < 0xe000) ? '\ufffd' : String.fromCodePoint(code)
  })
}

// One line of plain text. Characters nobody sees go: controls, zero-width marks,
// direction overrides and the "tag" block, which can all carry hidden writing.
const tidy = text => decodeEntities(text).replace(/[\s\u00a0]+/g, ' ').replace(/[\p{Cc}\u00ad\u200b\u2060\ufeff\u202a-\u202e\u2066-\u2069\u{e0000}-\u{e007f}]+/gu, '').replace(/ ([,.;!?])(?= |$)/g, '$1').trim()

// Buttons that swap one label for a copy of itself on hover hold the words twice.
function undouble(text) {
  const half = (text.length - 1) / 2
  return text.length > 6 && text[half] === ' ' && text.slice(0, half) === text.slice(half + 1) ? text.slice(0, half) : text
}

function cut(text, limit) {
  if (text.length <= limit) return text
  const space = text.lastIndexOf(' ', limit - 1)
  return text.slice(0, space > limit * 0.8 ? space : limit - 1).replace(/[\ud800-\udbff]$/, '').trimEnd() + '…'
}

function attributesOf(source) {
  const found = {}
  for (const [, name, double, single, bare] of source.slice(0, 3000).matchAll(/([^\s=>"'/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
    const key = name.toLowerCase()
    if (!Object.hasOwn(found, key)) found[key] = double ?? single ?? bare ?? ''
  }
  return found
}

const names = list => new Set(list.split(' '))
// Nothing inside these is page text.
const SKIPPED = names('script style noscript template svg math iframe object canvas textarea select video audio noembed noframes xmp')
// These run to the end of the page when left open, as in a browser.
const RAW = names('script style textarea iframe noembed noframes xmp')
const BLOCKS = names('address article aside blockquote body dd details dialog div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr legend li main nav ol p pre section summary table tbody tfoot thead tr ul button')
const CONTAINERS = names('div section aside dialog form nav footer header main article ul ol span p button li a table')
const HEADINGS = { h1: '# ', h2: '## ', h3: '### ', h4: '### ', h5: '### ', h6: '### ' }

const CONSENT_NAME = /cookie|consent|gdpr|onetrust|cybot|usercentrics|didomi/i
const HIDDEN_STYLE = /display\s{0,9}:\s{0,9}none|visibility\s{0,9}:\s{0,9}hidden/i

// The part of a page an element opens, if it is one to treat differently.
function regionOf(tag, source) {
  if (tag === 'nav' || tag === 'footer') return tag
  if (!/hidden|style|cookie|consent|gdpr|onetrust|cybot|usercentrics|didomi|navigation/i.test(source.slice(0, 3000))) return null
  const { hidden, style = '', id = '', class: className = '', role, 'aria-hidden': ariaHidden } = attributesOf(source)
  if ((hidden !== undefined && hidden !== 'until-found') || ariaHidden === 'true' || HIDDEN_STYLE.test(style)) return 'hidden'
  if (tag !== 'a' && CONSENT_NAME.test(`${id} ${className}`)) return 'consent'
  return role === 'navigation' ? 'nav' : null
}

const isLetter = code => (code | 32) >= 97 && (code | 32) <= 122
const isNamePart = code => isLetter(code) || (code >= 48 && code <= 58) || code === 45

// Reads the page once, from start to end, never going back. Every search either
// moves forward past what it found or ends the parse, so the work grows only
// with the length of the page, whatever is on it.
export function parsePage(html) {
  const lines = []
  const meta = {}
  const regions = []
  const unclosed = new Set()
  let title = null
  let line = ''
  // Whether the line has anything but spaces, kept as it grows: looking back over
  // a long line for every table cell would make the work grow with its square.
  let inked = false
  let tags = 0
  let prefix = ''
  let total = 0
  let at = 0

  const add = text => { line += text; inked ||= /\S/.test(text) }
  const flush = () => {
    const text = inked && undouble(tidy(line))
    line = ''
    inked = false
    if (!text || /^(?:skip|jump) to (?:main |the )?(?:content|navigation|footer)\b/i.test(text)) return
    lines.push({ text: prefix === '[' ? text : prefix + text, button: prefix === '[', regions: regions.slice() })
    total += text.length
    // One bullet for a whole item; a heading or button lasts until it closes.
    if (prefix === '- ') prefix = ''
  }

  while (at < html.length && total < TEXT_ENOUGH && tags++ < TAGS_ENOUGH) {
    const open = html.indexOf('<', at)
    if (open === -1) { add(html.slice(at)); break }
    if (open > at) add(html.slice(at, open))
    const next = html.charCodeAt(open + 1)
    if (next === 33 || next === 63) { // <! or <?
      const comment = html.startsWith('<!--', open)
      const end = html.indexOf(comment ? '-->' : '>', open + 2)
      if (end === -1) break
      at = end + (comment ? 3 : 1)
      continue
    }
    const closing = next === 47
    let end = open + (closing ? 2 : 1)
    const nameStart = end
    if (isLetter(html.charCodeAt(end))) while (end - nameStart < 40 && isNamePart(html.charCodeAt(end))) end++
    if (end === nameStart) { add('<'); at = open + 1; continue }
    const tag = html.slice(nameStart, end).toLowerCase()
    // To the closing bracket, stepping over quoted values that contain one.
    const sourceStart = end
    let before = 0
    for (; end < html.length; end++) {
      const code = html.charCodeAt(end)
      if (code === 62) break
      if ((code === 34 || code === 39) && (before === 61 || before <= 32)) {
        end = html.indexOf(code === 34 ? '"' : "'", end + 1)
        if (end === -1) break
      }
      before = code
    }
    if (end === -1 || end >= html.length) break
    at = end + 1

    if (closing) {
      if (BLOCKS.has(tag)) { flush(); if (HEADINGS[tag] || ['li', 'button', 'summary'].includes(tag)) prefix = '' }
      else if (tag === 'a') { if (prefix === '[') { flush(); prefix = '' } else line += ' ' }
      for (let i = 0; i < regions.length; i++) {
        if (regions[i].tag !== tag || --regions[i].depth) continue
        flush()
        // Whatever was opened inside it is over too.
        for (const region of regions.splice(i)) region.closed = true
      }
      continue
    }

    const source = html.slice(sourceStart, end)
    if (tag === 'title' || SKIPPED.has(tag)) {
      if (source.endsWith('/') && !RAW.has(tag) && tag !== 'title') continue
      if (unclosed.has(tag)) continue
      let close = at - 1
      do close = html.indexOf('</', close + 1)
      while (close !== -1 && html.slice(close + 2, close + 2 + tag.length).toLowerCase() !== tag)
      if (close === -1) { if (RAW.has(tag)) break; unclosed.add(tag); continue }
      if (tag === 'title') title ??= tidy(html.slice(at, close).slice(0, 2000))
      at = close
      continue
    }
    if (tag === 'meta') {
      const { name, property, content } = attributesOf(source)
      const key = (name ?? property ?? '').toLowerCase()
      if (content && ['description', 'og:description', 'twitter:description', 'og:title', 'og:site_name'].includes(key)) meta[key] ??= tidy(content)
      continue
    }
    if (tag === 'br' || tag === 'wbr') { line += tag === 'br' ? ' ' : ''; continue }
    if (tag === 'td' || tag === 'th') { if (inked) line += ' | '; continue }
    if (tag === 'input') {
      const { type, value } = attributesOf(source)
      if (value && ['submit', 'button'].includes(type?.toLowerCase())) { flush(); lines.push({ text: tidy(value), button: true, regions: regions.slice() }) }
      continue
    }
    if (BLOCKS.has(tag)) {
      flush()
      if (HEADINGS[tag]) prefix = HEADINGS[tag]
      else if (tag === 'li') prefix = '- '
      else if (tag === 'button') prefix = '['
    } else if (tag === 'a') {
      if (/\b(?:btn|button|cta)\b/i.test(source.slice(0, 1000))) { flush(); prefix = '[' } else line += ' '
    }
    if (!CONTAINERS.has(tag)) continue
    for (const region of regions) if (region.tag === tag) region.depth++
    const type = regions.length < 8 ? regionOf(tag, source) : null
    if (type) { flush(); regions.push({ type, tag, depth: 1, closed: false, chars: 0, text: '' }) }
  }
  flush()
  return { title: title || meta['og:title'] || meta['og:site_name'] || '', description: meta.description || meta['og:description'] || meta['twitter:description'] || '', lines }
}

const PRICE = /[$€£¥₹]\s?\d|\d\s?(?:€|£|USD|EUR|GBP|kr|zł)(?!\w)|\/\s?(?:mo|month|user|seat|yr|year)\b|\bper (?:month|user|seat|year)\b/i

// Turns the lines into text. Prices usually sit far down a page, so when the
// whole does not fit, the last part of the space goes to those further on.
function compose(lines, limit, withHidden) {
  for (const { text, regions } of lines) for (const region of regions) { region.chars += text.length; if (region.text.length < 3000) region.text += ` ${text}` }
  // A region left open swallowed the rest of the page by mistake, so ignore it.
  // A consent banner is short and talks like one; a bakery's cookies do not.
  const drops = region => region.closed && (region.type === 'hidden' ? !withHidden
    : region.type === 'consent' && region.chars < 2500 && /cookie|consent|privacy/i.test(region.text) && /accept|agree|reject|allow|decline|preferences|settings/i.test(region.text))
  const kept = []
  const seen = new Set()
  const small = { nav: { room: 200, items: [] }, footer: { room: 150, items: [] } }
  let main = 0
  for (const { text, button, regions } of lines) {
    if (regions.some(region => (region.dropped ??= drops(region)))) continue
    const key = text.toLowerCase()
    const chrome = regions.find(region => region.closed && small[region.type])
    if (chrome) {
      const group = small[chrome.type]
      const item = text.replace(/^(?:- |#+ )/, '')
      if (item.length > 60 || item.length + 3 > group.room || group.items.includes(item)) continue
      if (!group.items.length) kept.push({ group: chrome.type })
      group.items.push(item)
      group.room -= item.length + 3
      continue
    }
    // Carousels and repeated calls to action say the same thing many times, but
    // short repeats such as "Unlimited" in a price table each mean something.
    if ((button || text.length >= 20) && seen.has(key) || kept.at(-1)?.key === key) continue
    seen.add(key)
    const label = button && text.length <= 60
    // A row of sizes or a pair of actions is one line, not many.
    if (label && kept.at(-1)?.label && kept.at(-1).text.length < 120) Object.assign(kept.at(-1), { text: `${kept.at(-1).text} [${text}]`, key })
    else kept.push({ text: label ? `[${text}]` : text, key, label })
    main += text.length
  }
  const all = kept.map(({ text, group }) => group ? `${group === 'nav' ? 'Menu' : 'Footer'}: ${small[group].items.join(' · ')}` : text)
  const whole = all.join('\n')
  if (whole.length <= limit) return { text: whole, main }

  let size = 0
  let split = 0
  const reserved = Math.floor(limit / 5)
  while (split < all.length && size + all[split].length + 1 <= limit - reserved) size += all[split++].length + 1
  const later = []
  let room = reserved - 2
  let heading = null
  for (const text of all.slice(split)) {
    if (text.startsWith('#')) heading = text
    if (text.length > 300 || !PRICE.test(text)) continue
    const add = heading && heading !== text ? [heading, text] : [text]
    const cost = add.reduce((sum, item) => sum + item.length + 1, 0)
    if (cost > room) break
    later.push(...add)
    room -= cost
    heading = null
  }
  if (!later.length) return { text: cut(whole, limit), main }
  return { text: [...all.slice(0, split), '…', ...later].join('\n'), main }
}

const CHALLENGE_TITLE = /^(?:just a moment|one moment|attention required|access (?:to this page has been )?denied|pardon our interruption|robot check|are you (?:a )?(?:human|robot)|verify(?:ing)? (?:that )?you|security check|human verification|checking your browser|ddos-guard|vercel security checkpoint|client challenge|request blocked|403 forbidden)/i
const CHALLENGE_TEXT = /enable (?:javascript and )?cookies to continue|(?:verify|confirm|check|prove) (?:that )?you(?:'re|’re| are) (?:a )?(?:human|not a (?:ro)?bot)|unusual traffic|checking your browser|complete the (?:captcha|security check)|request (?:has been |was )?blocked/i
const MISSING_TITLE = /^(?:error )?404\b|^(?:page |site )?not found\b/i

export function extractPage(html, limit = PAGE_TEXT_LIMIT) {
  const { title, description, lines } = parsePage(html)
  let { text, main } = compose(lines, limit, false)
  // Some pages stay hidden until a script reveals them. Better that than nothing.
  if (main < 200) {
    for (const { regions } of lines) for (const region of regions) Object.assign(region, { chars: 0, text: '', dropped: undefined })
    const revealed = compose(lines, limit, true)
    if (revealed.main > main * 2) ({ text, main } = revealed)
  }
  if (main < 1500 && (CHALLENGE_TITLE.test(title) || CHALLENGE_TEXT.test(text))) throw new PageError('refused')
  if (main < 1500 && MISSING_TITLE.test(title)) throw new PageError('empty')
  // A page built by scripts has little text here, but its title and description
  // are written to be read by exactly this kind of visitor.
  if (main < 100 && !(title && description.length >= 40)) throw new PageError('empty')
  return { title: cut(title, 200), description: cut(description, 500), text }
}

// Fetches and reads one page. Rejects with a PageError whose `reason` says what
// went wrong, or with the caller's own abort reason if `signal` fired.
export async function readPage(url, { signal, fetch = globalThis.fetch } = {}) {
  signal?.throwIfAborted()
  const controller = new AbortController()
  const abort = () => controller.abort(signal.reason)
  signal?.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(() => controller.abort(new PageError('unreachable')), TIME_LIMIT)
  let response
  try {
    const page = await open(url, controller.signal, fetch)
    response = page.response
    checkResponse(response)
    const bytes = await readBytes(response, controller.signal)
    const html = decode(bytes, response.headers.get('Content-Type'))
    if (!response.headers.get('Content-Type') && !/^\s{0,99}</.test(html.slice(0, 200).replace(/^\ufeff/, ''))) throw new PageError('not-a-page')
    return { host: page.url.hostname.replace(/\.$/, '').replace(/^www\./, ''), ...extractPage(html) }
  } catch (error) {
    if (response && !response.body?.locked) discard(response)
    if (signal?.aborted) throw signal.reason
    throw error instanceof PageError ? error : new PageError('unreachable')
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
  }
}
