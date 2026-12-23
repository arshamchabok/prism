// Retakes the README images, the demo and the link preview from the real
// interface. Replies are scripted, so it costs nothing.
//   npm run build && npm run preview     (in one terminal)
//   node docs/record.mjs                 (in another)
import { chromium } from 'playwright'
import sharp from 'sharp'
import { SAMPLES } from '../src/data/samples.js'

const base = 'http://127.0.0.1:4173/prism/'
const { personas } = SAMPLES.main
const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : undefined })
const open = async (width, height) => {
  const page = await (await browser.newContext({ viewport: { width, height } })).newPage()
  await page.addInitScript(() => {
    const original = window.fetch
    window.fetch = (url, init) => String(url).includes('prismapi')
      ? Promise.resolve(new Response(new ReadableStream({ start(c) { window.push = text => c.enqueue(new TextEncoder().encode(text)) } }), { headers: { 'Content-Type': 'text/event-stream' } }))
      : original(url, init)
  })
  await page.goto(base)
  await page.locator('.hero-title').waitFor()
  return page
}
const pusher = page => (event, data = {}) => page.evaluate(text => window.push(text), `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
const still = async (page, name) => sharp(await page.screenshot()).png({ palette: true, quality: 88 }).toFile(`docs/${name}.png`)

async function stills() {
  const page = await open(1440, 900)
  const push = pusher(page)
  await page.waitForTimeout(2500)
  await still(page, 'home')
  await page.getByRole('button', { name: 'See a finished example' }).click()
  await page.waitForTimeout(1500)
  await still(page, 'results')
  await page.getByRole('button', { name: 'Interview Priya' }).click()
  await page.getByRole('dialog').getByRole('button', { name: personas[0].interviewQuestions[0] }).click()
  await push('text', { text: 'I took two hundred and twelve photos and then I never looked at them again. They’re in my camera roll, somewhere around my sister’s wedding.\n\nIf he disputes a scratch I’d be scrolling for an hour. That’s the bit that keeps me up.' })
  await push('done')
  await page.waitForTimeout(800)
  await still(page, 'interview')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Compare' }).click()
  await page.waitForTimeout(500)
  await still(page, 'compare')
}

async function preview() {
  const page = await open(1200, 630)
  await page.addStyleTag({ content: '.stage-console,.nav-tools,.nav-side{display:none!important}.hero-title{font-size:112px!important}.hero-sub{display:block!important;font-size:36px!important}.stage-head{gap:28px!important}' })
  await page.waitForTimeout(2500)
  await page.screenshot({ path: 'public/og.png' })
}

async function demo() {
  const FPS = 8
  const page = await open(1200, 750)
  const push = pusher(page)
  await page.addStyleTag({ content: '.prism-container{display:none}html{scroll-behavior:auto!important}' })
  const frames = []
  const shoot = async count => {
    for (let i = 0; i < count; i++) {
      const started = Date.now()
      frames.push(await page.screenshot({ type: 'jpeg', quality: 92 }))
      await page.waitForTimeout(Math.max(0, 1000 / FPS - (Date.now() - started)))
    }
  }
  await shoot(5)
  const text = 'A $19 app that turns move-in photos into a condition report for small landlords'
  const box = page.getByRole('textbox')
  for (let i = 0; i < text.length; i += 5) { await box.pressSequentially(text.slice(i, i + 5)); await shoot(1) }
  await box.press('Control+Enter')
  await shoot(6)
  for (const [index, persona] of personas.entries()) {
    await push('sketch', { index, name: persona.name, jobTitle: persona.jobTitle }); await shoot(4)
    await push('persona', { index, persona }); await shoot(5)
  }
  await push('done'); await shoot(7)
  await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Ask all three' }).click(); await shoot(5)
  await page.getByRole('button', { name: 'What would make you say no straight away?' }).click(); await shoot(3)
  await page.locator('.round').evaluate(el => window.scrollTo({ top: el.getBoundingClientRect().top + scrollY - 200 }))
  const answers = ['If setup eats my whole evening. I work ten-hour shifts, so if I’m still tapping through menus at nine, I’m cancelling.', 'If it needs a signal. Dre’s in a basement half the day. I’ve paid for two apps he never opened after week one.', 'A card that gets charged every month until I notice. Show me what I keep if I stop paying, on paper, and we can talk.']
  const at = [0, 0, 0]
  while (at.some((n, i) => n < answers[i].length)) {
    for (const i of at.keys()) { const piece = answers[i].slice(at[i], at[i] + 9 + i * 2); at[i] += piece.length; if (piece) await push('text', { index: i, text: piece }) }
    await shoot(1)
  }
  for (const index of at.keys()) await push('answered', { index })
  await push('done'); await shoot(20)
  const small = await Promise.all(frames.map(frame => sharp(frame).resize(800).png().toBuffer()))
  await sharp(small, { join: { animated: true } }).gif({ colours: 96, effort: 8, interFrameMaxError: 6, delay: frames.map(() => 1000 / FPS), loop: 0 }).toFile('docs/demo.gif')
}

await Promise.all([stills(), preview(), demo()])
await browser.close()
console.log('images retaken')
