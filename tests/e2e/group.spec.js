import { test, expect } from 'playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { SAMPLES } from '../../src/data/samples.js'

const endpoint = 'https://prismapi.arshamchabok.workers.dev/**'
const axe = async page => (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations
const event = (name, data = {}) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`
const panel = texts => ({
  status: 200, contentType: 'text/event-stream', headers: { 'Access-Control-Allow-Origin': '*' },
  body: texts.map((text, index) => text ? event('text', { index, text }) + event('answered', { index }) : '').join('') + event('done'),
})
const fits = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
const { personas } = SAMPLES.main
const openTab = async (page, name) => {
  await page.goto('./')
  await page.getByRole('button', { name: 'See a finished example' }).click()
  await page.getByRole('group', { name: 'View' }).getByRole('button', { name }).click()
}

test('group interview: three answers, a silent one, reactions, and memory across views', async ({ page }) => {
  const sent = []
  let reply = panel(['Setup time.', 'No signal, no sale.', 'Monthly billing.'])
  await page.route(endpoint, route => { sent.push(route.request().postDataJSON()); return route.fulfill(reply) })
  await openTab(page, 'Ask all three')
  expect(await axe(page)).toEqual([])
  await page.getByRole('button', { name: 'What would make you say no straight away?' }).click()
  await expect(page.getByRole('article', { name: personas[1].name }).getByText('No signal, no sale.')).toBeVisible()
  await expect(page.locator('.round-answer')).toHaveCount(3)
  await expect(page.getByText('4 group questions left')).toBeVisible()
  expect(sent[0].personas).toHaveLength(3)

  reply = panel(['Marcus is right about signal.', 'Paper? Really?', 'My binder never lost signal.'])
  await page.getByRole('button', { name: 'Let them respond to each other' }).click()
  await expect(page.getByText('Paper? Really?')).toBeVisible()
  expect(sent[1].answers).toEqual(['Setup time.', 'No signal, no sale.', 'Monthly billing.'])
  expect(sent[1].history).toEqual([])
  await expect(page.getByRole('button', { name: 'Let them respond to each other' })).toHaveCount(0)
  await expect(page.getByText('4 group questions left')).toBeVisible()
  expect(await axe(page)).toEqual([])
  await page.screenshot({ path: 'test-results/group.png', fullPage: true })

  reply = panel(['Nineteen dollars is fine.', '', 'Ask my son.'])
  await page.getByRole('textbox', { name: 'Question for all three' }).fill('Is $19 too much?')
  await page.keyboard.press('Enter')
  await expect(page.getByText('Marcus couldn’t answer this time.')).toBeVisible()
  expect(sent[2].history).toHaveLength(1)
  expect(sent[2].history[0].reactions).toHaveLength(3)

  const view = page.getByRole('group', { name: 'View' })
  await view.getByRole('button', { name: 'Profiles' }).click()
  await expect(page.locator('.persona-card')).toHaveCount(3)
  await expect(page.getByText('Ask my son.')).toBeHidden()
  await view.getByRole('button', { name: 'Ask all three' }).click()
  await expect(page.getByText('Ask my son.')).toBeVisible()
  await page.setViewportSize({ width: 375, height: 812 })
  expect(await fits(page)).toBe(true)
  await page.screenshot({ path: 'test-results/group-mobile.png' })
})

test('group interview: a failure returns the question, and the daily limit shows no countdown', async ({ page }) => {
  await page.route(endpoint, route => route.fulfill({ status: 503, headers: { 'Access-Control-Allow-Origin': '*' }, json: { error: { message: 'Limit', code: 'daily_limit', resetAt: new Date(Date.now() + 36e5).toISOString() } } }))
  await openTab(page, 'Ask all three')
  const box = page.getByRole('textbox', { name: 'Question for all three' })
  await box.fill('Would you switch?')
  await box.press('Enter')
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(box).toHaveValue('Would you switch?')
  await expect(page.locator('.retry-countdown')).toHaveCount(0)
  await expect(page.getByText('5 group questions left')).toBeVisible()
})

test('reality check: sorts findings, shows only real quotes, and copies', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const notes = 'She keeps every photo in a shared album already. Said she paid $40 once for a paper form and never used it again.'
  let sent
  await page.route(endpoint, route => {
    sent = route.request().postDataJSON()
    return route.fulfill({ headers: { 'Access-Control-Allow-Origin': '*' }, json: {
      findings: [
        { claim: 'Photos get lost in her camera roll', verdict: 'contradicted', quote: 'keeps every photo in a shared album already', note: 'She has a working system.' },
        { claim: 'Will pay to avoid disputes', verdict: 'supported', quote: 'paid $40 once for a paper form', note: 'She has paid before.' },
        { claim: 'Cancels after one evening', verdict: 'supported', quote: 'she told me she loves it', note: 'Invented quote.' },
      ],
      nextQuestions: ['What happened to the form?', 'Who else sees the album?', 'When did you last look at it?'],
    } })
  })
  await openTab(page, 'Reality check')
  const button = page.getByRole('button', { name: 'Check the profile' })
  await expect(button).toBeDisabled()
  await page.getByRole('button', { name: personas[2].name }).click()
  await page.getByRole('textbox', { name: 'Interview notes' }).fill(notes)
  expect(await axe(page)).toEqual([])
  await button.click()
  await expect(page.getByRole('heading', { name: `${personas[2].name}, against your notes` })).toBeFocused()
  expect(sent.persona.name).toBe(personas[2].name)
  await expect(page.locator('.verdict-contradicted')).toContainText('keeps every photo in a shared album already')
  // The made-up quote is demoted and never shown.
  await expect(page.locator('.verdict-supported li')).toHaveCount(1)
  await expect(page.locator('.verdict-untested')).toContainText('Cancels after one evening')
  await expect(page.getByText('she told me she loves it')).toHaveCount(0)
  expect(await axe(page)).toEqual([])
  await page.screenshot({ path: 'test-results/check.png', fullPage: true })
  await page.getByRole('button', { name: 'Copy reality check' }).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('## Wrong')
  await page.setViewportSize({ width: 375, height: 812 })
  expect(await fits(page)).toBe(true)
  await page.screenshot({ path: 'test-results/check-mobile.png', fullPage: true })
})
