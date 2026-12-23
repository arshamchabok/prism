import { test, expect } from 'playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { apiResponse, personas } from '../fixtures.js'

const endpoint = 'https://prismapi.arshamchabok.workers.dev/**'
const axe = async page => (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations
const generate = async (page, text = 'A helpful service for busy families') => {
  await page.getByRole('textbox').first().fill(text)
  await page.getByRole('button', { name: /^Generate (Personas|Profiles)/ }).click()
}

for (const kind of ['main', 'fashion', 'deploy', 'plate', 'fitness']) {
  test(`${kind}: compare view shows all three profiles and stays accessible`, async ({ page }) => {
    await page.route(endpoint, route => route.fulfill({ json: apiResponse(kind) }))
    await page.goto(kind === 'main' ? './' : `./#/${kind}`)
    await generate(page)
    await page.getByRole('button', { name: 'Compare' }).click()
    await expect(page.locator('.persona-card')).toHaveCount(0)
    await expect(page.locator('thead th')).toHaveCount(3)
    expect(await axe(page)).toEqual([])
    await page.screenshot({ path: `test-results/${kind}-compare.png`, fullPage: true })
    await page.setViewportSize({ width: 375, height: 812 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.getByRole('button', { name: 'Profiles' }).click()
    await expect(page.locator('.persona-card')).toHaveCount(3)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
}

test('keyboard submit, copy, edit, and re-run keep the draft and the profiles', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const sent = []
  let status = 200
  await page.route(endpoint, route => {
    sent.push(route.request().postDataJSON())
    return status === 200 ? route.fulfill({ json: apiResponse('main') }) : route.fulfill({ status, json: {} })
  })
  await page.goto('./')
  const input = page.getByRole('textbox')
  await input.fill('A helpful service for busy families')
  await input.press('Control+Enter')
  await expect(page.locator('.persona-card')).toHaveCount(3)

  const clipboard = () => page.evaluate(() => navigator.clipboard.readText())
  await page.getByRole('button', { name: 'Copy messaging hook for Alex Rivera' }).click()
  await expect.poll(clipboard).toBe(personas('main')[0].messagingHook)
  await expect(page.locator('.persona-slot.is-open')).toHaveCount(0)
  await page.getByRole('button', { name: 'Copy all as text' }).click()
  await expect.poll(clipboard).toContain('## Samira Haddad')

  await page.getByRole('button', { name: 'Generate again' }).click()
  await expect.poll(() => sent.length).toBe(2)
  expect(sent[1]).toEqual(sent[0])
  await expect(page.locator('.persona-card')).toHaveCount(3)

  // A failed re-run reports the problem without losing what is on screen.
  status = 502
  await page.getByRole('button', { name: 'Generate again' }).click()
  await expect(page.getByRole('alert')).toContainText('temporarily unavailable')
  await expect(page.locator('.persona-card')).toHaveCount(3)

  await page.getByRole('button', { name: 'Edit description' }).click()
  await expect(input).toHaveValue('A helpful service for busy families')
  await page.getByRole('button', { name: 'Back to your profiles' }).click()
  await expect(page.locator('.persona-card')).toHaveCount(3)
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('cancelling a re-run returns to the existing profiles', async ({ page }) => {
  let calls = 0
  await page.route(endpoint, route => { if (++calls === 1) return route.fulfill({ json: apiResponse('main') }) })
  await page.goto('./')
  await generate(page)
  await page.getByRole('button', { name: 'Generate again' }).click()
  await page.getByRole('button', { name: 'Cancel generation' }).click()
  await expect(page.locator('.persona-card')).toHaveCount(3)
})

test('menu photos are not downloaded until the menu is used', async ({ page }) => {
  const requests = []
  await page.setViewportSize({ width: 390, height: 844 })
  page.on('request', request => requests.push(request.url()))
  await page.goto('./')
  await expect(page.getByRole('textbox')).toBeVisible()
  await page.waitForLoadState('networkidle')
  expect(requests.filter(url => /\.webp|\.jpg/.test(url))).toEqual([])
  await page.getByRole('button', { name: 'Open menu' }).click()
  await expect(page.locator('#nav-sheet').getByRole('link', { name: /Fashion/ })).toBeVisible()
  await expect.poll(() => requests.some(url => url.endsWith('.webp'))).toBe(true)
  expect(await axe(page)).toEqual([])
})

test('long drafts show the remaining length and an example resizes the field', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('./')
  const input = page.getByRole('textbox')
  const before = (await input.boundingBox()).height
  await page.getByRole('button', { name: 'B2B project management' }).click()
  expect((await input.boundingBox()).height).toBeGreaterThan(before)
  await input.fill('a'.repeat(790))
  await expect(page.getByText('10 characters left')).toBeVisible()
})

for (const [route, heading] of [['about', 'How it works'], ['privacy', 'At a glance']]) {
  test(`${route}: section links scroll instead of leaving the page`, async ({ page }) => {
    await page.goto(`./#/${route}`)
    await page.getByRole('navigation', { name: 'On this page' }).getByRole('link', { name: heading }).click()
    await expect(page.getByRole('heading', { name: heading })).toBeInViewport()
    await expect(page.getByRole('heading', { name: 'Page not found' })).toHaveCount(0)
    expect(await axe(page)).toEqual([])
  })
}
