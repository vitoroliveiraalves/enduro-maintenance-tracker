import { expect, test } from '@playwright/test'
import { signUpFresh } from './helpers/login'
import { bikeBody } from './helpers/seed'

test('shelf photos: attach on create, thumbnail, lightbox viewer, add/remove on edit', async ({ page }) => {
  await signUpFresh(page)
  await page.goto('/shelf')

  await page.getByTestId('add-part').click()
  await page.getByTestId('part-name').fill('Twin Air Filter')
  await page.getByTestId('part-start').fill('2')
  await page.getByTestId('part-photo-input').setInputFiles('tests/e2e/fixtures/invoice-garage.jpg')
  await expect(page.getByTestId('part-photo-new')).toHaveCount(1)
  await page.getByTestId('part-save').click()
  await expect(page.getByTestId('part-sheet')).toBeHidden()

  const row = page.getByTestId('part-row').filter({ hasText: 'Twin Air Filter' })
  await expect(row.getByTestId('part-thumb')).toBeVisible()
  await expect.poll(() => row.getByTestId('part-thumb').evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true)

  // Open part, inspect photo in full-size viewer, then add a second photo and remove the first.
  await row.click()
  await expect(page.getByTestId('part-photo')).toHaveCount(1)
  await page.getByTestId('part-photo').first().getByRole('button', { name: 'Open photo' }).click()
  await expect(page.getByTestId('part-photo-viewer')).toBeVisible()
  await page.getByTestId('part-photo-viewer').click()
  await expect(page.getByTestId('part-photo-viewer')).toHaveCount(0)

  await page.getByTestId('part-photo-input').setInputFiles('tests/e2e/fixtures/invoice-qr.jpg')
  await expect(page.getByTestId('part-photo-new')).toHaveCount(1)
  await page.getByTestId('part-photo-remove').first().click()
  await expect(page.getByTestId('part-photo')).toHaveCount(0)
  await page.getByTestId('part-save').click()
  await expect(page.getByTestId('part-sheet')).toBeHidden()

  await page.reload()
  await expect(page.getByTestId('part-row').filter({ hasText: 'Twin Air Filter' }).getByTestId('part-thumb')).toBeVisible()
  await page.getByTestId('part-row').filter({ hasText: 'Twin Air Filter' }).click()
  await expect(page.getByTestId('part-photo')).toHaveCount(1)
})

test('shelf photos: another rider cannot read, upload or delete my part photos', async ({ page, request: req }) => {
  await signUpFresh(page)
  const part = (await (await page.request.post('/api/parts', { data: { clientId: crypto.randomUUID(), name: 'Private Filter' } })).json()) as { id: string }
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4])
  const photo = (await (await page.request.post(`/api/parts/${part.id}/photos`, { multipart: { clientId: crypto.randomUUID(), file: { name: 'p.jpg', mimeType: 'image/jpeg', buffer: jpeg } } })).json()) as { id: string }
  expect(photo.id).toBeTruthy()

  // Second rider with separate cookie jar
  const email = `parts-${crypto.randomUUID()}@example.com`
  expect((await req.post('/api/auth/sign-up/email', { data: { email, password: 'enduro-pass-1', name: 'other' } })).ok()).toBeTruthy()
  expect((await req.get(`/api/parts/${part.id}/photos/${photo.id}`)).status()).toBe(404)
  expect((await req.post(`/api/parts/${part.id}/photos`, { multipart: { clientId: crypto.randomUUID(), file: { name: 'p.jpg', mimeType: 'image/jpeg', buffer: jpeg } } })).status()).toBe(404)
  expect((await req.delete(`/api/parts/${part.id}/photos/${photo.id}`)).status()).toBe(404)
  expect((await page.request.get(`/api/parts/${part.id}/photos/${photo.id}`)).status()).toBe(200)
})

test('part sheet: camera scan fills fields and attaches photo', async ({ page }) => {
  await signUpFresh(page)
  await page.request.post('/api/bikes', { data: bikeBody('KTM 300 EXC', [{ name: 'Spark plug', everyHoursTenths: 300 }]) })

  await page.goto('/shelf')
  await page.getByTestId('add-part').click()
  await page.getByTestId('part-scan-input').setInputFiles('tests/e2e/fixtures/receipt-rc.jpg')

  // Mock single scan fills NGK BR8ES Spark Plug, qty 2, notes, and keeps photo attached
  await expect(page.getByTestId('part-name')).toHaveValue('NGK BR8ES Spark Plug')
  await expect(page.getByTestId('part-start')).toHaveValue('2')
  await expect(page.getByTestId('part-notes')).toHaveValue('Part #5422 · 2T plug')
  await expect(page.getByTestId('part-photo-new')).toHaveCount(1)

  await page.getByTestId('part-save').click()
  await expect(page.getByTestId('part-sheet')).toBeHidden()
  const row = page.getByTestId('part-row').filter({ hasText: 'NGK BR8ES Spark Plug' })
  await expect(row.getByTestId('part-qty')).toHaveText('2')
  await expect(row.getByTestId('part-thumb')).toBeVisible()
})

test('stock scan sheet: multi-part scan creates new part and restocks existing with photos', async ({ page }) => {
  await signUpFresh(page)
  const bike = (await (await page.request.post('/api/bikes', { data: bikeBody('KTM 300 EXC', [{ name: 'Air filter clean', everyHoursTenths: 50 }]) })).json()) as { id: string }
  await page.request.post('/api/parts', {
    data: { clientId: crypto.randomUUID(), startClientId: crypto.randomUUID(), name: 'Twin Air Filter', qtyHundredths: 100, bikeId: bike.id },
  })

  await page.goto('/shelf')
  await page.getByTestId('scan-stock').click()
  await expect(page.getByTestId('stock-scan-sheet')).toBeVisible()

  await page.getByTestId('scan-file-input').setInputFiles(['tests/e2e/fixtures/invoice-garage.jpg', 'tests/e2e/fixtures/receipt-rc.jpg'])
  await expect(page.getByTestId('scan-photo-thumb')).toHaveCount(2)
  await page.getByTestId('scan-submit').click()

  // Review cards: 1 Restock (Twin Air Filter) + 1 New part (Motorex Cross Power 2T)
  const cards = page.getByTestId('scan-card')
  await expect(cards).toHaveCount(2)
  await expect(cards.nth(0).getByTestId('scan-card-badge')).toHaveText('Restock')
  await expect(cards.nth(1).getByTestId('scan-card-badge')).toHaveText('New part')
  await expect(cards.nth(1).getByTestId('scan-card-name')).toHaveValue('Motorex Cross Power 2T')
  await expect(cards.nth(0).getByTestId('scan-card-attach')).toBeChecked()
  await expect(cards.nth(1).getByTestId('scan-card-attach')).toBeChecked()

  await page.getByTestId('scan-confirm').click()
  await expect(page.getByTestId('stock-scan-sheet')).toBeHidden()

  const restocked = page.getByTestId('part-row').filter({ hasText: 'Twin Air Filter' })
  await expect(restocked.getByTestId('part-qty')).toHaveText('3')
  await expect(restocked.getByTestId('part-thumb')).toBeVisible()

  const created = page.getByTestId('part-row').filter({ hasText: 'Motorex Cross Power 2T' })
  await expect(created.getByTestId('part-qty')).toHaveText('1 L')
  await expect(created.getByTestId('part-thumb')).toBeVisible()
})

test('stock scan: unreadable photo shows calm message', async ({ page }) => {
  await signUpFresh(page)
  const failRes = await page.request.post('/api/parts/scan', {
    multipart: {
      mode: 'multi',
      files: { name: 'fail.jpg', mimeType: 'image/jpeg', buffer: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from('MOCK-FAIL')]) },
    },
  })
  expect(failRes.ok()).toBeTruthy()
  expect(await failRes.json()).toEqual({ readable: false, items: [] })

  await page.route('**/api/parts/scan', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ readable: false, items: [] }) }),
  )
  await page.goto('/shelf')
  await page.getByTestId('scan-stock').click()
  await page.getByTestId('scan-file-input').setInputFiles('tests/e2e/fixtures/invoice-garage.jpg')
  await page.getByTestId('scan-submit').click()
  await expect(page.getByTestId('scan-error')).toContainText("Couldn't identify any parts in the photo")
})
