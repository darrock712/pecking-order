import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'

const play = (page: Page) => page.getByRole('button', { name: /Play today’s puzzle/ })
const lock = (page: Page) => page.locator('button.lock')
const tileNames = async (page: Page) => {
  const labels = await page.locator('button.tile').evaluateAll((tiles) => tiles.map((t) => t.getAttribute('aria-label') ?? ''))
  const at = (label: string) => Number(/position (\d)/.exec(label)?.[1])
  return labels.sort((a, b) => at(a) - at(b)).map((label) => label.split(', position')[0])
}

/** Locks in whatever is on screen, twice if the first try isn't perfect, then waits for the result. */
async function finishRound(page: Page) {
  await lock(page).click()
  const notQuite = page.getByText('Not quite!')
  const result = page.locator('.result')
  await expect(notQuite.or(result)).toBeVisible()
  if (await notQuite.isVisible()) await lock(page).click()
  await expect(result).toBeVisible()
}

async function expectAccessible(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => `${n.target} ${n.any[0]?.message ?? ''}`).join('; ')}`)).toEqual([])
}

test.beforeEach(async ({ page }) => {
  // One fixed day, so every run plays the same three rounds. Reduced motion skips the animations.
  await page.clock.setFixedTime(new Date('2026-12-26T12:00:00'))
  await page.emulateMedia({ reducedMotion: 'reduce' })
})

test('a whole day can be played, and the result survives a reload', async ({ page }) => {
  const problems: string[] = []
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()))
  page.on('pageerror', (e) => problems.push(e.message))
  page.on('request', (r) => !/^(http:\/\/localhost:4173|data:|blob:)/.test(r.url()) && problems.push(`outside request: ${r.url()}`))

  await page.goto('/')
  await play(page).click()
  for (let round = 1; round <= 3; round++) {
    await finishRound(page)
    await page.locator('.result button.primary').click()
  }
  await expect(page.getByRole('region', { name: 'Today’s result' })).toBeVisible()
  const total = await page.locator('.meter').getAttribute('aria-label')

  await page.reload()
  await page.getByRole('button', { name: /See today’s result/ }).click()
  await expect(page.locator('.meter')).toHaveAttribute('aria-label', total!)
  expect(problems).toEqual([])
})

test('tiles can be reordered with the keyboard alone', async ({ page }) => {
  await page.goto('/')
  await play(page).focus()
  await page.keyboard.press('Enter')
  const before = await tileNames(page)
  await page.getByRole('button', { name: new RegExp(`^${before[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}, position 1`) }).focus()
  await page.keyboard.press('ArrowDown')
  await expect.poll(() => tileNames(page)).toEqual([before[1], before[0], ...before.slice(2)])
})

test('reloading after a wrong first try does not give it back', async ({ page }) => {
  await page.goto('/')
  await play(page).click()
  await lock(page).click()
  await expect(page.getByText('Not quite!')).toBeVisible()
  await page.reload()
  const resume = page.getByRole('button', { name: /Play today’s puzzle|Continue/ })
  if (await resume.isVisible()) await resume.click()
  await expect(page.getByText('Not quite!')).toBeVisible()
})

test('works offline after the first visit', async ({ page, context }) => {
  await page.goto('/')
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.reload() // the worker controls the page, and has cached it, from this load on
  await expect(play(page)).toBeVisible()
  await context.setOffline(true)
  await page.reload()
  await play(page).click()
  await expect(lock(page)).toBeVisible()
})

for (const colorScheme of ['light', 'dark'] as const) {
  test(`no WCAG A or AA problems on any screen (${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await page.goto('/')
    await expect(play(page)).toBeVisible()
    await expectAccessible(page)
    await play(page).click()
    await expect(lock(page)).toBeVisible()
    await expectAccessible(page)
    for (let round = 1; round <= 3; round++) {
      await finishRound(page)
      if (round === 1) await expectAccessible(page)
      await page.locator('.result button.primary').click()
    }
    await expect(page.getByRole('region', { name: 'Today’s result' })).toBeVisible()
    await expectAccessible(page)
  })
}
