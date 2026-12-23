// Whether a photo, a link or a goal is really used, and seen to be used.
import { expect, test } from 'playwright/test'
import sharp from 'sharp'
import { personas } from '../fixtures.js'

const endpoint = 'https://prismapi.arshamchabok.workers.dev/**'
const event = (name, data = {}) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`
const reply = (kind, seen) => ({
  headers: { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'text/event-stream' },
  body: (seen ? event('seen', { text: seen }) : '') + personas(kind).map((persona, index) => event('persona', { index, persona })).join('') + event('done'),
})
const picture = (width, height, colour) => sharp({ create: { width, height, channels: 3, background: colour } })
const attach = (page, name, mimeType, buffer) => page.locator('input[type=file]').setInputFiles({ name, mimeType, buffer })
const preview = page => page.getByRole('img', { name: 'Your photo' })

test('photo: a 48-megapixel phone photo is accepted, shown with what was seen, and told to interviews', async ({ page }) => {
  const sent = []
  await page.route(endpoint, route => {
    sent.push(route.request().postDataJSON())
    return route.fulfill(new URL(route.request().url()).pathname === '/interview' ? { headers: { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'text/event-stream' }, body: event('text', { text: 'The scallops.' }) + event('done') } : reply('plate', 'Seared scallops in a stone bowl.'))
  })
  await page.goto('./#/plate')
  await attach(page, 'IMG_2041.jpg', 'image/jpeg', await picture(8064, 6048, '#a35c2b').jpeg({ quality: 60 }).toBuffer())
  await expect(preview(page)).toBeVisible({ timeout: 20000 })
  await page.getByRole('button', { name: 'Generate Personas' }).click()
  await expect(page.locator('.persona-card')).toHaveCount(3)
  await expect(page.getByRole('img', { name: 'The photo you sent' })).toBeVisible()
  await expect(page.getByText('From your image: Seared scallops in a stone bowl.')).toBeVisible()
  const size = await sharp(Buffer.from(sent[0].messages[0].content[0].source.data, 'base64')).metadata()
  expect(Math.max(size.width, size.height)).toBe(1568)
  await page.getByRole('button', { name: /^Interview / }).first().click()
  const box = page.getByRole('dialog').getByRole('textbox')
  await box.fill('What would you order?')
  await box.press('Enter')
  await expect(page.getByText('The scallops.')).toBeVisible()
  expect(sent[1].description).toContain('Seared scallops in a stone bowl.')
})

test('photo: white artwork stays visible, and an unusable file does not cost the good one', async ({ page }) => {
  let sent
  await page.route(endpoint, route => { sent = route.request().postDataJSON(); return route.fulfill(reply('fashion', 'A white logo.')) })
  await page.goto('./#/fashion')
  const logo = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><circle cx="200" cy="200" r="90" fill="#fff"/></svg>')
  await attach(page, 'logo.png', 'image/png', await sharp(logo).png().toBuffer())
  await expect(preview(page)).toBeVisible()
  await attach(page, 'IMG_1.heic', 'image/heic', Buffer.from('not readable here'))
  await expect(page.getByRole('alert')).toContainText('HEIC')
  await expect(preview(page)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Meal kit delivery' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Generate Personas' }).click()
  await expect(page.locator('.persona-card')).toHaveCount(3)
  const { channels } = await sharp(Buffer.from(sent.messages[0].content[0].source.data, 'base64')).stats()
  expect(channels[0].stdev).toBeGreaterThan(20)
})

test('photo: dropping it beside the card or pasting it anywhere attaches it, and looking at the example keeps it', async ({ page }) => {
  await page.goto('./#/fashion')
  const data = (await picture(300, 300, '#336699').png().toBuffer()).toString('base64')
  const give = kind => page.evaluate(([type, encoded]) => {
    const transfer = new DataTransfer()
    transfer.items.add(new File([Uint8Array.from(atob(encoded), char => char.charCodeAt(0))], 'look.png', { type: 'image/png' }))
    const happening = type === 'drop' ? new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }) : new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true })
    document.body.dispatchEvent(happening)
    return happening.defaultPrevented
  }, [kind, data])
  for (const kind of ['drop', 'paste']) {
    expect(await give(kind)).toBe(true)
    await expect(preview(page)).toBeVisible()
    if (kind === 'drop') await page.getByRole('button', { name: 'Remove photo' }).click()
  }
  await page.getByRole('textbox').fill('My own label')
  await page.getByRole('button', { name: 'See a finished example' }).click()
  await page.getByRole('button', { name: 'Edit description' }).click()
  await expect(page.getByRole('textbox')).toHaveValue('My own label')
  await expect(preview(page)).toBeVisible()
})

test('link: works alone and without https://, and a page that cannot be read says so', async ({ page }) => {
  let sent, closed = true
  await page.route(endpoint, route => {
    sent = route.request().postDataJSON()
    return route.fulfill(closed ? { status: 400, headers: { 'Access-Control-Allow-Origin': '*' }, json: { error: { message: 'x', code: 'page', reason: 'refused' } } } : reply('deploy', 'Payroll for cafes at $39 a month.'))
  })
  await page.goto('./#/deploy')
  await page.getByRole('button', { name: '+ Link to a page' }).click()
  const link = page.getByRole('textbox', { name: 'Page', exact: true })
  await expect(link).toBeFocused()
  await link.fill('our website')
  await link.press('Enter')
  await expect(page.getByRole('alert')).toContainText('example.com')
  await link.fill('tally.example.com/pricing')
  await link.press('Enter')
  await expect(page.getByRole('alert')).toContainText('does not let Prism read it')
  await expect(link).toHaveValue('tally.example.com/pricing')
  closed = false
  await link.press('Enter')
  await expect(page.locator('.persona-card')).toHaveCount(3)
  expect(sent.url).toBe('https://tally.example.com/pricing')
  await expect(page.getByText('From tally.example.com: Payroll for cafes at $39 a month.')).toBeVisible()
})

test('goal: is shown with the results', async ({ page }) => {
  await page.route(endpoint, route => route.fulfill(reply('fitness')))
  await page.goto('./#/fitness')
  await page.getByRole('button', { name: 'Recovery', exact: true }).click()
  await page.getByRole('textbox').fill('A small strength gym')
  await page.getByRole('button', { name: 'Generate Personas' }).click()
  await expect(page.getByText('Goal: Recovery', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '← New gym' })).toBeVisible()
})
