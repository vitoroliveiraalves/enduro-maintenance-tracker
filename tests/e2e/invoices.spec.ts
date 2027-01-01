import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { signUpFresh } from './helpers/login'
import { bikeBody } from './helpers/seed'

// Mock reader (see invoice-review.spec.ts): tyre 129,00 · labour (read wrong) · wheel bearings 56,40; QR total 215,40.
const GARAGE = 'tests/e2e/fixtures/invoice-garage.jpg'

test('saved invoices: listed, opened from History, moved to another bike with a fixed line, then deleted', async ({ page }) => {
  await signUpFresh(page)
  for (const [name, items] of [['Invoice KTM', [{ name: 'Wheel bearings', everyHoursTenths: 500 }]], ['Second bike', []]] as const) {
    const r = await page.request.post('/api/bikes', { data: bikeBody(name, [...items]) })
    expect(r.ok()).toBeTruthy()
  }

  await page.goto('/invoice')
  await expect(page.getByTestId('invoice-list-empty')).toBeVisible()
  await page.getByTestId('file-input').setInputFiles(GARAGE)
  await page.waitForURL(/\/invoice\/[0-9a-f-]{36}/, { timeout: 30_000 })
  const docId = new URL(page.url()).pathname.split('/').pop()!
  const lines = page.getByTestId('inv-line')
  await expect(lines).toHaveCount(3, { timeout: 15_000 })
  await page.getByTestId('inv-bike').selectOption({ label: 'Invoice KTM' })
  await lines.nth(1).getByTestId('line-amount').fill('30,00')
  await page.getByTestId('inv-garage').fill('Moto Braga')
  await page.getByTestId('confirm').click()
  await page.waitForURL(/\/bikes\//)

  // Listed on the Invoice tab
  await page.goto('/invoice')
  const row = page.getByTestId('invoice-row')
  await expect(row).toHaveCount(1)
  await expect(row).toContainText('Moto Braga')
  await expect(row.getByTestId('invoice-row-note')).toContainText('Invoice KTM')
  await expect(row.getByTestId('invoice-row-total')).toHaveText('215,40 €')

  // Opened from History's 🧾
  await page.goto('/history')
  await page.getByTestId('history-invoice').click()
  await page.waitForURL(`/invoice/${docId}`)
  await expect(page.getByTestId('saved-bike')).toContainText('Invoice KTM')

  // Change: another bike, the tyre was read wrong
  await page.getByTestId('change').click()
  await expect(lines).toHaveCount(3)
  await expect(lines.nth(0).getByTestId('line-amount')).toHaveValue('129,00')
  await expect(lines.nth(2).getByTestId('item-chip')).toHaveText(['Wheel bearings ×'])
  await page.getByTestId('change-cancel').click()
  await expect(page.getByTestId('saved-lines')).toBeVisible()
  await page.getByTestId('change').click()
  await page.getByTestId('inv-bike').selectOption({ label: 'Second bike' })
  await lines.nth(0).getByTestId('line-amount').fill('120,00')
  await page.getByTestId('confirm').click()
  await page.getByTestId('force-save').click() // 9,00 short of the QR total now
  await expect(page.getByTestId('saved-lines')).toContainText('120,00 €')
  await expect(page.getByTestId('saved-bike')).toContainText('Second bike')

  await page.goto('/invoice')
  await expect(row.getByTestId('invoice-row-note')).toContainText('Second bike')
  await expect(row.getByTestId('invoice-row-total')).toHaveText('206,40 €')

  // Delete with everything it made
  await row.click()
  await page.getByTestId('delete').click()
  await expect(page.getByTestId('delete-ask')).toContainText('its 3 costs (206,40 €)')
  await page.getByTestId('delete-confirm').click()
  await page.waitForURL('/invoice')
  await expect(page.getByTestId('invoice-list-empty')).toBeVisible()
  await page.goto('/history')
  await expect(page.getByTestId('history-expense')).toHaveCount(0)
  await expect(page.getByTestId('history-service')).toHaveCount(0)
})

/** Two bikes and the garage invoice under review; the wheel bearings line only matches an item on the first bike. */
async function reviewWithTwoBikes(page: Page) {
  await signUpFresh(page)
  const ids: string[] = []
  for (const [name, items] of [['Invoice KTM', [{ name: 'Wheel bearings', everyHoursTenths: 500 }]], ['Second bike', []]] as const) {
    const r = await page.request.post('/api/bikes', { data: bikeBody(name, [...items]) })
    expect(r.ok()).toBeTruthy()
    ids.push((await r.json()).id)
  }
  await page.goto('/invoice')
  await page.getByTestId('file-input').setInputFiles(GARAGE)
  await page.waitForURL(/\/invoice\/[0-9a-f-]{36}/, { timeout: 30_000 })
  const lines = page.getByTestId('inv-line')
  await expect(lines).toHaveCount(3, { timeout: 15_000 })
  await page.getByTestId('inv-bike').selectOption({ label: 'Invoice KTM' })
  await expect(lines.nth(2).getByTestId('item-chip')).toHaveText(['Wheel bearings ×'])
  await lines.nth(1).getByTestId('line-amount').fill('30,00')
  return { ktm: ids[0]!, second: ids[1]!, docUrl: page.url(), lines }
}

/** Keeps a bike's answer waiting, like a weak signal does, until the returned function is called. */
async function holdBike(page: Page, bikeId: string) {
  let release = () => {}
  const held = new Promise<void>((resolve) => { release = resolve })
  await page.route(`**/api/bikes/${bikeId}`, async (route) => {
    await held
    await route.continue()
  })
  return release
}

test('Save waits for the newly picked bike, so the other bike\'s items are never sent', async ({ page }) => {
  const { second, lines } = await reviewWithTwoBikes(page)
  const release = await holdBike(page, second)
  await page.getByTestId('inv-bike').selectOption({ label: 'Second bike' })
  await expect(page.getByTestId('confirm')).toBeDisabled()
  release()
  await expect(page.getByTestId('confirm')).toBeEnabled()
  await expect(lines.nth(2).getByTestId('item-chip')).toHaveCount(0)
  await page.getByTestId('confirm').click()
  await page.waitForURL(`/bikes/${second}`)
})

test('another bike picked while Change still loads the saved one: a late answer and the old hours are dropped', async ({ page }) => {
  const { ktm, second, docUrl, lines } = await reviewWithTwoBikes(page)
  await page.getByTestId('inv-hours').fill('100')
  await page.getByTestId('confirm').click()
  await page.waitForURL(`/bikes/${ktm}`)

  await page.goto(docUrl)
  await expect(page.getByTestId('saved-bike')).toContainText('Invoice KTM')
  const release = await holdBike(page, ktm)
  await page.getByTestId('change').click()
  await expect(page.getByTestId('inv-hours')).toHaveValue('100.0')
  const secondLoaded = page.waitForResponse(`**/api/readings/${second}`)
  await page.getByTestId('inv-bike').selectOption({ label: 'Second bike' })
  await secondLoaded
  await expect(page.getByTestId('inv-hours')).toHaveValue('') // no reading of its own on that day
  const late = page.waitForResponse(`**/api/bikes/${ktm}`)
  release()
  await (await late).finished()
  await expect(lines.nth(2).getByTestId('item-chip')).toHaveCount(0)
  await page.getByTestId('confirm').click()
  await expect(page.getByTestId('saved-bike')).toContainText('Second bike')
})

test('Change keeps the saved item links when the readings fail to load', async ({ page }) => {
  const { ktm, docUrl, lines } = await reviewWithTwoBikes(page)
  await page.getByTestId('confirm').click()
  await page.waitForURL(`/bikes/${ktm}`)

  await page.route(`**/api/readings/${ktm}`, (route) => route.fulfill({ status: 503, body: '{}' }))
  await page.goto(docUrl)
  await page.getByTestId('change').click()
  await expect(page.getByTestId('confirm')).toBeEnabled()
  await expect(lines.nth(2).getByTestId('item-chip')).toHaveText(['Wheel bearings ×'])
  await page.getByTestId('inv-garage').fill('Moto Braga')
  await page.getByTestId('confirm').click()
  await expect(page.getByTestId('supplier-name')).toHaveText('Moto Braga')
  await page.goto('/history')
  await expect(page.getByTestId('history-service')).toHaveCount(1)
})

test('Change closes with a reason when the bike cannot load, and works on the next try', async ({ page, browser }) => {
  const { ktm, docUrl } = await reviewWithTwoBikes(page)
  await page.getByTestId('confirm').click()
  await page.waitForURL(`/bikes/${ktm}`)

  // The rider's other phone: signed in, with no synced copy of the bike to fall back on.
  const context = await browser.newContext({ storageState: await page.context().storageState() })
  const other = await context.newPage()
  await other.route(`**/api/bikes/${ktm}`, (route) => route.abort())
  await other.goto(docUrl)
  await other.getByTestId('change').click()
  await expect(other.getByTestId('inv-error')).toContainText('try again when you')
  await expect(other.getByTestId('saved-lines')).toBeVisible()

  await other.unroute(`**/api/bikes/${ktm}`)
  await other.getByTestId('change').click()
  await expect(other.getByTestId('inv-line').nth(2).getByTestId('item-chip')).toHaveText(['Wheel bearings ×'])
  await expect(other.getByTestId('confirm')).toBeEnabled()
  await context.close()
})

test('a bike picked in Change that cannot load holds Save until it does, so its service is not lost', async ({ page }) => {
  const { ktm, docUrl, lines } = await reviewWithTwoBikes(page)
  await page.getByTestId('inv-bike').selectOption({ label: 'Second bike' })
  await expect(lines.nth(2).getByTestId('item-chip')).toHaveCount(0)
  await page.getByTestId('confirm').click()
  await page.waitForURL(/\/bikes\//)

  await page.goto(docUrl)
  await page.getByTestId('change').click()
  await expect(page.getByTestId('confirm')).toBeEnabled()
  const url = `**/api/bikes/${ktm}`
  await page.route(url, (route) => route.fulfill({ status: 404, body: '{}' })) // never falls back to the synced copy
  const failed = page.waitForResponse(url)
  await page.getByTestId('inv-bike').selectOption({ label: 'Invoice KTM' })
  await (await failed).finished()
  await expect(page.getByTestId('bike-failed')).toBeVisible()
  await expect(page.getByTestId('confirm')).toBeDisabled()

  await page.unroute(url)
  await page.getByTestId('bike-retry').click()
  await expect(page.getByTestId('bike-failed')).toHaveCount(0)
  await expect(lines.nth(2).getByTestId('item-chip')).toHaveText(['Wheel bearings ×'])
  await page.getByTestId('confirm').click()
  await expect(page.getByTestId('saved-bike')).toContainText('Invoice KTM')
  await page.goto('/history')
  await expect(page.getByTestId('history-service')).toHaveCount(1)
})

for (const what of ['bike', 'item'] as const) {
  test(`changing an invoice after its ${what} was removed keeps its bike and its service`, async ({ page }) => {
    const { ktm, docUrl, lines } = await reviewWithTwoBikes(page)
    await page.getByTestId('confirm').click()
    await page.waitForURL(`/bikes/${ktm}`)
    const { items } = (await (await page.request.get(`/api/bikes/${ktm}`)).json()) as { items: Array<{ id: string }> }
    const removed = await page.request.patch(what === 'bike' ? `/api/bikes/${ktm}` : `/api/items/${items[0]!.id}`, { data: { archived: true } })
    expect(removed.ok()).toBeTruthy()

    await page.goto(docUrl)
    await page.getByTestId('change').click()
    await expect(page.getByTestId('inv-bike').locator('option:checked')).toHaveText(what === 'bike' ? 'Invoice KTM (removed)' : 'Invoice KTM')
    await expect(lines.nth(2).getByTestId('item-chip')).toHaveText(['Wheel bearings ×'])
    await page.getByTestId('inv-garage').fill('Moto Braga')
    await page.getByTestId('confirm').click()
    await expect(page.getByTestId('supplier-name')).toHaveText('Moto Braga')
    await expect(page.getByTestId('saved-bike')).toHaveAttribute('href', `/bikes/${ktm}`)
    const services = (await (await page.request.get('/api/services')).json()) as Array<{ bikeId: string }>
    expect(services.map((s) => s.bikeId)).toEqual([ktm])
  })
}
