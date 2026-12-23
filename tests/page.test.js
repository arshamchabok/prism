import { test } from 'node:test'
import assert from 'node:assert/strict'
import { extractPage, PAGE_TEXT_LIMIT, PageError, readPage } from '../shared/page.js'

const filler = 'Dispatchers see every late truck before the customer calls, and the driver gets a new route without a phone call. '
const page = (body, head = '<title>Haul</title>') => `<!doctype html><html><head>${head}</head><body>${body}<p>${filler}</p></body></html>`
const reply = (body, { status = 200, type = 'text/html; charset=utf-8', headers = {} } = {}) => new Response(body, { status, headers: { ...(type ? { 'Content-Type': type } : {}), ...headers } })
const read = (body, options) => readPage('https://haul.example.com/', { fetch: async () => reply(body, options) })
const textOf = async body => (await read(page(body))).text
const reason = expected => error => error instanceof PageError && error.reason === expected
const never = async () => { throw new Error('must not be fetched') }

test('refuses every address that is not an ordinary public page, without a request', async () => {
  const bad = [
    '', 'haul.com', '/pricing', 'ftp://haul.com/', 'file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,hi', 'blob:https://haul.com/1', null, undefined, {},
    'https://user@haul.com/', 'https://user:pass@haul.com/', 'https://haul.com:8443/', 'http://haul.com:22/', 'https://haul.com:80/',
    'http://127.0.0.1/', 'http://127.1/', 'http://2130706433/', 'http://0x7f000001/', 'http://0177.0.0.1/', 'http://0x7f.0.0.1/', 'http://１２７.０.０.１/', 'http://10.0.0.1./', 'http://169.254.169.254/latest/meta-data/', 'http://8.8.8.8/', 'http://0/',
    'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://[2606:4700::1111]/', 'http://[fd00::1]/',
    'http://localhost/', 'http://LOCALHOST./', 'http://a.localhost/', 'http://intranet/', 'http://printer.local/', 'http://db.internal/', 'http://metadata.google.internal/', 'http://router.lan/', 'http://nas.home.arpa/', 'http://x.corp/', 'http://site.test/', 'http://hidden.onion/',
    'http://127.0.0.1.nip.io/', 'http://a.sslip.io/', 'http://localtest.me/',
    'https://prismapi.arshamchabok.workers.dev/', 'https://PRISMAPI.arshamchabok.WORKERS.DEV./check', 'https://workers.dev/',
    'https://haul..com/', 'https://haul.com/' + 'x'.repeat(2100),
  ]
  for (const url of bad) await assert.rejects(readPage(url, { fetch: never }), reason('address'), String(url).slice(0, 60))
  for (const url of ['https://haul.com', 'http://haul.com:80/', 'https://haul.com:443/', 'https://www.haul.co.uk./a?b=c#d', 'https://пример.рф/', 'https://notworkers.dev/', 'https://localhost.com/', 'https://mylocal.io/']) {
    assert.ok((await readPage(url, { fetch: async () => reply(page('')) })).text, url)
  }
})

test('sends a plain request that names nobody', async () => {
  let seen
  const { host } = await readPage('https://www.haul.com/plans?ref=1#prices', { fetch: async (url, init) => { seen = { url, init }; return reply(page('')) } })
  assert.equal(host, 'haul.com')
  assert.equal(seen.url, 'https://www.haul.com/plans?ref=1')
  assert.equal(seen.init.method, 'GET')
  assert.equal(seen.init.redirect, 'manual')
  assert.equal(seen.init.body, undefined)
  assert.deepEqual(Object.keys(seen.init.headers).sort(), ['Accept', 'Accept-Language', 'User-Agent'])
  assert.doesNotMatch(JSON.stringify(seen.init.headers), /prism|arsham|github|@/i)
})

test('checks every hop of a redirect and gives up after four', async () => {
  const via = (...hops) => { let i = 0; const calls = []; return { calls, fetch: async url => { calls.push(url); const next = hops[i++]; return next === undefined ? reply(page('<h1>Arrived</h1>')) : reply('', { status: [301, 302, 303, 307, 308][i % 5], headers: next === null ? {} : { Location: next } }) } } }
  for (const target of ['http://127.0.0.1/', 'http://169.254.169.254/', '//localhost/', 'http://2130706433/', 'https://prismapi.arshamchabok.workers.dev/', 'file:///etc/passwd', 'https://haul.com:8080/', 'https://a:b@haul.com/']) {
    const trip = via('/next', target)
    await assert.rejects(readPage('https://haul.com/', trip), reason('address'), target)
    assert.equal(trip.calls.length, 2, target)
  }
  const trip = via('/en', 'https://www.haul.io/home', '../plans', '?x=1')
  assert.equal((await readPage('http://haul.com/', trip)).host, 'haul.io')
  assert.deepEqual(trip.calls, ['http://haul.com/', 'http://haul.com/en', 'https://www.haul.io/home', 'https://www.haul.io/plans', 'https://www.haul.io/plans?x=1'])
  const loop = via('/1', '/2', '/3', '/4', '/5', '/6')
  await assert.rejects(readPage('https://haul.com/', loop), reason('unreachable'))
  assert.equal(loop.calls.length, 5)
  await assert.rejects(readPage('https://haul.com/', via(null)), reason('unreachable'))
})

test('says why a page could not be read', async () => {
  const cases = [
    [{ status: 403 }, 'refused'], [{ status: 429 }, 'refused'], [{ status: 401 }, 'refused'], [{ status: 404 }, 'unreachable'], [{ status: 500 }, 'unreachable'], [{ status: 503 }, 'unreachable'],
    [{ status: 503, headers: { 'cf-mitigated': 'challenge' } }, 'refused'], [{ status: 202, headers: { 'x-amzn-waf-action': 'challenge' } }, 'refused'],
    [{ type: 'application/pdf' }, 'not-a-page'], [{ type: 'image/png' }, 'not-a-page'], [{ type: 'application/json' }, 'not-a-page'], [{ type: 'text/plain' }, 'not-a-page'],
  ]
  for (const [options, expected] of cases) await assert.rejects(read(page(''), options), reason(expected), JSON.stringify(options))
  await assert.rejects(readPage('https://haul.com/', { fetch: async () => { throw new TypeError('getaddrinfo ENOTFOUND secret detail') } }), error => reason('unreachable')(error) && !/ENOTFOUND/.test(error.message))
  const untyped = body => readPage('https://haul.com/', { fetch: async () => { const response = reply(new TextEncoder().encode(body)); response.headers.delete('Content-Type'); return response } })
  await assert.rejects(untyped('%PDF-1.7 not html'), reason('not-a-page'))
  assert.ok(await untyped('\ufeff  ' + page('')))
})

test('recognises bot checks, missing pages and empty shells', async () => {
  const bare = (title, body = '') => `<title>${title}</title><body>${body}</body>`
  for (const html of [bare('Just a moment...', '<p>Enable JavaScript and cookies to continue</p>'), bare('Attention Required! | Cloudflare'), bare('haul.com', '<h1>Verify you are human</h1>'), bare('Access Denied', filler), bare('Pardon Our Interruption', filler)]) await assert.rejects(read(html), reason('refused'), html)
  for (const html of ['', '<html></html>', bare('Haul', '<div id="root"></div>'), bare('404 - Page not found', filler), bare('', '<p>Loading…</p>')]) await assert.rejects(read(html), reason('empty'), html)
  // An app drawn by scripts still describes itself in its head.
  const app = await read('<title>Haul: dispatch software</title><meta name="description" content="Scheduling software for freight brokers with 5 to 50 trucks."><div id="root"></div><script>boot()</script>')
  assert.deepEqual([app.title, app.description, app.text], ['Haul: dispatch software', 'Scheduling software for freight brokers with 5 to 50 trucks.', ''])
  // A long page about bot checks is not one.
  assert.ok(await read(page(`<h1>Verify you are human, without puzzles</h1><p>${Array.from({ length: 20 }, (_, i) => `${i} ${filler}`).join('</p><p>')}</p>`)))
})

test('keeps what sells the product, in reading order, with little of the rest', async () => {
  const { title, description, text } = await read(page(`
    <a href="#main">Skip to content</a>
    <nav><ul><li><a href="/">Product</a></li><li><a href="/p">Pricing</a></li><li><a href="/p">Pricing</a></li>${Array.from({ length: 80 }, (_, i) => `<li><a>Link number ${i}</a></li>`).join('')}</ul></nav>
    <main><h1>Dispatch<br>without calls</h1><p>Built for <b>brokers</b>, <a href="/x">not carriers</a>.</p>
    <a class="btn primary"><span>Start free</span> <span>Start free</span></a><button>Book a demo</button>
    <h2>Plans</h2><div><h3>Team</h3><span>$</span><span>49</span><span>/mo</span><ul><li><div>5 seats</div></li><li>Email support</li></ul></div>
    <table><tr><th>Trucks</th><td>50</td></tr></table><form><input type="submit" value="Join"><input type="hidden" value="token123"></form></main>
    <footer>© Haul <a>Careers</a></footer>`, '<title> Haul\n &amp; Co </title><title>Second</title><meta property="og:description" content="From OG"><meta content="Freight &quot;brokers&quot;" name="Description">'))
  assert.equal(title, 'Haul & Co')
  assert.equal(description, 'Freight "brokers"')
  const [menu, ...rest] = text.split('\n')
  assert.match(menu, /^Menu: Product · Pricing · Link number 0/)
  assert.ok(menu.length < 220)
  assert.deepEqual(rest, ['# Dispatch without calls', 'Built for brokers, not carriers.', '[Start free] [Book a demo]', '## Plans', '### Team', '$49/mo', '- 5 seats', '- Email support', 'Trucks | 50', '[Join]', 'Footer: © Haul Careers', filler.trim()])
})

test('drops scripts, hidden writing and consent banners, but not a bakery', async () => {
  const text = await textOf(`
    <script>var a = "</p>SECRET1"; if (1 < 2) document.write("<p>SECRET2</p>")</script><style>p::after{content:"SECRET3"}</style><!-- <p>SECRET4</p> --><!--><p>Kept A</p>
    <noscript>SECRET5</noscript><template><p>SECRET6</p></template><svg><title>SECRET7</title><text>SECRET8</text></svg><svg/><p>Kept B</p><textarea>SECRET9</textarea><iframe>SECRET10</iframe>
    <div hidden>SECRET11 <div>SECRET12</div> SECRET13</div><p style="color:red; DISPLAY : none">SECRET14</p><span aria-hidden="true">SECRET15</span><div style="visibility:hidden">SECRET16</div>
    <div id="CookieBanner" class="x"><p>We use cookies. SECRET17</p><button>Accept all</button><div>nested</div></div>
    <section class="cookie-range"><h2>Oat cookies</h2><p>£3.20 each, baked at five.</p></section><SCRIPT src=x>SECRET18</SCRIPT >`)
  assert.doesNotMatch(text, /SECRET/)
  for (const kept of ['Kept A', 'Kept B', '## Oat cookies', '£3.20 each']) assert.ok(text.includes(kept), kept)
})

test('a hidden or consent element left open does not swallow the page', async () => {
  assert.match(await textOf('<div hidden><h1>Freight, sorted</h1>'), /# Freight, sorted/)
  assert.match(await textOf('<div class="cookie-notice"><p>Cookies? Accept.</p><h1>Freight, sorted</h1>'), /# Freight, sorted/)
  assert.match(extractPage(`<title>Haul</title><div style="visibility:hidden"><h1>Shown by a script later</h1><p>${filler.repeat(3)}</p></div>`).text, /Shown by a script later/)
})

test('decodes entities once, and strips characters nobody can see', async () => {
  const text = await textOf('<p>Caf&eacute; &#8364;5 &#x1F69A; &#150; &amp;lt;b&amp;gt; AT&T &nosuch; &lt;script&gt; &#0;&#xD800;&#9999999;</p><p>in\u200bvis\u2060ible \u202eabc\u202c \u{e0041}\u{e0042}ok\u0007</p>')
  assert.ok(text.includes('Café €5 🚚 – &lt;b&gt; AT&T &nosuch; <script> \ufffd\ufffd\ufffd'), text)
  assert.ok(text.includes('invisible abc ok'), text)
})

test('reads other character sets from the header, the page, or a byte order mark', async () => {
  const latin = text => Uint8Array.from(text, char => char.charCodeAt(0))
  assert.match((await read(latin(page('<h1>Café £9</h1>')), { type: 'text/html; charset=ISO-8859-1' })).text, /Café £9/)
  assert.match((await read(latin(page('<h1>Café £9</h1>', '<meta charset="windows-1252"><title>x</title>')), { type: 'text/html' })).text, /Café £9/)
  assert.match((await read(new Uint8Array([...latin(page('<h1>', '<meta charset=shift_jis><title>x</title>').split('<p>')[0]), 0x93, 0xfa, 0x96, 0x7b, ...latin(`</h1><p>${filler}</p>`)]), { type: 'text/html' })).text, /日本/)
  assert.match((await read(new Uint8Array([0xff, 0xfe, ...new Uint8Array(Uint16Array.from(page('<h1>Zoë</h1>'), char => char.charCodeAt(0)).buffer)]), { type: 'text/html' })).text, /Zoë/)
  assert.match((await read(page('<h1>Zoë</h1>'), { type: 'text/html; charset=made-up' })).text, /Zoë/)
})

test('cuts long pages at the limit but keeps prices from further down', async () => {
  const many = Array.from({ length: 200 }, (_, i) => `<p>Paragraph ${i}. ${filler}</p>`).join('')
  const priced = await textOf(`${many}<h2>Plans</h2><h3>Fleet</h3><p>$199 per month</p>${many.replaceAll('Paragraph', 'Later')}`)
  assert.ok(priced.length <= PAGE_TEXT_LIMIT)
  assert.match(priced, /^Paragraph 0\./)
  assert.match(priced, /\n…\n### Fleet\n\$199 per month$/)
  const plain = await textOf(many)
  assert.ok(plain.length <= PAGE_TEXT_LIMIT && plain.length > PAGE_TEXT_LIMIT - 300 && plain.endsWith('…'))
  const emoji = await textOf(`<p>${'🚚'.repeat(9000)}</p>`)
  assert.ok(emoji.length <= PAGE_TEXT_LIMIT && emoji.isWellFormed())
  const wide = await read(page('', `<title>${'t'.repeat(5000)}</title><meta name=description content="${'d '.repeat(1400)}">`))
  assert.ok(wide.title.length <= 200 && wide.description.length <= 500)
})

test('stops reading at 1 MB and lets go of the connection', async () => {
  let sent = 0
  let cancelled = false
  const body = new ReadableStream({ pull(controller) { sent++; controller.enqueue(new TextEncoder().encode(sent === 1 ? page('<h1>First</h1>') : ' '.repeat(65536))) }, cancel() { cancelled = true } })
  assert.match((await readPage('https://haul.com/', { fetch: async () => new Response(body, { headers: { 'Content-Type': 'text/html' } }) })).text, /# First/)
  assert.ok(cancelled)
  assert.ok(sent <= 19, `${sent} chunks`)
  for (const options of [{ status: 404, type: 'text/html' }, { type: 'video/mp4' }, { status: 302, headers: { Location: 'http://localhost/' } }]) {
    let let_go = false
    const endless = new ReadableStream({ pull(controller) { controller.enqueue(new Uint8Array(1024)) }, cancel() { let_go = true } })
    await assert.rejects(read(endless, options))
    assert.ok(let_go, JSON.stringify(options))
  }
})

test('gives up after 6 seconds in total, even on a site that never ends or ignores the abort', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const stuck = [
    () => new Promise(() => {}),
    async () => new Response(new ReadableStream({ pull: () => new Promise(() => {}) }), { headers: { 'Content-Type': 'text/html' } }),
    async () => new Response(new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode(page('<h1>Half'))) }, pull: () => new Promise(() => {}) }), { headers: { 'Content-Type': 'text/html' } }),
  ]
  for (const fetch of stuck) {
    const outcome = readPage('https://haul.com/', { fetch }).then(() => 'read', error => error.reason)
    for (let i = 0; i < 20; i++) await Promise.resolve()
    t.mock.timers.tick(5999)
    assert.equal(await Promise.race([outcome, new Promise(resolve => setImmediate(resolve, 'waiting'))]), 'waiting')
    t.mock.timers.tick(1)
    assert.equal(await outcome, 'unreachable')
  }
})

test('a visitor leaving is an abort, not a page problem', async () => {
  const controller = new AbortController()
  const pending = readPage('https://haul.com/', { signal: controller.signal, fetch: () => new Promise(() => {}) })
  controller.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  await assert.rejects(readPage('https://haul.com/', { signal: controller.signal, fetch: never }), { name: 'AbortError' })
})

test('hostile markup costs no more than its length', () => {
  const size = 1024 * 1024
  const fill = part => part.repeat(Math.ceil(size / part.length)).slice(0, size)
  const attacks = {
    'open brackets': fill('<'), 'open tags': fill('<a '), 'unclosed quotes': fill('<a b="'), 'mixed quotes': fill(`<a b="' c='" `), 'comments': fill('<!--'), 'comment ends': fill('<!-- -- >'), 'declarations': fill('<!'),
    'open scripts': fill('<script>'), 'open svgs': fill('<svg>'), 'open templates': fill('<template>'), 'open titles': fill('<title>'), 'false closes': '<script>' + fill('</scrip'), 'closes': fill('</div>'), 'svg then closes': fill('<svg></x>'),
    'nested divs': fill('<div>'), 'nested hidden': fill('<div hidden>'), 'hidden pairs': fill('<div hidden>a</div>'), 'consent': fill('<div class=cookie>accept cookie'), 'navs': fill('<nav>a</nav>'), 'open navs': fill('<nav>a'),
    'ampersands': fill('&'), 'long entity': fill('&aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'), 'numbers': fill('&#1'), 'spaces': fill(' '), 'space commas': fill(' ,'), 'spaces in tag': '<div ' + fill(' '), 'attributes': '<div style=x ' + fill('a '), 'equals': '<div hidden ' + fill('a= '), 'long attributes': fill(`<div style=${'a'.repeat(2900)}>`), 'spaced attributes': fill(`<div style ${'a   '.repeat(700)}>`),
    'long word': fill('a'), 'digits': fill('1 '), 'dollars': fill('<p>$'), 'headings': fill('<h1>a'), 'buttons': fill('<button>a</button>'), 'cells': fill('<td>a'), 'metas': fill('<meta name=description content="a">'), 'null bytes': fill('\0'), 'metas in head': fill('<meta charset '),
  }
  for (const [name, html] of Object.entries(attacks)) {
    const started = performance.now()
    try { assert.ok(extractPage(html).text.length <= PAGE_TEXT_LIMIT) } catch (error) { assert.ok(error instanceof PageError, `${name}: ${error.stack}`) }
    const took = performance.now() - started
    assert.ok(took < 1500, `${name} took ${Math.round(took)} ms`)
  }
})

test('random markup never breaks the reader', async () => {
  const parts = ['<', '>', '"', "'", '=', '/', '<!--', '-->', '<div hidden', '<p>', '</p>', '</div>', '<script>', '</script>', '<title>', '</title>', '<svg/>', '<nav>', '</nav>', '&#x', ';', '&amp', ' ', 'word', '$9', '<li>', '<button>', '\0', '\ud83d', '<meta name=description content=', '__proto__', '<td>', '<!doctype', '<body style="display:none">']
  let seed = 7
  const random = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n }
  for (let i = 0; i < 4000; i++) {
    const html = Array.from({ length: random(60) }, () => parts[random(parts.length)]).join('')
    try { const result = extractPage(html); assert.deepEqual(Object.keys(result), ['title', 'description', 'text']); for (const value of Object.values(result)) assert.equal(typeof value, 'string') } catch (error) { assert.ok(error instanceof PageError, `${JSON.stringify(html)}\n${error.stack}`) }
  }
})
