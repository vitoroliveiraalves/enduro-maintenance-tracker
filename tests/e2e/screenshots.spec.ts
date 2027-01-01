import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { E2E_ADMIN, loginAs, signUpFresh } from './helpers/login'
import { bikeBody, seedMockupBike } from './helpers/seed'

test.skip(!process.env.SCREENSHOTS, 'screenshots only with SCREENSHOTS=1')

test('bike screen and item history', async ({ page }) => {
  await loginAs(page)
  const id = await seedMockupBike(page.request, "KTM 300 EXC '23")
  await page.goto(`/bikes/${id}`)
  await page.getByTestId('item-row').first().waitFor()
  await page.screenshot({ path: 'tests/e2e/__screenshots__/bike-screen.png' })
  await page.getByTestId('item-row').filter({ hasText: 'Wheel bearings' }).click()
  await page.getByTestId('service-entry').first().waitFor()
  await page.screenshot({ path: 'tests/e2e/__screenshots__/item-history.png' })
})

test('invoice review', async ({ page }) => {
  await signUpFresh(page)
  const bike = await page.request.post('/api/bikes', {
    data: bikeBody("KTM 300 EXC '23", [
      { name: 'Gearbox oil', everyHoursTenths: 150 },
      { name: 'Wheel bearings', everyHoursTenths: 500, everyMonths: 12 },
    ]),
  })
  if (!bike.ok()) throw new Error('seed failed')
  await page.goto('/invoice')
  await page.getByTestId('file-input').setInputFiles('tests/e2e/fixtures/invoice-garage.jpg')
  await page.waitForURL(/\/invoice\/[0-9a-f-]{36}/, { timeout: 30_000 })
  await page.getByTestId('inv-line').nth(2).waitFor({ timeout: 15_000 })
  await page.getByTestId('viewer-image').evaluate((i: HTMLImageElement) => i.decode())
  await page.screenshot({ path: 'tests/e2e/__screenshots__/invoice-review.png' })
})

test('invoice review with a shelf line', async ({ page }) => {
  await signUpFresh(page)
  const bike = await page.request.post('/api/bikes', { data: bikeBody("KTM 300 EXC '23", [{ name: 'Wheel bearings', everyHoursTenths: 500, everyMonths: 12 }]) })
  if (!bike.ok()) throw new Error('seed failed')
  const part = await page.request.post('/api/parts', { data: { clientId: crypto.randomUUID(), name: 'Rolamentos 6004', qtyHundredths: 200, startClientId: crypto.randomUUID() } })
  if (!part.ok()) throw new Error('seed failed')
  await page.goto('/invoice')
  await page.getByTestId('file-input').setInputFiles('tests/e2e/fixtures/invoice-garage.jpg')
  await page.waitForURL(/\/invoice\/[0-9a-f-]{36}/, { timeout: 30_000 })
  const line = page.getByTestId('inv-line').nth(2)
  await line.waitFor({ timeout: 15_000 })
  await line.getByTestId('line-shelf').click()
  await line.getByTestId('line-shelf-pick').fill('rolam')
  await line.getByTestId('line-shelf-option').waitFor()
  await line.scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'tests/e2e/__screenshots__/invoice-shelf-line.png' })
})

test('settings', async ({ page }) => {
  // Headless Chromium reports notifications as 'denied' and has no SW here: show a fresh phone's state.
  await page.addInitScript(() => {
    Object.defineProperty(Notification, 'permission', { get: () => 'default' })
    Object.defineProperty(ServiceWorkerContainer.prototype, 'ready', { get: () => Promise.resolve({ pushManager: { getSubscription: async () => null } }) })
  })
  await signUpFresh(page)
  const bike = await page.request.post('/api/bikes', { data: bikeBody("KTM 300 EXC '23", [{ name: 'Gearbox oil', everyHoursTenths: 150 }]) })
  if (!bike.ok()) throw new Error('seed failed')
  const { id } = (await bike.json()) as { id: string }
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
  for (const [title, dueOn, bikeId] of [['IUC', day(12), id], ['Insurance', day(80), null], ['Inspection', day(-3), id]] as const) {
    await page.request.post('/api/reminders', { data: { clientId: crypto.randomUUID(), title, dueOn, repeatYearly: true, ...(bikeId ? { bikeId } : {}) } })
  }
  await page.goto('/settings')
  await page.getByTestId('reminder-row').nth(2).waitFor()
  await page.getByTestId('push-toggle').waitFor()
  await page.screenshot({ path: 'tests/e2e/__screenshots__/settings.png' })
  await page.getByTestId('delete-confirm').fill('DELETE')
  await page.getByTestId('delete-account').scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'tests/e2e/__screenshots__/settings-account.png' })
  await page.goto(`/bikes/${id}`)
  await page.getByTestId('reminder-chip').first().waitFor()
  await page.screenshot({ path: 'tests/e2e/__screenshots__/bike-reminder-chip.png' })
})

test('offline', async ({ page, context }) => {
  await loginAs(page)
  const id = await seedMockupBike(page.request, "KTM 300 EXC '23")
  await page.goto(`/bikes/${id}`)
  await page.getByTestId('item-row').first().waitFor()
  await context.setOffline(true)
  await page.getByTestId('log-ride').click()
  await page.getByTestId('hours-input').fill('144,0')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByTestId('pending-badge').waitFor()
  await page.screenshot({ path: 'tests/e2e/__screenshots__/offline.png' })
  await page.getByTestId('pending-badge').click()
  await page.getByTestId('pending-sheet').waitFor()
  await page.screenshot({ path: 'tests/e2e/__screenshots__/offline-pending-sheet.png' })
  await context.setOffline(false)
})

test('pending sheet with a set-aside write (Retry)', async ({ page, context }) => {
  await signUpFresh(page)
  const id = await seedMockupBike(page.request, "KTM 300 EXC '23")
  await page.route('**/api/readings', (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ statusCode: 400, statusMessage: "Couldn't reach the server after several tries (503)" }) })
      : route.fallback(),
  )
  await page.goto(`/bikes/${id}`)
  await page.getByTestId('item-row').first().waitFor()
  await context.setOffline(true)
  await page.getByTestId('log-ride').click()
  await page.getByTestId('hours-input').fill('144,0')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await context.setOffline(false)
  await page.getByText("1 change couldn't be saved").waitFor()
  await page.getByTestId('pending-badge').click()
  await page.getByTestId('pending-retry').waitFor()
  await page.screenshot({ path: 'tests/e2e/__screenshots__/offline-retry.png' })
})

test('smoke: home', async ({ page }) => {
  await page.goto('/')
  await page.getByText('Dirt Garage').first().waitFor()
  await page.screenshot({ path: 'tests/e2e/__screenshots__/task-1-smoke.png' })
})

test('item notes', async ({ page }) => {
  await loginAs(page)
  const id = await seedMockupBike(page.request, "KTM 300 EXC '23")
  const detail = (await (await page.request.get(`/api/bikes/${id}`)).json()) as { items: Array<{ id: string; name: string }> }
  const chain = detail.items.find((i) => i.name === 'Chain & sprockets')!
  await page.goto(`/bikes/${id}/items/${chain.id}`)
  await page.getByTestId('note-add').click()
  await page.getByTestId('note-sheet').getByRole('button', { name: 'Torque specs', exact: true }).click()
  await page.getByLabel('Spec 1 name').fill('Rear sprocket bolts')
  await page.getByLabel('Spec 1 value').fill('35 Nm')
  await page.getByLabel('Spec 2 name').fill('Rear axle nut')
  await page.getByLabel('Spec 2 value').fill('90 Nm')
  await page.getByTestId('note-body').fill('1. Loosen the axle nut\n2. Set slack to 50–55 mm at the swingarm block\n3. Blue Loctite on sprocket bolts')
  await page.getByTestId('note-photo-input').setInputFiles('tests/e2e/fixtures/invoice-garage.jpg')
  await page.getByTestId('note-photo-new').waitFor()
  await page.screenshot({ path: 'tests/e2e/__screenshots__/note-sheet.png' })
  await page.getByTestId('note-save').click()
  await page.getByTestId('note-card').waitFor()
  await page.getByTestId('toast').waitFor({ state: 'detached', timeout: 6000 })
  await page.getByTestId('note-card').scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'tests/e2e/__screenshots__/item-notes.png' })
})

test.describe('install popup', () => {
  test.use({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1' })
  test('iPhone steps', async ({ page }) => {
    await signUpFresh(page)
    const id = await seedMockupBike(page.request, "KTM 300 EXC '23")
    await page.goto(`/bikes/${id}`)
    await page.getByTestId('install-popup').waitFor()
    await page.screenshot({ path: 'tests/e2e/__screenshots__/install-popup-ios.png' })
  })
})

test('install popup (Chrome/Android)', async ({ page }) => {
  await signUpFresh(page)
  const id = await seedMockupBike(page.request, "KTM 300 EXC '23")
  await page.goto(`/bikes/${id}`)
  await page.getByTestId('item-row').first().waitFor()
  await page.evaluate(() => {
    const e = new Event('beforeinstallprompt', { cancelable: true }) as Event & Record<string, unknown>
    e.prompt = async () => {}
    e.userChoice = Promise.resolve({ outcome: 'dismissed' })
    window.dispatchEvent(e)
  })
  await page.getByTestId('install-popup').waitFor()
  await page.screenshot({ path: 'tests/e2e/__screenshots__/install-popup-android.png' })
})

test('shelf and part sheet', async ({ page }) => {
  await signUpFresh(page)
  const bike = await page.request.post('/api/bikes', { data: bikeBody("KTM 300 EXC '23", [{ name: 'Gearbox oil', everyHoursTenths: 150 }, { name: 'Air filter clean', everyHoursTenths: 50 }]) })
  if (!bike.ok()) throw new Error('seed failed')
  const bikeId = ((await bike.json()) as { id: string }).id
  const mk = async (name: string, qty: number, extra: object = {}) => {
    const r = await page.request.post('/api/parts', { data: { clientId: crypto.randomUUID(), name, qtyHundredths: qty, startClientId: crypto.randomUUID(), ...extra } })
    if (!r.ok()) throw new Error('seed failed')
  }
  await mk('Junta escape', 200, { bikeId, minHundredths: 100 })
  await mk('Vela NGK BR8ES', 100, { bikeId, minHundredths: 300 })
  await mk('Óleo motor', 150, { unit: 'L' })
  await mk('Cabo de embraiagem', 0, { bikeId })
  await page.goto('/shelf')
  await page.getByTestId('part-row').nth(3).waitFor()
  await page.screenshot({ path: 'tests/e2e/__screenshots__/shelf.png' })
  await page.getByTestId('part-row').filter({ hasText: 'Vela' }).click()
  await page.getByTestId('part-minus').click()
  await page.getByTestId('part-plus').click()
  await page.getByTestId('part-item').first().waitFor()
  await page.getByTestId('part-history').waitFor()
  await page.screenshot({ path: 'tests/e2e/__screenshots__/part-sheet.png' })
})

test('mark done with parts and the bike stock mark', async ({ page }) => {
  await signUpFresh(page)
  const day = new Date().toISOString().slice(0, 10)
  const bike = (await (await page.request.post('/api/bikes', {
    data: bikeBody("KTM 300 EXC '23", [
      { name: 'Engine oil', everyHoursTenths: 200, lastDone: { at: day, hoursTenths: 1250, km: 3000 } },
      { name: 'Air filter clean', everyHoursTenths: 50, lastDone: { at: day, hoursTenths: 1400, km: 3700 } },
      { name: 'Chain & sprockets', everyKm: 1500, lastDone: { at: day, hoursTenths: 1100, km: 2900 } },
    ]),
  })).json()) as { id: string }
  const detail = (await (await page.request.get(`/api/bikes/${bike.id}`)).json()) as { items: Array<{ id: string; name: string }> }
  const idOf = (n: string) => detail.items.find((i) => i.name === n)!.id
  const mk = async (name: string, qty: number, extra: object = {}) => {
    const r = await page.request.post('/api/parts', { data: { clientId: crypto.randomUUID(), name, qtyHundredths: qty, startClientId: crypto.randomUUID(), bikeId: bike.id, ...extra } })
    if (!r.ok()) throw new Error('seed failed')
  }
  await mk('Oil filter', 100, { itemIds: [idOf('Engine oil')] })
  await mk('Air filter', 0, { itemIds: [idOf('Air filter clean')] })
  await mk('Motorex 10W-50', 150, { unit: 'L' })
  await page.goto(`/bikes/${bike.id}`)
  await page.getByTestId('item-stock').first().waitFor()
  await page.screenshot({ path: 'tests/e2e/__screenshots__/bike-stock.png' })
  await page.getByTestId('item-row').filter({ hasText: 'Engine oil' }).click()
  await page.getByTestId('mark-done').click()
  await page.getByTestId('parts-used-row').first().waitFor()
  await page.getByTestId('parts-add-open').click()
  await page.getByTestId('parts-add').fill('motorex')
  await page.getByTestId('parts-add-option').waitFor()
  await page.screenshot({ path: 'tests/e2e/__screenshots__/mark-done-parts.png' })
})

test('shopping list', async ({ page }) => {
  await signUpFresh(page)
  const bike = await page.request.post('/api/bikes', { data: bikeBody("KTM 300 EXC '23", [{ name: 'Gearbox oil', everyHoursTenths: 150 }, { name: 'Wheel bearings', everyHoursTenths: 500 }]) })
  if (!bike.ok()) throw new Error('seed failed')
  const { id } = (await bike.json()) as { id: string }
  const detail = (await (await page.request.get(`/api/bikes/${id}`)).json()) as { items: Array<{ id: string; name: string }> }
  const mk = (name: string, extra: object) => page.request.post('/api/parts', { data: { clientId: crypto.randomUUID(), name, startClientId: crypto.randomUUID(), ...extra } })
  await mk('Two-stroke oil', { unit: 'L', qtyHundredths: 150, minHundredths: 200, bikeId: id })
  await mk('Spark plug NGK', { qtyHundredths: 100, minHundredths: 200, bikeId: id })
  await mk('Rolamentos 6004', { qtyHundredths: 0, bikeId: id, itemIds: [detail.items[1]!.id] })
  const entry = (text: string, extra: object = {}) => page.request.post('/api/shopping', { data: { clientId: crypto.randomUUID(), text, ...extra } })
  await entry('Chain lube', { bikeId: id })
  await entry('Zip ties')
  const done = (await (await entry('Brake fluid DOT 4')).json()) as { id: string }
  await page.request.patch(`/api/shopping/${done.id}`, { data: { done: true } })
  await page.goto('/shelf')
  await page.getByTestId('shelf-tab-buy').click()
  await page.getByTestId('buy-manual').nth(2).waitFor()
  await page.screenshot({ path: 'tests/e2e/__screenshots__/shopping.png' })
})

test('add bike km only and a street bike', async ({ page }) => {
  await signUpFresh(page)
  await page.goto('/bikes/new')
  await page.getByLabel('Name').fill('CB 500')
  await page.getByLabel('Make').fill('Honda')
  await page.getByLabel('Model').fill('CB500F')
  await page.getByText('4T', { exact: true }).click()
  await page.getByTestId('meters-choice').getByText('Km only').click()
  await page.getByLabel('Current km').fill('3812')
  await page.screenshot({ path: 'tests/e2e/__screenshots__/add-bike-km-only.png' })
  await page.getByRole('button', { name: 'Next: maintenance items' }).click()
  await page.getByRole('button', { name: 'Save bike' }).click()
  await page.waitForURL(/\/bikes\/[0-9a-f-]{36}$/)
  await page.getByTestId('item-row').first().waitFor()
  await page.screenshot({ path: 'tests/e2e/__screenshots__/street-bike.png' })
})

test('mic on the bike screen, idle and recording', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext()
      const osc = ctx.createOscillator()
      const dest = ctx.createMediaStreamDestination()
      osc.connect(dest)
      osc.start()
      return dest.stream
    }
  })
  await signUpFresh(page)
  const id = await seedMockupBike(page.request, "KTM 300 EXC '23")
  await page.goto(`/bikes/${id}`)
  await page.getByTestId('item-row').first().waitFor()
  await page.getByTestId('mic').waitFor()
  await page.screenshot({ path: 'tests/e2e/__screenshots__/mic.png' })
  await page.getByTestId('mic').click()
  await page.getByTestId('mic-recording').waitFor()
  await page.waitForTimeout(1200)
  await page.screenshot({ path: 'tests/e2e/__screenshots__/mic-recording.png' })
  await page.getByTestId('mic-cancel').click()
})

test('voice review card and a sourced answer', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext()
      const osc = ctx.createOscillator()
      const dest = ctx.createMediaStreamDestination()
      osc.connect(dest)
      osc.start()
      return dest.stream
    }
  })
  await signUpFresh(page)
  const id = await seedMockupBike(page.request, "KTM 300 EXC '23")
  await page.request.post('/api/parts', { data: { clientId: crypto.randomUUID(), startClientId: crypto.randomUUID(), name: 'Junta escape (exhaust gasket)', qtyHundredths: 200 } })
  await page.goto(`/bikes/${id}`)
  await page.getByTestId('mic').click()
  await page.waitForTimeout(400)
  await page.getByTestId('mic').click()
  const t = page.getByTestId('voice-transcript')
  await t.waitFor()
  await t.fill('Changed the engine oil today at 143')
  await page.getByTestId('voice-resend').click()
  await page.getByTestId('voice-card').waitFor()
  await page.screenshot({ path: 'tests/e2e/__screenshots__/voice-review.png' })
  await t.fill('How many exhaust gaskets do I have?')
  await page.getByTestId('voice-resend').click()
  await page.getByTestId('voice-source').first().waitFor()
  await page.screenshot({ path: 'tests/e2e/__screenshots__/voice-answer.png' })
  // Talk again from the sheet: clear "listening" state while recording.
  await page.getByTestId('voice-followup').click()
  await page.getByTestId('voice-recording').waitFor()
  await page.waitForTimeout(500)
  await page.screenshot({ path: 'tests/e2e/__screenshots__/voice-talk-again.png' })
})

test('correct total sheet', async ({ page }) => {
  await loginAs(page)
  const id = await seedMockupBike(page.request, "KTM 300 EXC '23")
  await page.goto(`/bikes/${id}/settings`)
  await page.getByTestId('correct-total').click()
  await page.getByTestId('correct-hours').waitFor()
  await page.screenshot({ path: 'tests/e2e/__screenshots__/correct-total.png' })
})

test('invoices list, saved invoice and delete with a stock warning', async ({ page }) => {
  await signUpFresh(page)
  const bike = await page.request.post('/api/bikes', { data: bikeBody("KTM 300 EXC '23", [{ name: 'Wheel bearings', everyHoursTenths: 500, everyMonths: 12 }]) })
  if (!bike.ok()) throw new Error('seed failed')
  const bikeId = ((await bike.json()) as { id: string }).id
  const cats = (await (await page.request.get('/api/categories')).json()) as Array<{ id: string; kind: string }>
  const cat = (k: string) => cats.find((c) => c.kind === k)!.id
  const up = await page.request.post('/api/documents', {
    multipart: { clientId: crypto.randomUUID(), files: { name: 'invoice.jpg', mimeType: 'image/jpeg', buffer: readFileSync('tests/e2e/fixtures/invoice-garage.jpg') } },
  })
  const docId = ((await up.json()) as { id: string }).id
  const partClientId = crypto.randomUUID()
  const ok = await page.request.post(`/api/documents/${docId}/confirm`, {
    data: {
      clientId: crypto.randomUUID(), bikeId, at: '2026-11-02', garageName: 'Moto Garage Braga', forceTotals: true,
      lines: [
        { description: 'Pneu Michelin Enduro Medium 140/80-18', amountCents: 12900, categoryId: cat('tyres') },
        { description: 'Mão de obra', amountCents: 3000, categoryId: cat('labour') },
        { description: 'Junta escape', amountCents: 5640, categoryId: cat('parts'), shelf: { clientId: crypto.randomUUID(), partClientId, name: 'Junta escape', qtyHundredths: 200 } },
      ],
    },
  })
  if (!ok.ok()) throw new Error(`confirm failed ${ok.status()}`)
  const parts = (await (await page.request.get('/api/parts')).json()) as Array<{ id: string }>
  await page.request.post(`/api/parts/${parts[0]!.id}/movements`, { data: { clientId: crypto.randomUUID(), qtyHundredths: -300 } })
  await page.request.post('/api/documents', {
    multipart: { clientId: crypto.randomUUID(), files: { name: 'b.jpg', mimeType: 'image/jpeg', buffer: readFileSync('tests/e2e/fixtures/invoice-qr.jpg') } },
  })

  await page.goto('/invoice')
  await page.getByTestId('invoice-row').nth(1).waitFor()
  await page.getByTestId('invoice-list').scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'tests/e2e/__screenshots__/invoices-list.png' })
  await page.goto(`/invoice/${docId}`)
  await page.getByTestId('saved-lines').waitFor()
  await page.getByTestId('viewer-image').evaluate((i: HTMLImageElement) => i.decode())
  await page.getByTestId('change').scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'tests/e2e/__screenshots__/invoice-saved.png' })
  await page.getByTestId('delete').click()
  await page.getByTestId('delete-ask').scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'tests/e2e/__screenshots__/invoice-delete.png' })
})

test('looks: garage and bike in Stamped Steel and the tricolor', async ({ page }) => {
  await signUpFresh(page)
  const id = await seedMockupBike(page.request, "KTM 300 EXC '23")
  const cb = await page.request.post('/api/bikes', { data: { ...bikeBody('CB500F', []), make: 'Honda', model: 'CB500F', year: 2020, stroke: '4T', meters: 'km', km: 12040 } })
  if (!cb.ok()) throw new Error('seed failed')
  for (const look of ['steel', 'tricolor'] as const) {
    await page.goto('/settings')
    await page.getByRole('radio', { name: look === 'steel' ? /Stamped Steel/ : /Old-school tricolor/ }).check()
    await page.goto('/')
    await page.getByTestId('bike-card').nth(1).waitFor()
    await page.screenshot({ path: `tests/e2e/__screenshots__/look-${look}-garage.png` })
    await page.goto(`/bikes/${id}`)
    await page.getByTestId('item-row').first().waitFor()
    await page.screenshot({ path: `tests/e2e/__screenshots__/look-${look}-bike.png` })
  }
})

test('skeletons: garage and bike while loading', async ({ page }) => {
  await signUpFresh(page)
  const id = await seedMockupBike(page.request, "KTM 300 EXC '23")
  const hold = async (route: import('@playwright/test').Route) => { await new Promise((r) => setTimeout(r, 6000)); await route.continue().catch(() => {}) }
  await page.route('**/api/bikes', hold)
  await page.goto('/')
  await page.getByTestId('skeleton').waitFor()
  await page.screenshot({ path: 'tests/e2e/__screenshots__/skeleton-garage.png' })
  await page.unroute('**/api/bikes')
  await page.route(`**/api/bikes/${id}`, hold)
  await page.goto(`/bikes/${id}`)
  await page.getByTestId('bike-loading').waitFor()
  await page.screenshot({ path: 'tests/e2e/__screenshots__/skeleton-bike.png' })
})

test.describe('in Portuguese (pt-PT phone)', () => {
  test.use({ locale: 'pt-PT' })
  test('garage, bike, history, costs and settings', async ({ page }) => {
    await signUpFresh(page)
    const id = await seedMockupBike(page.request, "KTM 300 EXC '23")
    await page.goto('/')
    await page.getByTestId('bike-card').first().waitFor()
    await page.screenshot({ path: 'tests/e2e/__screenshots__/pt-garage.png' })
    await page.goto(`/bikes/${id}`)
    await page.getByTestId('item-row').first().waitFor()
    await page.screenshot({ path: 'tests/e2e/__screenshots__/pt-bike.png' })
    await page.goto('/history')
    await page.waitForLoadState('networkidle')
    await page.screenshot({ path: 'tests/e2e/__screenshots__/pt-history.png' })
    await page.goto('/costs')
    await page.waitForLoadState('networkidle')
    await page.screenshot({ path: 'tests/e2e/__screenshots__/pt-costs.png' })
    await page.goto('/settings')
    await page.getByTestId('language-section').scrollIntoViewIfNeeded()
    await page.screenshot({ path: 'tests/e2e/__screenshots__/pt-settings-language.png' })
  })
})

test('admin riders', async ({ page, browser }) => {
  const ctx = await browser.newContext()
  const rider = await ctx.newPage()
  await signUpFresh(rider)
  await rider.request.post('/api/bikes', { data: bikeBody("KTM 300 EXC '23", [{ name: 'Gearbox oil', everyHoursTenths: 150 }]) })
  await ctx.close()
  await loginAs(page, E2E_ADMIN)
  await page.goto('/admin')
  await page.getByTestId('admin-rider').first().waitFor()
  await page.screenshot({ path: 'tests/e2e/__screenshots__/admin-riders.png' })
})

function makeTextPdf(pages: string[]): Buffer {
  const objects: string[] = []
  const fontId = 3
  const pageIds: number[] = []
  let nextId = 4
  const bodyParts: Array<{ id: number; body: string }> = []
  for (const text of pages) {
    const escaped = text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
    const stream = `BT /F1 12 Tf 72 720 Td (${escaped}) Tj ET`
    const contentId = nextId++
    const pageId = nextId++
    pageIds.push(pageId)
    bodyParts.push({
      id: contentId,
      body: `${contentId} 0 obj\n<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream\nendobj\n`,
    })
    bodyParts.push({
      id: pageId,
      body: `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`,
    })
  }
  objects.push(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`)
  objects.push(`2 0 obj\n<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>\nendobj\n`)
  objects.push(`3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`)
  for (const part of bodyParts.sort((a, b) => a.id - b.id)) objects.push(part.body)
  const header = '%PDF-1.4\n'
  const offsets: number[] = [0]
  let cursor = Buffer.byteLength(header, 'latin1')
  for (const obj of objects) {
    offsets.push(cursor)
    cursor += Buffer.byteLength(obj, 'latin1')
  }
  const xrefStart = cursor
  let xref = `xref\n0 ${offsets.length}\n0000000000 65535 f \n`
  for (let i = 1; i < offsets.length; i++) xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`
  const trailer = `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`
  return Buffer.from(header + objects.join('') + xref + trailer, 'latin1')
}

test('manuals pdf search and fluid top-up', async ({ page }) => {
  await signUpFresh(page)
  const carRes = await page.request.post('/api/bikes', {
    data: {
      clientId: crypto.randomUUID(),
      name: 'VW Golf',
      make: 'VW',
      model: 'Golf',
      year: 2018,
      vehicleType: 'car',
      meters: 'km',
      km: 101_000,
      items: [
        {
          name: 'Engine oil + filter',
          everyKm: 15_000,
          everyMonths: 12,
          lastDone: { at: new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10), km: 100_000 },
        },
      ],
    },
  })
  expect(carRes.ok()).toBeTruthy()
  const car = (await carRes.json()) as { id: string }
  const detail = (await (await page.request.get(`/api/bikes/${car.id}`)).json()) as { items: Array<{ id: string }> }
  const itemId = detail.items[0]!.id

  const pdf = makeTextPdf([
    'Front axle nut torque 85 Nm and fork oil capacity 615 ml',
    'Spark plug gap 0.6 mm and rear axle nut torque 100 Nm',
  ])
  const uploadRes = await page.request.post(`/api/bikes/${car.id}/manuals`, {
    multipart: {
      clientId: crypto.randomUUID(),
      kind: 'shop',
      title: 'Golf Workshop Manual',
      file: { name: 'golf-workshop.pdf', mimeType: 'application/pdf', buffer: pdf },
    },
  })
  expect(uploadRes.ok()).toBeTruthy()

  await page.goto(`/bikes/${car.id}`)
  await page.getByTestId('manuals-chip').click()
  await page.getByTestId('manual-open').first().click()
  await page.getByTestId('pdf-canvas').waitFor()
  await page.getByTestId('pdf-search-input').fill('torque')
  await expect(page.getByTestId('pdf-search-count')).toHaveText('1 / 2')
  await page.waitForTimeout(200)
  await page.screenshot({ path: 'tests/e2e/__screenshots__/manuals-pdf-search.png' })

  await page.goto(`/bikes/${car.id}/items/${itemId}`)
  await page.getByTestId('mark-done').click()
  await page.getByTestId('md-mode-topup').click()
  await page.getByTestId('md-topup-preset-500').click()
  await page.getByTestId('md-notes').fill('0.5 L Castrol 5W-30')
  await page.screenshot({ path: 'tests/e2e/__screenshots__/top-up-sheet.png' })

  await page.getByTestId('md-save').click()
  await page.getByTestId('item-topup-summary').waitFor()
  await page.getByTestId('service-topup-badge').first().waitFor()
  await page.screenshot({ path: 'tests/e2e/__screenshots__/top-up-item.png' })
})

test('mark done above latest reading prompt', async ({ page }) => {
  await signUpFresh(page)
  const id = await seedMockupBike(page.request, "KTM 300 EXC '23")
  await page.goto(`/bikes/${id}`)
  await page.getByTestId('item-row').filter({ hasText: 'Engine/gear oil' }).click()
  await page.getByTestId('mark-done').click()
  await page.getByTestId('md-hours').fill('146,5')
  await page.getByTestId('md-km').fill('3920')
  await page.getByTestId('md-save').click()
  await page.getByTestId('md-update-reading-prompt').waitFor()
  await page.getByTestId('md-update-reading-prompt').scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'tests/e2e/__screenshots__/mark-done-above-latest.png' })
})

test('forgot and reset password screens', async ({ page }) => {
  await page.goto('/forgot-password')
  await page.getByLabel('Email').fill('rider@example.com')
  await page.screenshot({ path: 'tests/e2e/__screenshots__/forgot-password.png' })

  await page.getByRole('button', { name: 'Send reset link' }).click()
  await page.getByTestId('forgot-sent').waitFor()
  await page.screenshot({ path: 'tests/e2e/__screenshots__/forgot-password-sent.png' })

  await page.goto('/reset-password?token=demo-token')
  await page.getByLabel('New password (min. 8 characters)').waitFor()
  await page.screenshot({ path: 'tests/e2e/__screenshots__/reset-password.png' })
})

test('shelf photos and stock scan', async ({ page }) => {
  await signUpFresh(page)
  const bike = (await (await page.request.post('/api/bikes', { data: bikeBody("KTM 300 EXC '23", [{ name: 'Air filter clean', everyHoursTenths: 50 }]) })).json()) as { id: string }
  const filter = (await (await page.request.post('/api/parts', {
    data: { clientId: crypto.randomUUID(), name: 'Twin Air Filter', qtyHundredths: 200, minHundredths: 100, bikeId: bike.id, startClientId: crypto.randomUUID() },
  })).json()) as { id: string }
  await page.request.post(`/api/parts/${filter.id}/photos`, {
    multipart: { clientId: crypto.randomUUID(), file: { name: 'filter.jpg', mimeType: 'image/jpeg', buffer: readFileSync('tests/e2e/fixtures/receipt-rc.jpg') } },
  })
  const oil = (await (await page.request.post('/api/parts', {
    data: { clientId: crypto.randomUUID(), name: 'Motorex Cross Power 2T', qtyHundredths: 150, unit: 'L', startClientId: crypto.randomUUID() },
  })).json()) as { id: string }
  await page.request.post(`/api/parts/${oil.id}/photos`, {
    multipart: { clientId: crypto.randomUUID(), file: { name: 'oil.jpg', mimeType: 'image/jpeg', buffer: readFileSync('tests/e2e/fixtures/invoice-garage.jpg') } },
  })

  await page.goto('/shelf')
  await page.getByTestId('part-thumb').nth(1).evaluate((i: HTMLImageElement) => i.decode())
  await page.screenshot({ path: 'tests/e2e/__screenshots__/shelf-photos.png' })

  await page.getByTestId('part-row').filter({ hasText: 'Twin Air Filter' }).click()
  await page.getByTestId('part-photo').locator('img').evaluate((i: HTMLImageElement) => i.decode())
  await page.getByTestId('part-photo').scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'tests/e2e/__screenshots__/part-sheet-photos.png' })
  await page.getByTestId('sheet-close').click()

  await page.getByTestId('scan-stock').click()
  await page.getByTestId('scan-file-input').setInputFiles(['tests/e2e/fixtures/receipt-rc.jpg', 'tests/e2e/fixtures/invoice-garage.jpg'])
  await page.getByTestId('scan-submit').click()
  await page.getByTestId('scan-card').nth(1).waitFor()
  await page.screenshot({ path: 'tests/e2e/__screenshots__/stock-scan-review.png' })
})

test('invoice review when the bike fails to load', async ({ page }) => {
  await signUpFresh(page)
  const bike = await page.request.post('/api/bikes', { data: bikeBody("KTM 300 EXC '23", [{ name: 'Wheel bearings', everyHoursTenths: 500 }]) })
  if (!bike.ok()) throw new Error('seed failed')
  const { id } = (await bike.json()) as { id: string }
  await page.route(`**/api/bikes/${id}`, (route) => route.fulfill({ status: 404, body: '{}' }))
  await page.goto('/invoice')
  await page.getByTestId('file-input').setInputFiles('tests/e2e/fixtures/invoice-garage.jpg')
  await page.waitForURL(/\/invoice\/[0-9a-f-]{36}/, { timeout: 30_000 })
  await page.getByTestId('inv-line').nth(2).waitFor({ timeout: 15_000 })
  await page.getByTestId('bike-failed').waitFor()
  await page.getByTestId('confirm').scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'tests/e2e/__screenshots__/invoice-bike-failed.png' })
})

test('changing an invoice whose bike was removed', async ({ page }) => {
  await signUpFresh(page)
  const mk = async (name: string, items: unknown[]) => ((await (await page.request.post('/api/bikes', { data: bikeBody(name, items) })).json()) as { id: string }).id
  const id = await mk("KTM 300 EXC '23", [{ name: 'Wheel bearings', everyHoursTenths: 500 }])
  await mk('Honda CRF 250', [])
  await page.goto('/invoice')
  await page.getByTestId('file-input').setInputFiles('tests/e2e/fixtures/invoice-garage.jpg')
  await page.waitForURL(/\/invoice\/[0-9a-f-]{36}/, { timeout: 30_000 })
  const url = page.url()
  await page.getByTestId('inv-bike').selectOption({ label: "KTM 300 EXC '23" })
  await page.getByTestId('item-chip').waitFor()
  await page.getByTestId('confirm').click()
  await page.waitForURL(`/bikes/${id}`)
  await page.request.patch(`/api/bikes/${id}`, { data: { archived: true } })
  await page.goto(url)
  await page.getByTestId('change').click()
  await page.getByTestId('item-chip').waitFor()
  await page.getByTestId('inv-bike').evaluate((e) => e.scrollIntoView({ block: 'start' }))
  await page.screenshot({ path: 'tests/e2e/__screenshots__/invoice-bike-removed.png' })
})
