import { test, expect } from 'playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { SAMPLES } from '../../src/data/samples.js'

const endpoint = 'https://prismapi.arshamchabok.workers.dev/**'
const axe = async page => (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations
const event = (name, data) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`
const stream = body => ({ status: 200, contentType: 'text/event-stream', headers: { 'Access-Control-Allow-Origin': '*' }, body })
const fits = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)

for (const kind of Object.keys(SAMPLES)) {
  test(`${kind}: the finished example opens without calling the API and travels in a link`, async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    let calls = 0
    await page.route(endpoint, route => { calls++; return route.abort() })
    await page.goto(kind === 'main' ? './' : `./#/${kind}`)
    await page.getByRole('button', { name: 'See a finished example' }).click()
    await expect(page.locator('.persona-card')).toHaveCount(3)
    await expect(page.getByText('A prepared example')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Generate again' })).toHaveCount(0)
    expect(await axe(page)).toEqual([])
    await page.screenshot({ path: `test-results/${kind}-sample.png`, fullPage: true })

    await page.getByRole('button', { name: 'Copy share link' }).click()
    const link = () => page.evaluate(() => navigator.clipboard.readText())
    await expect.poll(link).toContain('#/s/')
    const other = await context.newPage()
    await other.goto(await link())
    await expect(other.getByRole('heading', { name: 'Shared profiles' })).toBeVisible()
    await expect(other.getByRole('heading', { name: SAMPLES[kind].personas[2].name })).toBeVisible()
    expect(await axe(other)).toEqual([])
    await other.setViewportSize({ width: 375, height: 812 })
    expect(await fits(other)).toBe(true)
    expect(calls).toBe(0)
  })
}

test('a damaged share link explains itself', async ({ page }) => {
  await page.goto('./#/s/1.not-a-real-link')
  await expect(page.getByRole('heading', { name: 'This link can’t be opened' })).toBeVisible()
  await page.getByRole('link', { name: 'make your own profiles' }).click()
  await expect(page.getByRole('textbox')).toBeVisible()
})

test('profiles appear one at a time while the rest are still being written', async ({ page }) => {
  // The test holds the stream open and releases each event itself.
  await page.addInitScript(() => {
    const original = window.fetch
    window.fetch = (url, init) => {
      if (!String(url).includes('prismapi')) return original(url, init)
      window.accept = new Headers(init.headers).get('Accept')
      const body = new ReadableStream({ start(controller) {
        window.push = text => controller.enqueue(new TextEncoder().encode(text))
      } })
      return Promise.resolve(new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }))
    }
  })
  const push = text => page.evaluate(value => window.push(value), text)
  const { personas } = SAMPLES.main
  await page.goto('./')
  await page.getByRole('textbox').fill('A condition report app for landlords')
  await page.getByRole('textbox').press('Control+Enter')
  await expect(page.getByRole('button', { name: 'Cancel generation' })).toBeVisible()
  expect(await page.evaluate(() => window.accept)).toContain('text/event-stream')

  await push(event('persona', { index: 0, persona: personas[0] }))
  await expect(page.getByRole('heading', { name: personas[0].name })).toBeVisible()
  await expect(page.locator('.persona-card')).toHaveCount(1)
  await expect(page.locator('.persona-wait')).toHaveCount(2)
  await expect(page.locator('.spectrum-ray.is-lit')).toHaveCount(1)
  await expect(page.getByText('1 of 3 people written')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Copy share link' })).toHaveCount(0)
  expect(await axe(page)).toEqual([])
  await page.screenshot({ path: 'test-results/streaming.png' })

  await push(event('persona', { index: 1, persona: personas[1] }))
  await expect(page.locator('.persona-card')).toHaveCount(2)
  await push(event('persona', { index: 2, persona: personas[2] }) + event('done', {}))
  await expect(page.getByRole('button', { name: 'Copy share link' })).toBeVisible()
  await expect(page.locator('.persona-card')).toHaveCount(3)
  await expect(page.locator('.persona-wait')).toHaveCount(0)
})

test('a stream that breaks part-way keeps the draft and says so', async ({ page }) => {
  await page.route(endpoint, route => route.fulfill(stream(event('persona', { index: 0, persona: SAMPLES.main.personas[0] }))))
  await page.goto('./')
  await page.getByRole('textbox').fill('A condition report app for landlords')
  await page.getByRole('textbox').press('Control+Enter')
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page.getByRole('textbox')).toHaveValue('A condition report app for landlords')
})

test('interviewing a profile: suggestions, answers, memory, failure, and closing', async ({ page }) => {
  const sent = []
  let reply = route => route.fulfill(stream(event('text', { text: 'Honestly, ' }) + event('text', { text: 'I just keep them in my camera roll.' }) + event('done', {})))
  await page.route(endpoint, route => { sent.push(route.request().postDataJSON()); return reply(route) })
  const [persona] = SAMPLES.main.personas
  await page.goto('./')
  await page.getByRole('button', { name: 'See a finished example' }).click()
  await page.getByRole('button', { name: 'Interview Priya' }).click()
  const dialog = page.getByRole('dialog', { name: persona.name })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('textbox')).toBeFocused()
  expect(await axe(page)).toEqual([])

  await dialog.getByRole('button', { name: persona.interviewQuestions[0] }).click()
  await expect(dialog.getByText('Honestly, I just keep them in my camera roll.')).toBeVisible()
  await expect(dialog.getByRole('button', { name: persona.interviewQuestions[0] })).toHaveCount(0)
  await expect(dialog.getByText('7 questions left')).toBeVisible()
  await page.screenshot({ path: 'test-results/interview.png' })

  await dialog.getByRole('textbox').fill('Would you pay for it?')
  await dialog.getByRole('textbox').press('Enter')
  await expect.poll(() => sent.length).toBe(2)
  expect(sent[1].history).toEqual([{ question: persona.interviewQuestions[0], answer: 'Honestly, I just keep them in my camera roll.' }])
  await expect(dialog.getByText('6 questions left')).toBeVisible()

  reply = route => route.fulfill({ status: 503, json: {} })
  await dialog.getByRole('textbox').fill('And your sister?')
  await dialog.getByRole('textbox').press('Enter')
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(dialog.getByRole('textbox')).toHaveValue('And your sister?')
  await expect(dialog.getByText('6 questions left')).toBeVisible()
  expect(await axe(page)).toEqual([])

  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await page.getByRole('button', { name: 'Interview Priya' }).click()
  await expect(dialog.getByText('Would you pay for it?')).toBeVisible()
  await page.setViewportSize({ width: 375, height: 812 })
  expect(await fits(page)).toBe(true)
  await page.screenshot({ path: 'test-results/interview-mobile.png' })
  await dialog.getByRole('button', { name: 'Close interview' }).click()
  await expect(dialog).toHaveCount(0)
})
