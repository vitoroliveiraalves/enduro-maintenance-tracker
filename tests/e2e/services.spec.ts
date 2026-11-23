import { expect, test } from '@playwright/test'
import { loginAs, signUpFresh } from './helpers/login'
import { bikeBody } from './helpers/seed'

test('mark done with a comma cost, standalone expense, history, delete', async ({ page }) => {
  await loginAs(page)
  await page.getByTestId('add-bike').click()
  await page.getByLabel('Name').fill('Svc Bike')
  await page.getByLabel('Make').fill('KTM')
  await page.getByLabel('Model').fill('300 EXC')
  await page.getByLabel('Current hours').fill('142,5')
  await page.getByLabel('Current km').fill('3812')
  await page.getByRole('button', { name: 'Next: maintenance items' }).click()
  const draft = page.getByTestId('item-draft').filter({ has: page.locator('input[aria-label="Item name"]') }).first()
  await draft.locator('summary').click()
  await page.getByLabel('Gearbox oil last done hours').fill('122')
  await page.getByRole('button', { name: 'Save bike' }).click()
  await expect(page).toHaveURL(/\/bikes\/[0-9a-f-]{36}$/)

  const gearbox = page.getByTestId('item-row').filter({ hasText: 'Gearbox oil' })
  await expect(gearbox.getByTestId('item-state')).toHaveText(/overdue/)

  // Mark done lives on the item page: sheet is an accessible dialog; Esc closes and focus returns to the button
  await gearbox.click()
  await expect(page).toHaveURL(/\/bikes\/[0-9a-f-]{36}\/items\/[0-9a-f-]{36}$/)
  const trigger = page.getByTestId('mark-done')
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: 'Mark done: Gearbox oil' })
  await expect(dialog).toBeVisible()
  await expect(dialog).toHaveAttribute('aria-modal', 'true')
  await expect(page.getByTestId('md-date')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toBeFocused()

  await trigger.click()
  await expect(page.getByTestId('md-hours')).toHaveValue('142.5')
  await page.getByTestId('md-cost').fill('abc')
  await page.getByTestId('md-save').click()
  await expect(page.getByTestId('md-error')).toContainText('Enter the cost')
  await page.getByTestId('md-cost').fill('24,90')
  await expect(page.getByTestId('md-error')).toHaveCount(0)
  if (process.env.SCREENSHOTS) await page.screenshot({ path: 'tests/e2e/__screenshots__/mark-done.png' })
  await page.getByTestId('md-save').click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByTestId('item-state')).not.toHaveText(/overdue/)
  await expect(page.getByTestId('service-entry')).toHaveCount(2)
  await expect(page.getByTestId('service-entry').first()).toContainText('24,90 €')
  await page.getByTestId('back-to-bike').click()
  await expect(gearbox.getByTestId('item-state')).not.toHaveText(/overdue/)

  // Standalone expense from History
  await page.getByTestId('tab-history').click()
  const svcRow = page.getByTestId('history-service').filter({ hasText: 'Svc Bike' }).filter({ hasText: '24,90 €' })
  await expect(svcRow).toContainText('Gearbox oil')
  await expect(svcRow).toContainText('DIY')
  await expect(svcRow.getByTestId('history-amount')).toHaveText('24,90 €')
  await page.getByTestId('add-expense').click()
  await page.getByTestId('ex-amount').fill('41,60')
  await page.getByTestId('ex-description').fill('Fuel for the e2e')
  await page.getByTestId('ex-save').click()
  await expect(page.getByTestId('expense-sheet')).toHaveCount(0)
  const fuel = page.getByTestId('history-expense').filter({ hasText: 'Fuel for the e2e' })
  await expect(fuel).toContainText('Fuel')
  await expect(fuel.getByTestId('history-amount')).toHaveText('41,60 €')
  if (process.env.SCREENSHOTS) await page.screenshot({ path: 'tests/e2e/__screenshots__/history.png' })

  // Delete the service with an in-page confirmation: status falls back to overdue
  await svcRow.getByTestId('delete-service').click()
  await svcRow.getByTestId('confirm-delete').click()
  await expect(svcRow).toHaveCount(0)
  await page.getByTestId('tab-garage').click()
  await page.getByTestId('bike-card').filter({ hasText: 'Svc Bike' }).first().click()
  await expect(page.getByTestId('item-row').filter({ hasText: 'Gearbox oil' }).getByTestId('item-state')).toHaveText(/overdue/)
})

test('parts used in mark done: stock marks, shelf counts, history line, use anyway', async ({ page }) => {
  await signUpFresh(page)
  const bike = (await (await page.request.post('/api/bikes', {
    data: bikeBody('Parts Bike', [{ name: 'Engine oil', everyHoursTenths: 200, lastDone: { at: new Date().toISOString().slice(0, 10), hoursTenths: 1250, km: 3000 } }]),
  })).json()) as { id: string }
  const detail = (await (await page.request.get(`/api/bikes/${bike.id}`)).json()) as { items: Array<{ id: string }> }
  const itemId = detail.items[0]!.id
  const mk = async (name: string, qty: number, extra: object) => {
    const r = await page.request.post('/api/parts', { data: { clientId: crypto.randomUUID(), name, qtyHundredths: qty, startClientId: crypto.randomUUID(), bikeId: bike.id, ...extra } })
    expect(r.ok()).toBeTruthy()
  }
  await mk('Oil filter', 100, { itemIds: [itemId] })
  await mk('Motorex 10W-50', 150, { unit: 'L' })
  const counts = async () => {
    const rows = (await (await page.request.get('/api/parts')).json()) as Array<{ name: string; qtyHundredths: number }>
    return Object.fromEntries(rows.map((p) => [p.name, p.qtyHundredths]))
  }

  await page.goto(`/bikes/${bike.id}`)
  const row = page.getByTestId('item-row').filter({ hasText: 'Engine oil' })
  await expect(row.getByTestId('item-state')).toHaveText('2.5h left')
  await expect(row.getByTestId('item-stock')).toHaveText('✓ in stock')
  await row.getByTestId('item-stock').click()
  await expect(page).toHaveURL(new RegExp(`/shelf\\?item=${itemId}$`))
  await expect(page.getByTestId('part-row')).toHaveCount(1)
  await page.goBack()

  await row.click()
  await page.getByTestId('mark-done').click()
  const parts = page.getByTestId('parts-used')
  await expect(parts.getByTestId('parts-used-row')).toHaveCount(1)
  await expect(parts.getByTestId('parts-used-check')).toBeChecked()
  await expect(parts.getByTestId('parts-used-qty')).toHaveValue('1')
  await page.getByTestId('parts-add-open').click()
  await page.getByTestId('parts-add').fill('motorex')
  await page.getByTestId('parts-add-option').click()
  await expect(parts.getByTestId('parts-used-row')).toHaveCount(2)
  await parts.getByTestId('parts-used-qty').nth(1).fill('0,5')
  await page.getByTestId('md-save').click()
  await expect(page.getByTestId('mark-done-sheet')).toHaveCount(0)
  await expect(page.getByTestId('service-parts').first()).toHaveText('Parts: 0.5 L Motorex 10W-50, Oil filter')
  expect(await counts()).toEqual({ 'Oil filter': 0, 'Motorex 10W-50': 100 })

  // Back to "soon" after a ride: the filter is gone, so the row says so.
  const reading = await page.request.post('/api/readings', { data: { clientId: crypto.randomUUID(), bikeId: bike.id, hoursTenths: 1600, km: 3900 } })
  expect(reading.ok()).toBeTruthy()
  await page.goto(`/bikes/${bike.id}`)
  await expect(row.getByTestId('item-stock')).toHaveText('✗ no spare')

  // Using more than the shelf has needs "Use anyway".
  await row.click()
  await page.getByTestId('mark-done').click()
  await expect(parts.getByTestId('parts-used-check')).not.toBeChecked()
  await parts.getByTestId('parts-used-check').check()
  await expect(page.getByTestId('parts-short')).toBeVisible()
  await page.getByTestId('md-save').click()
  await expect(page.getByTestId('md-error')).toContainText('Use anyway')
  await page.getByTestId('parts-use-anyway').click()
  await page.getByTestId('md-save').click()
  await expect(page.getByTestId('mark-done-sheet')).toHaveCount(0)
  expect((await counts())['Oil filter']).toBe(-100)
})

test('top-up inside Mark done logs oil added and consumption without resetting service interval', async ({ page }) => {
  await signUpFresh(page)
  const carRes = await page.request.post('/api/bikes', {
    data: {
      clientId: crypto.randomUUID(),
      name: 'Daily Car',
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

  await page.goto(`/bikes/${car.id}/items/${itemId}`)
  const beforeState = await page.getByTestId('item-state').textContent()

  await page.getByTestId('mark-done').click()
  await page.getByTestId('md-mode-topup').click()
  await page.getByTestId('md-topup-preset-500').click()
  await expect(page.getByTestId('md-topup-ml')).toHaveValue('500')
  await page.getByTestId('md-save').click()
  await expect(page.getByTestId('mark-done-sheet')).toHaveCount(0)

  // Interval countdown must NOT reset on a top-up
  await expect(page.getByTestId('item-state')).toHaveText(beforeState!)
  await expect(page.getByTestId('service-entry')).toHaveCount(2)
  await expect(page.getByTestId('service-topup-badge').first()).toContainText(/500 ml/)
  await expect(page.getByTestId('item-topup-summary')).toContainText('500 ml')
  await expect(page.getByTestId('item-topup-rate')).toHaveText('0.50 L / 1 000 km')
})

test('mark done above the reading on its day → a warning the rider can accept', async ({ page }) => {
  await signUpFresh(page)
  const day = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString().slice(0, 10)
  const res = await page.request.post('/api/bikes', { data: bikeBody('Warn Bike', [{ name: 'Gearbox oil', everyHoursTenths: 150 }]) })
  expect(res.ok()).toBeTruthy()
  const bikeId = ((await res.json()) as { id: string }).id
  const r = await page.request.post('/api/readings', { data: { clientId: crypto.randomUUID(), bikeId, at: `${day(10)}T10:00:00Z`, hoursTenths: 1300, km: 3500 } })
  expect(r.ok()).toBeTruthy()

  await page.goto(`/bikes/${bikeId}`)
  await page.getByTestId('item-row').filter({ hasText: 'Gearbox oil' }).click()
  await page.getByTestId('mark-done').click()
  await page.getByTestId('md-date').fill(day(5))
  await page.getByTestId('md-hours').fill('130')
  await page.getByTestId('md-km').fill('3600') // above the 3500 km read 10 days ago, below today's 3812
  await page.getByTestId('md-save').click()
  const warn = page.getByTestId('md-above-reading')
  await expect(warn).toContainText("the bike had 3500 km — the service can't be at 3600 km")
  await expect(page.getByTestId('md-error')).toHaveCount(0)
  await page.getByTestId('md-force-reading').click()
  await expect(page.getByTestId('mark-done-sheet')).toHaveCount(0)
  const svcs = (await (await page.request.get(`/api/services?bikeId=${bikeId}`)).json()) as Array<{ km: number | null }>
  expect(svcs.map((s) => s.km)).toContain(3600)
})

test('mark done and top-up above latest reading → prompts to update latest reading, Fix it, big-jump note, Update & save', async ({ page }) => {
  await signUpFresh(page)
  const res = await page.request.post('/api/bikes', {
    data: bikeBody('Latest Prompt Bike', [
      { name: 'Gearbox oil', everyHoursTenths: 150, lastDone: { at: new Date(Date.now() - 10 * 86_400_000).toISOString().slice(0, 10), hoursTenths: 1300, km: 3500 } },
    ]),
  })
  expect(res.ok()).toBeTruthy()
  const bikeId = ((await res.json()) as { id: string }).id

  await page.goto(`/bikes/${bikeId}`)
  await page.getByTestId('item-row').filter({ hasText: 'Gearbox oil' }).click()
  await page.getByTestId('mark-done').click()

  // Big jump shows typo warning in prompt; Fix it returns to form and focuses input
  await page.getByTestId('md-hours').fill('1450')
  await expect(page.getByTestId('md-above-latest-hint')).toContainText('Above latest reading')
  await page.getByTestId('md-save').click()
  await expect(page.getByTestId('md-update-reading-prompt')).toContainText('1450.0 h is above the latest reading')
  await expect(page.getByTestId('md-big-jump-warn')).toContainText('check for a typo')
  await page.getByTestId('md-update-reading-fix').click()
  await expect(page.getByTestId('md-update-reading-prompt')).toHaveCount(0)

  // Fix typo to 145,5 h and accept Update & save
  await page.getByTestId('md-hours').fill('145,5')
  await page.getByTestId('md-save').click()
  const prompt = page.getByTestId('md-update-reading-prompt')
  await expect(prompt).toContainText('145.5 h is above the latest reading (142.5 h)')
  await expect(prompt).toContainText('Update the latest reading to 145.5 h')
  await expect(page.getByTestId('md-big-jump-warn')).toHaveCount(0)
  await page.getByTestId('md-update-reading-confirm').click()
  await expect(page.getByTestId('mark-done-sheet')).toHaveCount(0)
  await expect(page.getByTestId('toast')).toContainText('reading updated')

  await page.getByTestId('back-to-bike').click()
  await expect(page.getByTestId('hours-value')).toHaveText('145.5 h')

  // km-only car top-up above latest reading updates reading without resetting service interval
  const carRes = await page.request.post('/api/bikes', {
    data: {
      clientId: crypto.randomUUID(),
      name: 'TopUp Prompt Car',
      make: 'VW',
      model: 'Golf',
      year: 2019,
      vehicleType: 'car',
      meters: 'km',
      km: 100_500,
      items: [
        {
          name: 'Engine oil + filter',
          everyKm: 15_000,
          everyMonths: 12,
          lastDone: { at: new Date(Date.now() - 20 * 86_400_000).toISOString().slice(0, 10), km: 100_000 },
        },
      ],
    },
  })
  expect(carRes.ok()).toBeTruthy()
  const car = (await carRes.json()) as { id: string }
  await page.goto(`/bikes/${car.id}`)
  const beforeState = await page.getByTestId('item-row').first().getByTestId('item-state').textContent()
  await page.getByTestId('item-row').first().click()
  await page.getByTestId('mark-done').click()
  await page.getByTestId('md-mode-topup').click()
  await page.getByTestId('md-topup-preset-500').click()
  await page.getByTestId('md-km').fill('101000')
  await page.getByTestId('md-save').click()
  await expect(page.getByTestId('md-update-reading-prompt')).toContainText('save this top-up')
  await page.getByTestId('md-update-reading-confirm').click()
  await expect(page.getByTestId('mark-done-sheet')).toHaveCount(0)
  await expect(page.getByTestId('item-topup-rate')).toHaveText('0.50 L / 1 000 km')
  await expect(page.getByTestId('item-state')).toHaveText(/14\s000 km left/)
  expect(beforeState).toBe('11 months left')
  await page.getByTestId('back-to-bike').click()
  await expect(page.getByTestId('km-value')).toHaveText(/101\s000/)
})
