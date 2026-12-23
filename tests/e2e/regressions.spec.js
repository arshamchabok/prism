import { test, expect } from 'playwright/test'
import { SAMPLES } from '../../src/data/samples.js'

const endpoint = 'https://prismapi.arshamchabok.workers.dev/**'
const event = (name, data = {}) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`
const stream = body => ({ status: 200, contentType: 'text/event-stream', headers: { 'Access-Control-Allow-Origin': '*' }, body })
const { personas } = SAMPLES.main

test('editing the description and coming back keeps the conversations', async ({ page }) => {
  await page.route(endpoint, route => route.fulfill(stream(event('text', { text: 'Only if it works offline.' }) + event('done'))))
  await page.goto('./')
  await page.getByRole('button', { name: 'See a finished example' }).click()
  await page.getByRole('button', { name: 'Interview Marcus' }).click()
  await page.getByRole('dialog').getByRole('textbox').fill('Would you switch?')
  await page.keyboard.press('Enter')
  await expect(page.getByText('Only if it works offline.')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Edit description' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
  await page.getByRole('button', { name: 'Back to your profiles' }).click()
  await expect(page.getByRole('heading', { name: 'Your customer personas' })).toBeFocused()
  await page.getByRole('button', { name: 'Interview Marcus' }).click()
  await expect(page.getByText('Only if it works offline.')).toBeVisible()
})

test('a re-run is labelled with the description it is really using', async ({ page }) => {
  // The stream stays open so the in-between state can be read.
  await page.addInitScript(() => {
    const original = window.fetch
    window.fetch = (url, init) => String(url).includes('prismapi')
      ? Promise.resolve(new Response(new ReadableStream({ start(c) { window.push = text => c.enqueue(new TextEncoder().encode(text)) } }), { headers: { 'Content-Type': 'text/event-stream' } }))
      : original(url, init)
  })
  const push = text => page.evaluate(value => window.push(value), text)
  await page.goto('./')
  const box = page.getByRole('textbox')
  await box.fill('A condition report app for landlords')
  await box.press('Control+Enter')
  await expect(page.getByRole('button', { name: 'Cancel generation' })).toBeVisible()
  await push(personas.map((persona, index) => event('persona', { index, persona })).join('') + event('done'))
  await page.getByRole('button', { name: 'Edit description' }).click()
  await box.fill('Something else entirely')
  await page.getByRole('button', { name: 'Back to your profiles' }).click()
  await page.getByRole('button', { name: 'Generate again' }).click()
  await expect(page.getByRole('button', { name: 'Cancel generation' })).toBeVisible()
  await push(event('persona', { index: 0, persona: personas[0] }))
  await expect(page.getByText('1 of 3 people written')).toBeVisible()
  await expect(page.locator('.results-subtitle:visible')).toContainText('A condition report app for landlords')
})

test('phone text fields are large enough that iOS does not zoom the page', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('./#/deploy')
  await page.getByRole('button', { name: 'Add landing page or competitor URL' }).click()
  for (const field of await page.getByRole('textbox').all()) expect(parseFloat(await field.evaluate(el => getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16)
})

test('each person is named while the rest of their profile is still being written', async ({ page }) => {
  await page.addInitScript(() => {
    const original = window.fetch
    window.fetch = (url, init) => String(url).includes('prismapi')
      ? Promise.resolve(new Response(new ReadableStream({ start(c) { window.push = text => c.enqueue(new TextEncoder().encode(text)) } }), { headers: { 'Content-Type': 'text/event-stream' } }))
      : original(url, init)
  })
  const push = text => page.evaluate(value => window.push(value), text)
  const sketch = index => event('sketch', { index, name: personas[index].name, jobTitle: personas[index].jobTitle })
  await page.goto('./')
  await page.getByRole('textbox').fill('A condition report app for landlords')
  await page.getByRole('textbox').press('Control+Enter')
  await expect(page.getByRole('button', { name: 'Cancel generation' })).toBeVisible()
  await push(sketch(0))
  await expect(page.locator('.persona-wait').first()).toContainText(personas[0].name)
  await expect(page.locator('.persona-wait')).toHaveCount(3)
  await expect(page.getByText('0 of 3 people written')).toBeVisible()
  await page.screenshot({ path: 'test-results/sketch.png' })
  await push(event('persona', { index: 0, persona: personas[0] }) + sketch(1))
  await expect(page.locator('.persona-card')).toHaveCount(1)
  await expect(page.locator('.persona-wait').first()).toContainText(personas[1].name)
  await push(event('persona', { index: 1, persona: personas[1] }) + event('persona', { index: 2, persona: personas[2] }) + event('done'))
  await expect(page.getByRole('button', { name: 'Copy share link' })).toBeVisible()
  await expect(page.locator('.persona-card')).toHaveCount(3)
})
