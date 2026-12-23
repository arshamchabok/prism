import { test, expect } from 'playwright/test'
import AxeBuilder from '@axe-core/playwright'

const axe = async page => (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations
const boxes = (page, selector) => page.locator(selector).evaluateAll(list => list.filter(el => el.offsetWidth).map(el => { const { left, right, top, bottom } = el.getBoundingClientRect(); return { name: el.textContent || el.className, left, right, top, bottom } }))

for (const [width, height] of [[320, 568], [375, 812], [430, 932], [844, 390], [899, 900], [900, 900], [1024, 640], [1159, 800], [1160, 800], [1440, 900], [1920, 1080]]) {
  test(`toolbar at ${width}x${height}: nothing overlaps, overflows, or leaves a gap`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await page.goto('./#/fashion')
    await page.evaluate(() => document.fonts.ready)
    const items = await boxes(page, '.nav-logo, .nav-tools li, .nav-side > a, .nav-here, .nav-toggle')
    items.sort((a, b) => a.left - b.left)
    for (let i = 0; i < items.length; i++) {
      expect(items[i].left, items[i].name).toBeGreaterThanOrEqual(0)
      expect(items[i].right, items[i].name).toBeLessThanOrEqual(width)
      if (i) expect(items[i].left, `${items[i - 1].name} / ${items[i].name}`).toBeGreaterThanOrEqual(items[i - 1].right - 0.5)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    // Logo, tools and side links read as three groups, never as one crowd.
    const [tools] = await boxes(page, '.nav-tools')
    if (tools) {
      const [logo] = await boxes(page, '.nav-logo')
      const [side] = await boxes(page, '.nav-side')
      expect(tools.left - logo.right).toBeGreaterThanOrEqual(24)
      expect(side.left - tools.right).toBeGreaterThanOrEqual(24)
    }
    // The page starts exactly where the bar ends.
    const [bar] = await boxes(page, '.nav')
    const [content] = await boxes(page, '#app')
    expect(bar.top).toBe(0)
    expect(content.top).toBe(bar.bottom)

    const toggle = page.getByRole('button', { name: 'Open menu' })
    if (width >= 900) {
      await expect(toggle).toBeHidden()
      // The beam sits exactly under the current tool.
      const [beam] = await boxes(page, '.nav-beam')
      const [current] = await boxes(page, '.nav-tools a[aria-current]')
      expect(Math.abs(beam.left - current.left)).toBeLessThan(1)
      expect(Math.abs(beam.right - current.right)).toBeLessThan(1)
      return
    }
    await toggle.click()
    const [sheet] = await boxes(page, '#nav-sheet')
    expect(sheet).toMatchObject({ left: 0, right: width, top: bar.bottom, bottom: height })
    for (const link of await boxes(page, '#nav-sheet a')) expect(link.bottom - link.top, link.name).toBeGreaterThanOrEqual(44)
    // Every destination can be reached, by scrolling the sheet if need be.
    const last = page.locator('#nav-sheet').getByRole('link', { name: 'GitHub' })
    await last.scrollIntoViewIfNeeded()
    await expect(last).toBeInViewport()
  })
}

test('toolbar lines up with the results below it', async ({ page }) => {
  for (const width of [1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('./')
    await page.getByRole('button', { name: 'See a finished example' }).click()
    await expect(page.locator('.personas-grid')).toBeVisible()
    const [logo] = await boxes(page, '.nav-logo')
    const [title] = await boxes(page, '.results-title')
    const [button] = await boxes(page, '.nav-github')
    const [grid] = await boxes(page, '.personas-grid')
    expect(Math.abs(logo.left - title.left)).toBeLessThan(1)
    expect(Math.abs(button.right - grid.right)).toBeLessThan(1)
    await page.reload()
  }
})

test('the bar stays put between tools and marks where you are', async ({ page }) => {
  await page.goto('./')
  await page.locator('.nav').evaluate(el => { el.dataset.kept = 'yes' })
  const bar = page.getByRole('navigation', { name: 'Main navigation' })
  for (const [name, heading] of [['Plate', /diners/], ['Fitness', /members/], ['Any product', /customer/]]) {
    await bar.getByRole('link', { name, exact: true }).click()
    await expect(page.getByRole('heading', { level: 1 })).toContainText(heading)
    await expect(bar.locator('[aria-current=page]:visible')).toHaveText([name])
  }
  await expect(page.locator('.nav')).toHaveAttribute('data-kept', 'yes')
  await bar.getByRole('link', { name: 'About' }).click()
  await expect(bar.locator('[aria-current=page]:visible')).toHaveText(['About'])
  await expect(page.locator('.nav-beam')).toHaveCSS('opacity', '0')
})

test('phone menu: accessible, closes on Escape, on choosing, and on turning wide', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('./#/plate')
  const open = page.getByRole('button', { name: 'Open menu' })
  const sheet = page.locator('#nav-sheet')
  await open.click()
  expect(await axe(page)).toEqual([])
  await expect(sheet.locator('[aria-current=page]')).toContainText('Plate')
  // The page behind cannot be tabbed into.
  expect(await page.locator('#app').evaluate(el => el.inert)).toBe(true)
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  await expect(open).toBeFocused()
  await open.click()
  await sheet.getByRole('link', { name: /Deploy/ }).click()
  await expect(sheet).toBeHidden()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('buyer')
  expect(await page.locator('#app').evaluate(el => el.inert)).toBe(false)
  await open.click()
  await page.setViewportSize({ width: 1200, height: 844 })
  await expect(sheet).toBeHidden()
  await page.locator('.example-pill').first().click()
})
