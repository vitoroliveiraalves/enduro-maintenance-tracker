import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { bikeBody } from './helpers/seed'

/**
 * Bad dates, ids and numbers against every route that takes them: always a
 * 400 (or 404 for an id in the path), never a 500 from Postgres or toISOString.
 */
const BAD_DAYS = ['2026-13-45', '0000-01-01', '2026-02-30', 'yesterday']
const BAD_TIMES = ['0000-01-01T00:00:00Z', '2026-13-45T00:00:00Z', '+275760-09-13T00:00:00Z', '2026-02-30T10:00:00Z', 'nope']
const HUGE = 99_999_999_999
const today = () => new Date().toISOString().slice(0, 10)
const uuid = () => crypto.randomUUID()

test('bad input is a 400/404, never a 500', async ({ request }) => {
  const user = { email: `bad-${uuid()}@example.com`, password: 'enduro-pass-1', name: 'rider' }
  expect((await request.post('/api/auth/sign-up/email', { data: user })).ok()).toBeTruthy()

  // Fixtures: a bike with one item, a category, an expense, a reminder and an uploaded invoice.
  const bike = (await (await request.post('/api/bikes', { data: bikeBody('Bad input', [{ name: 'Oil', everyHoursTenths: 150 }]) })).json()) as { id: string }
  const detail = (await (await request.get(`/api/bikes/${bike.id}`)).json()) as { items: Array<{ id: string }> }
  const itemId = detail.items[0]!.id
  const categories = (await (await request.get('/api/categories')).json()) as Array<{ id: string }>
  const categoryId = categories[0]!.id
  const expense = (await (await request.post('/api/expenses', { data: { clientId: uuid(), at: today(), amountCents: 1000, categoryId } })).json()) as { id: string }
  const reminder = (await (await request.post('/api/reminders', { data: { clientId: uuid(), title: 'IUC', dueOn: '2027-03-15' } })).json()) as { id: string }
  const upload = await request.post('/api/documents', {
    multipart: { clientId: uuid(), files: { name: 'invoice.jpg', mimeType: 'image/jpeg', buffer: readFileSync('tests/e2e/fixtures/invoice-garage.jpg') } },
  })
  expect(upload.ok()).toBeTruthy()
  const docId = ((await upload.json()) as { id: string }).id
  const note = (await (await request.post(`/api/items/${itemId}/notes`, { data: { clientId: uuid(), title: 'Torque specs' } })).json()) as { id: string }
  for (const id of [bike.id, itemId, categoryId, expense.id, reminder.id, docId, note.id]) expect(id).toBeTruthy()

  type Case = [method: 'get' | 'post' | 'patch' | 'delete', url: string, data: unknown, expected: number]
  const cases: Case[] = []
  const svc = (over: object) => ({ clientId: uuid(), bikeId: bike.id, at: today(), by: 'diy', itemIds: [itemId], ...over })
  const exp = (over: object) => ({ clientId: uuid(), at: today(), amountCents: 100, categoryId, ...over })
  const rd = (over: object) => ({ clientId: uuid(), bikeId: bike.id, hoursTenths: 1430, km: 3820, ...over })
  const confirm = (over: object) => ({ bikeId: bike.id, at: today(), lines: [{ description: 'Oil', amountCents: 100, categoryId }], forceTotals: true, ...over })
  const withLast = (at: unknown) => bikeBody('X', [{ name: 'Oil', everyHoursTenths: 150, lastDone: { at, hoursTenths: 100 } }])

  for (const d of BAD_DAYS) {
    cases.push(
      ['get', `/api/costs?date=${d}`, null, 400],
      ['get', `/api/costs/export.csv?date=${d}`, null, 400],
      ['get', `/api/expenses?from=${d}`, null, 400],
      ['get', `/api/expenses?to=${d}`, null, 400],
      ['post', '/api/bikes', withLast(d), 400],
      ['post', '/api/items', { clientId: uuid(), bikeId: bike.id, name: 'Chain', everyKm: 1500, lastDone: { at: d } }, 400],
      ['post', '/api/services', svc({ at: d }), 400],
      ['post', '/api/expenses', exp({ at: d }), 400],
      ['patch', `/api/expenses/${expense.id}`, { at: d }, 400],
      ['post', '/api/reminders', { clientId: uuid(), title: 'IUC', dueOn: d }, 400],
      ['patch', `/api/reminders/${reminder.id}`, { dueOn: d }, 400],
      ['post', `/api/reminders/${reminder.id}/done`, { dueOn: d }, 400],
      ['post', `/api/documents/${docId}/confirm`, confirm({ at: d }), 400],
    )
  }
  for (const t of BAD_TIMES) cases.push(['post', '/api/readings', rd({ at: t }), 400])

  // Bad ids: in the path → 404; in the body → 400.
  for (const id of ['nope', '123', `${uuid()}x`]) {
    cases.push(
      ['get', `/api/bikes/${id}`, null, 404],
      ['get', `/api/bikes/${id}/dossier`, null, 404],
      ['patch', `/api/bikes/${id}`, { name: 'x' }, 404],
      ['get', `/api/bikes/${id}/manuals`, null, 404],
      ['get', `/api/bikes/${bike.id}/manuals/${id}/file`, null, 404],
      ['patch', `/api/bikes/${bike.id}/manuals/${id}`, { title: 'x' }, 404],
      ['delete', `/api/bikes/${bike.id}/manuals/${id}`, null, 404],
      ['get', `/api/readings/${id}`, null, 404],
      ['delete', `/api/bikes/${id}/latest-reading`, { readingId: uuid() }, 404],
      ['patch', `/api/bikes/${id}/latest-reading`, { hoursTenths: 10, km: 10 }, 404],
      ['get', `/api/items/${id}/notes`, null, 404],
      ['post', `/api/items/${id}/notes`, { clientId: uuid(), title: 'x' }, 404],
      ['patch', `/api/notes/${id}`, { title: 'x' }, 404],
      ['delete', `/api/notes/${id}`, null, 404],
      ['get', `/api/notes/${id}/photos/${uuid()}`, null, 404],
      ['get', `/api/notes/${note.id}/photos/${id}`, null, 404],
      ['delete', `/api/notes/${note.id}/photos/${id}`, null, 404],
      ['post', `/api/items/${itemId}/notes`, { clientId: id, title: 'x' }, 400],
      ['patch', `/api/items/${id}`, { name: 'x' }, 404],
      ['get', `/api/items/${id}/history`, null, 404],
      ['delete', `/api/services/${id}`, null, 404],
      ['patch', `/api/expenses/${id}`, { amountCents: 1 }, 404],
      ['delete', `/api/expenses/${id}`, null, 404],
      ['patch', `/api/categories/${id}`, { name: 'x' }, 404],
      ['patch', `/api/reminders/${id}`, { title: 'x' }, 404],
      ['get', `/api/documents/${id}`, null, 404],
      ['get', `/api/documents/${id}/files/1`, null, 404],
      ['delete', `/api/documents/${id}`, null, 404],
      ['post', `/api/documents/${id}/confirm`, confirm({ replace: true }), 404],
      ['get', `/api/costs?bikeId=${id}`, null, 404],
      ['get', `/api/expenses?bikeId=${id}`, null, 404],
      ['post', '/api/readings', rd({ bikeId: id }), 404],
      ['post', '/api/readings/scan', { bikeId: id }, 400],
      ['post', '/api/bikes', { ...bikeBody('X', []), clientId: id }, 400],
      ['post', '/api/readings', rd({ clientId: id }), 400],
      ['delete', `/api/bikes/${bike.id}/latest-reading`, { readingId: id }, 400],
      ['patch', `/api/bikes/${bike.id}/latest-reading`, { hoursTenths: id, km: id }, 400],
      ['post', '/api/services', svc({ itemIds: [id] }), 400],
      ['post', '/api/expenses', exp({ categoryId: id }), 400],
      ['post', '/api/reminders', { clientId: id, title: 'IUC', dueOn: '2027-03-15' }, 400],
    )
  }
  // A replace with bad lines is a 400 like any confirm.
  for (const replace of [true, 'yes', 1]) cases.push(['post', `/api/documents/${docId}/confirm`, confirm({ replace, lines: [] }), 400])
  for (const page of ['99999999999', '0', '6', '-1', '1.5', 'abc']) cases.push(['get', `/api/documents/${docId}/files/${page}`, null, 404])
  for (const bikeId of [123, true, {}, []]) {
    cases.push(['patch', `/api/reminders/${reminder.id}`, { bikeId }, 400], ['post', '/api/reminders', { clientId: uuid(), title: 'IUC', dueOn: '2027-03-15', bikeId }, 400])
  }
  cases.push(['post', '/api/expenses', exp({ bikeId: 123 }), 400])
  cases.push(['post', `/api/reminders/${reminder.id}/done`, {}, 400]) // no dueOn: a blind replay could roll it twice

  // Bad notes.
  for (const body of [{ title: '' }, { title: 123 }, { title: 'x'.repeat(121) }, { title: 'x', body: 5 }, { title: 'x', specs: 'a' }, { title: 'x', specs: [{ label: '', value: '1' }] }, { title: 'x', specs: [{ label: 'a', value: 1 }] }]) {
    cases.push(['post', `/api/items/${itemId}/notes`, { clientId: uuid(), ...body }, 400], ['patch', `/api/notes/${note.id}`, body, 400])
  }
  cases.push(['post', `/api/notes/${note.id}/photos`, { clientId: uuid() }, 400]) // not multipart, no file

  // Bad push subscriptions (e2e build has VAPID keys, so push is configured).
  const pushKeys = { p256dh: 'x', auth: 'y' }
  for (const body of [
    {},
    { endpoint: 123, keys: pushKeys },
    { endpoint: 'http://10.0.0.1/push', keys: pushKeys },
    { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: 'nope' },
  ]) cases.push(['post', '/api/push/subscribe', body, 400])
  for (const body of [{}, { endpoint: 123 }]) cases.push(['post', '/api/push/unsubscribe', body, 400])
  // Account delete without the exact confirmation (never send the valid one here).
  for (const body of [{}, { confirm: 'delete' }, { confirm: true }]) cases.push(['delete', '/api/account', body, 400])

  // Bad meters: unknown value on create/patch, and a missing counted meter on a reading.
  cases.push(
    ['post', '/api/bikes', { ...bikeBody('X', []), meters: 'x' }, 400],
    ['patch', `/api/bikes/${bike.id}`, { meters: 7 }, 400],
    ['patch', `/api/bikes/${bike.id}`, { meters: 'x' }, 400],
    ['post', '/api/readings', rd({ hoursTenths: undefined }), 400],
    ['get', '/api/templates/4T?meters=x', null, 400],
  )

  // Bad numbers.
  for (const n of [HUGE, -1, 1.5, '12', null]) {
    cases.push(
      ['post', '/api/readings', rd({ hoursTenths: n }), 400],
      ['post', '/api/readings', rd({ km: n }), 400],
      ['post', '/api/bikes', { ...bikeBody('X', []), hoursTenths: n }, 400],
      ['post', '/api/expenses', exp({ amountCents: n }), 400],
      ['patch', `/api/expenses/${expense.id}`, { amountCents: n }, 400],
      ['post', `/api/documents/${docId}/confirm`, confirm({ lines: [{ description: 'Oil', amountCents: n, categoryId }] }), 400],
    )
  }
  for (const n of [HUGE, -1, 1.5]) {
    cases.push(
      ['post', '/api/services', svc({ hoursTenths: n }), 400],
      ['patch', `/api/bikes/${bike.id}`, { year: n }, 400],
      ['patch', `/api/items/${itemId}`, { everyKm: n }, 400],
      ['post', `/api/documents/${docId}/confirm`, confirm({ km: n }), 400],
    )
  }

  const pu = { clientId: uuid(), partId: uuid(), qtyHundredths: 100 }
  for (const partsUsed of [[{ ...pu, qtyHundredths: 0 }], [{ ...pu, qtyHundredths: -1 }], [{ ...pu, partId: 'nope' }], [{ ...pu, clientId: 'nope' }], 'x', {}, Array.from({ length: 21 }, () => ({ ...pu, clientId: uuid(), partId: uuid() }))]) {
    cases.push(['post', '/api/services', svc({ partsUsed }), 400])
  }
  cases.push(
    ['post', '/api/services', svc({ topUp: 'yes' }), 400],
    ['post', '/api/services', svc({ topUp: true, topUpMl: 0 }), 400],
    ['post', '/api/services', svc({ topUp: true, topUpMl: -50 }), 400],
    ['post', '/api/services', svc({ topUp: true, topUpMl: 999_999 }), 400],
    ['post', '/api/services', svc({ topUp: true, topUpMl: 'nope' }), 400],
    ['post', '/api/services', svc({ updateReading: 'yes' }), 400],
    ['post', '/api/services', svc({ updateReading: 1 }), 400],
    ['post', '/api/services', svc({ updateReading: {} }), 400],
    ['post', '/api/services', svc({ updateReading: true, readingClientId: 'nope' }), 400],
    ['post', '/api/services', svc({ updateReading: true, readingClientId: 123 }), 400],
    ['post', `/api/documents/${docId}/confirm`, confirm({ updateReading: 'yes' }), 400],
    ['post', `/api/documents/${docId}/confirm`, confirm({ updateReading: 1 }), 400],
    ['post', `/api/documents/${docId}/confirm`, confirm({ updateReading: {} }), 400],
    ['post', `/api/documents/${docId}/confirm`, confirm({ updateReading: true, readingClientId: 'nope' }), 400],
    ['post', `/api/documents/${docId}/confirm`, confirm({ updateReading: true, readingClientId: 123 }), 400],
  )

  // Shelf: bad ids in the path -> 404, bad name/unit/qty/min/notes/itemIds -> 400.
  const part = (await (await request.post('/api/parts', { data: { clientId: uuid(), name: 'Plug' } })).json()) as { id: string }
  for (const id of ['nope', '123', `${uuid()}x`, uuid()]) {
    cases.push(
      ['get', `/api/parts/${id}`, null, 404],
      ['patch', `/api/parts/${id}`, { name: 'x' }, 404],
      ['delete', `/api/parts/${id}`, null, 404],
      ['post', `/api/parts/${id}/movements`, { clientId: uuid(), qtyHundredths: 100 }, 404],
    )
  }
  const newPart = (over: object) => ({ clientId: uuid(), name: 'Plug', ...over })
  const BAD_TEXT = ['', '   ', 5, null, {}]
  const BAD_QTY = [HUGE, 1_000_001, -1, 1.5, '12', null]
  for (const v of BAD_TEXT) cases.push(['post', '/api/parts', newPart({ name: v }), 400], ['patch', `/api/parts/${part.id}`, { name: v }, 400])
  for (const v of [...BAD_TEXT.filter((x) => x !== null), 'x'.repeat(13)]) cases.push(['post', '/api/parts', newPart({ unit: v }), 400], ['patch', `/api/parts/${part.id}`, { unit: v }, 400])
  cases.push(['post', '/api/parts', newPart({ name: 'x'.repeat(81) }), 400], ['patch', `/api/parts/${part.id}`, { name: 'x'.repeat(81) }, 400])
  for (const v of ['x'.repeat(501), 5, {}]) cases.push(['post', '/api/parts', newPart({ notes: v }), 400], ['patch', `/api/parts/${part.id}`, { notes: v }, 400])
  for (const v of BAD_QTY) {
    cases.push(
      ['post', '/api/parts', newPart({ qtyHundredths: v, startClientId: uuid() }), v === null ? 200 : 400],
      ['post', '/api/parts', newPart({ minHundredths: v }), v === null ? 200 : 400],
      ['patch', `/api/parts/${part.id}`, { minHundredths: v }, v === null ? 200 : 400],
    )
  }
  for (const v of [HUGE, 1_000_001, -1_000_001, 0, 1.5, '12', null, undefined]) cases.push(['post', `/api/parts/${part.id}/movements`, { clientId: uuid(), qtyHundredths: v }, 400])
  for (const id of ['nope', 123, null, undefined]) cases.push(['post', `/api/parts/${part.id}/movements`, { clientId: id, qtyHundredths: 100 }, 400])
  cases.push(['post', '/api/parts', newPart({ qtyHundredths: 100 }), 400], ['post', '/api/parts', newPart({ qtyHundredths: 100, startClientId: 'nope' }), 400])
  cases.push(['post', '/api/parts', { name: 'Plug' }, 400], ['post', '/api/parts', { clientId: 'nope', name: 'Plug' }, 400])
  cases.push(['post', `/api/parts/${part.id}/movements`, { clientId: uuid(), qtyHundredths: 100, note: 'x'.repeat(501) }, 400])
  for (const v of ['nope', 5, {}, [123], ['nope'], [uuid()], [itemId, itemId, 'x'], Array.from({ length: 201 }, uuid)]) {
    cases.push(['post', '/api/parts', newPart({ itemIds: v }), 400], ['patch', `/api/parts/${part.id}`, { itemIds: v }, 400])
  }
  for (const v of [123, true, {}, []]) cases.push(['post', '/api/parts', newPart({ bikeId: v }), 400], ['patch', `/api/parts/${part.id}`, { bikeId: v }, 400])
  cases.push(['post', '/api/parts', newPart({ bikeId: '' }), 400], ['patch', `/api/parts/${part.id}`, { bikeId: '' }, 400])
  for (const v of ['nope', uuid()]) cases.push(['post', '/api/parts', newPart({ bikeId: v }), 404], ['patch', `/api/parts/${part.id}`, { bikeId: v }, 404])

  // Shopping: bad ids in the path -> 404; bad text/done -> 400; bikeId (like readings) -> 404; partId (body reference) -> 400.
  const entry = (await (await request.post('/api/shopping', { data: { clientId: uuid(), text: 'Chain lube' } })).json()) as { id: string }
  for (const id of ['nope', '123', `${uuid()}x`, uuid()]) cases.push(['patch', `/api/shopping/${id}`, { done: true }, 404], ['delete', `/api/shopping/${id}`, null, 404])
  const newEntry = (over: object) => ({ clientId: uuid(), text: 'Chain lube', ...over })
  for (const v of [...BAD_TEXT, 'x'.repeat(121)]) cases.push(['post', '/api/shopping', newEntry({ text: v }), 400], ['patch', `/api/shopping/${entry.id}`, { text: v }, 400])
  for (const v of ['yes', 1, null, {}]) cases.push(['patch', `/api/shopping/${entry.id}`, { done: v }, 400])
  cases.push(['post', '/api/shopping', { text: 'x' }, 400], ['post', '/api/shopping', { clientId: 'nope', text: 'x' }, 400])
  for (const v of [123, true, {}, []]) cases.push(['post', '/api/shopping', newEntry({ bikeId: v }), 400], ['post', '/api/shopping', newEntry({ partId: v }), 400])
  cases.push(['post', '/api/shopping', newEntry({ bikeId: '' }), 400], ['post', '/api/shopping', newEntry({ partId: '' }), 400])
  for (const v of ['nope', uuid()]) cases.push(['post', '/api/shopping', newEntry({ bikeId: v }), 404], ['post', '/api/shopping', newEntry({ partId: v }), 400])

  // Invoice shelf lines: bad qty, a part that is not the rider's, no name and no part, bad ids -> 400.
  const shelfConfirm = (shelf: object) => confirm({ lines: [{ description: 'Plug', amountCents: 100, categoryId, shelf: { clientId: uuid(), partClientId: uuid(), name: 'Plug', qtyHundredths: 100, ...shelf } }] })
  for (const v of [0, -1, 1.5, '1', null, undefined, HUGE, 1_000_001]) cases.push(['post', `/api/documents/${docId}/confirm`, shelfConfirm({ qtyHundredths: v }), 400])
  for (const v of [uuid(), 'nope', 5]) cases.push(['post', `/api/documents/${docId}/confirm`, shelfConfirm({ partId: v }), 400])
  for (const v of [undefined, '', '  ', 5]) cases.push(['post', `/api/documents/${docId}/confirm`, shelfConfirm({ name: v }), 400])
  for (const v of [undefined, 'nope', 5]) cases.push(['post', `/api/documents/${docId}/confirm`, shelfConfirm({ partClientId: v }), 400])
  for (const v of [undefined, 'nope', 5]) cases.push(['post', `/api/documents/${docId}/confirm`, shelfConfirm({ clientId: v }), 400])
  for (const v of [123, 'nope']) cases.push(['post', `/api/documents/${docId}/confirm`, shelfConfirm({ bikeId: v }), 400])
  cases.push(['post', `/api/documents/${docId}/confirm`, confirm({ lines: [{ description: 'Plug', amountCents: 100, categoryId, shelf: 'x' }] }), 400])

  // Admin routes do not exist for a rider.
  cases.push(['get', '/api/admin/users', null, 404], ['patch', `/api/admin/users/${uuid()}`, { aiEnabled: false }, 404], ['patch', '/api/admin/users/nope', { aiEnabled: false }, 404])

  const failures: string[] = []
  // The cases don't depend on each other: a few at a time, or hundreds of round trips in a row outlast the test on a busy machine.
  const queue = cases.values()
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (const [method, url, data, expected] of queue) {
      const res = await request.fetch(url, { method, ...(data === null ? {} : { data }) })
      if (res.status() !== expected) failures.push(`${method.toUpperCase()} ${url} ${JSON.stringify(data)} → ${res.status()} (want ${expected})`)
    }
  }))
  // Voice (multipart): nothing to hear, too long, broken history or zone, not a WAV.
  const voiceBad: Array<Record<string, string | { name: string; mimeType: string; buffer: Buffer }>> = [
    {}, { transcript: 'x'.repeat(3000) }, { transcript: 'ok', history: '{nope' }, { transcript: 'ok', history: '[1,2,3,4]' },
    { transcript: 'ok', tz: 'Mars/Base' }, { audio: { name: 'a.wav', mimeType: 'audio/wav', buffer: Buffer.from('ID3 definitely not a wave file, just bytes') } },
  ]
  // A 'fmt ' chunk cut short by the end of the file (used to be a RangeError → 500).
  const cut = Buffer.alloc(44)
  cut.write('RIFF', 0, 'ascii'); cut.write('WAVE', 8, 'ascii'); cut.write('JUNK', 12, 'ascii'); cut.writeUInt32LE(8, 16); cut.write('fmt ', 28, 'ascii'); cut.writeUInt32LE(16, 32)
  voiceBad.push({ audio: { name: 'cut.wav', mimeType: 'audio/wav', buffer: cut } })
  for (const multipart of voiceBad) {
    const res = await request.post('/api/voice', { multipart: { pad: '-', ...multipart } })
    if (res.status() !== 400) failures.push(`POST /api/voice ${Object.keys(multipart).join(',') || '(empty)'} → ${res.status()} (want 400)`)
  }
  const json = await request.post('/api/voice', { data: {} })
  if (json.status() !== 400) failures.push(`POST /api/voice json → ${json.status()}`)

  // Scan readings & parts: missing file (400), unowned bike (404), invalid file/mode (400)
  const fakeJpg = { name: 'f.jpg', mimeType: 'image/jpeg', buffer: Buffer.from([0xff, 0xd8, 0xff]) }
  const scanNoFile = await request.post('/api/readings/scan', { multipart: { bikeId: bike.id } })
  if (scanNoFile.status() !== 400) failures.push(`POST /api/readings/scan no file → ${scanNoFile.status()} (want 400)`)
  const scan404 = await request.post('/api/readings/scan', { multipart: { bikeId: uuid(), file: fakeJpg } })
  if (scan404.status() !== 404) failures.push(`POST /api/readings/scan 404 → ${scan404.status()} (want 404)`)
  const scanBadMime = await request.post('/api/readings/scan', { multipart: { bikeId: bike.id, file: { name: 'f.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') } } })
  if (scanBadMime.status() !== 400) failures.push(`POST /api/readings/scan bad mime → ${scanBadMime.status()} (want 400)`)

  // Part photos & part scan
  for (const id of ['nope', '123', `${uuid()}x`, uuid()]) {
    const g = await request.get(`/api/parts/${id}/photos/${uuid()}`)
    if (g.status() !== 404) failures.push(`GET /api/parts/${id}/photos/... → ${g.status()} (want 404)`)
    const g2 = await request.get(`/api/parts/${part.id}/photos/${id}`)
    if (g2.status() !== 404) failures.push(`GET /api/parts/${part.id}/photos/${id} → ${g2.status()} (want 404)`)
    const d = await request.delete(`/api/parts/${id}/photos/${uuid()}`)
    if (d.status() !== 404) failures.push(`DELETE /api/parts/${id}/photos/... → ${d.status()} (want 404)`)
    const p404 = await request.post(`/api/parts/${id}/photos`, { multipart: { clientId: uuid(), file: fakeJpg } })
    if (p404.status() !== 404) failures.push(`POST /api/parts/${id}/photos → ${p404.status()} (want 404)`)
  }
  for (const id of ['nope', '123', `${uuid()}x`]) {
    const d2 = await request.delete(`/api/parts/${part.id}/photos/${id}`)
    if (d2.status() !== 404) failures.push(`DELETE /api/parts/${part.id}/photos/${id} → ${d2.status()} (want 404)`)
  }
  const partPhotoJson = await request.post(`/api/parts/${part.id}/photos`, { data: { clientId: uuid() } })
  if (partPhotoJson.status() !== 400) failures.push(`POST /api/parts/${part.id}/photos json → ${partPhotoJson.status()} (want 400)`)
  const partPhotoNoFile = await request.post(`/api/parts/${part.id}/photos`, { multipart: { clientId: uuid() } })
  if (partPhotoNoFile.status() !== 400) failures.push(`POST /api/parts/${part.id}/photos no file → ${partPhotoNoFile.status()} (want 400)`)
  const partPhotoBadMime = await request.post(`/api/parts/${part.id}/photos`, { multipart: { clientId: uuid(), file: { name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') } } })
  if (partPhotoBadMime.status() !== 400) failures.push(`POST /api/parts/${part.id}/photos bad mime → ${partPhotoBadMime.status()} (want 400)`)

  const partScanJson = await request.post('/api/parts/scan', { data: {} })
  if (partScanJson.status() !== 400) failures.push(`POST /api/parts/scan json → ${partScanJson.status()} (want 400)`)
  const partScanNoFile = await request.post('/api/parts/scan', { multipart: { mode: 'multi' } })
  if (partScanNoFile.status() !== 400) failures.push(`POST /api/parts/scan no file → ${partScanNoFile.status()} (want 400)`)
  const partScanBadMode = await request.post('/api/parts/scan', { multipart: { mode: 'weird', files: fakeJpg } })
  if (partScanBadMode.status() !== 400) failures.push(`POST /api/parts/scan bad mode → ${partScanBadMode.status()} (want 400)`)
  const partScanBadBike = await request.post('/api/parts/scan', { multipart: { bikeId: 'nope', files: fakeJpg } })
  if (partScanBadBike.status() !== 400) failures.push(`POST /api/parts/scan bad bikeId → ${partScanBadBike.status()} (want 400)`)
  const partScan404Bike = await request.post('/api/parts/scan', { multipart: { bikeId: uuid(), files: fakeJpg } })
  if (partScan404Bike.status() !== 404) failures.push(`POST /api/parts/scan unowned bikeId → ${partScan404Bike.status()} (want 404)`)
  const partScanBadMime = await request.post('/api/parts/scan', { multipart: { files: { name: 'f.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') } } })
  if (partScanBadMime.status() !== 400) failures.push(`POST /api/parts/scan bad mime → ${partScanBadMime.status()} (want 400)`)

  // Password reset endpoints: pass Origin header so better-auth's CSRF check lets validation run -> 400.
  const authBad: Array<[string, object]> = [
    ['/api/auth/request-password-reset', { email: 'not-an-email' }],
    ['/api/auth/request-password-reset', {}],
    ['/api/auth/reset-password', { newPassword: 'short', token: 'fake' }],
    ['/api/auth/reset-password', { newPassword: 'longenough1' }],
    ['/api/auth/reset-password', { newPassword: 'longenough1', token: 'invalid-token' }],
  ]
  for (const [url, data] of authBad) {
    const res = await request.post(url, { headers: { origin: 'http://localhost:3210' }, data })
    if (res.status() !== 400) failures.push(`POST ${url} ${JSON.stringify(data)} → ${res.status()} (want 400)`)
  }

  expect(failures).toEqual([])
})
