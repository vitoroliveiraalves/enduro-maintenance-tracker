import { beforeEach, describe, expect, it } from 'vitest'
import { asc, eq } from 'drizzle-orm'
import { db } from '../../../server/db/client'
import { categories, documentFiles, documents, expenseItems, expenses, meterReadings, serviceItems, services, user } from '../../../server/db/schema'
import type { Document } from '../../../server/db/schema'
import { DEFAULT_CATEGORIES } from '../../../server/utils/categories-seed'
import { createBike, itemRows } from '../../../server/utils/bikes'
import { confirmInvoice, discardDocument } from '../../../server/utils/invoice-confirm'
import { createService } from '../../../server/utils/services'
import { truncateUsers } from '../../support/truncate'

let uid: string, other: string
let bike: Awaited<ReturnType<typeof createBike>>
let cat: Record<string, string>
let bearings: string, gearbox: string

const day = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString().slice(0, 10)

async function makeDoc(over: Partial<typeof documents.$inferInsert> = {}): Promise<Document> {
  const [doc] = await db.insert(documents).values({ userId: uid, status: 'review', ...over }).returning()
  await db.insert(documentFiles).values({ documentId: doc!.id, userId: uid, page: 1, mime: 'image/jpeg', bytes: Buffer.from([0xff, 0xd8, 0xff]), sha256: crypto.randomUUID() })
  return doc!
}
const mixedLines = () => [
  { description: 'Pneu Michelin Enduro Medium 140/80-18', amountCents: 12900, categoryId: cat.tyres, itemIds: [] },
  { description: 'Mão de obra', amountCents: 3000, categoryId: cat.labour, itemIds: [] },
  { description: 'Rolamentos roda traseira', amountCents: 5640, categoryId: cat.maintenance, itemIds: [bearings] },
]
const body = (over: Record<string, unknown> = {}) => ({
  clientId: crypto.randomUUID(), bikeId: bike.id, at: day(3), hoursTenths: 1400, km: 3790, garageName: 'Moto Garage Braga', lines: mixedLines(), ...over,
})
const reload = async (id: string) => (await db.select().from(documents).where(eq(documents.id, id)))[0]

beforeEach(async () => {
  await truncateUsers()
  const [u, o] = await db.insert(user).values([{ name: 'A', email: 'a@example.com' }, { name: 'B', email: 'b@example.com' }]).returning()
  uid = u!.id
  other = o!.id
  await db.insert(categories).values(DEFAULT_CATEGORIES.map((c) => ({ ...c, userId: uid })))
  const cats = await db.select().from(categories).where(eq(categories.userId, uid))
  cat = Object.fromEntries(cats.map((c) => [c.kind, c.id]))
  bike = await createBike(uid, {
    clientId: crypto.randomUUID(), name: 'KTM', make: 'KTM', model: '300', year: 2022, stroke: '2T', hoursTenths: 1420, km: 3800,
    items: [
      { name: 'Gearbox oil', everyHoursTenths: 150, lastDone: { at: day(100), hoursTenths: 1000, km: 3000 } },
      { name: 'Wheel bearings', everyHoursTenths: 500 },
    ],
  })
  const rows = await itemRows(bike.id, uid)
  bearings = rows.find((r) => r.name === 'Wheel bearings')!.id
  gearbox = rows.find((r) => r.name === 'Gearbox oil')!.id
})

describe('confirmInvoice', () => {
  it('mixed invoice → 3 expenses (tyres/labour/maintenance) and one garage service resetting Wheel bearings', async () => {
    const doc = await makeDoc({ totalCents: 21540 })
    const res = await confirmInvoice(doc, bike, body())
    expect(res.status).toBe(200)

    const exps = await db
      .select({ e: expenses, kind: categories.kind })
      .from(expenses)
      .innerJoin(categories, eq(expenses.categoryId, categories.id))
      .orderBy(asc(expenses.documentLine))
    expect(exps.map((x) => [x.e.documentLine, x.e.amountCents, x.kind, x.e.description])).toEqual([
      [1, 12900, 'tyres', 'Pneu Michelin Enduro Medium 140/80-18'],
      [2, 3000, 'labour', 'Mão de obra'],
      [3, 5640, 'maintenance', 'Rolamentos roda traseira'],
    ])
    expect(exps.every((x) => x.e.documentId === doc.id && x.e.bikeId === bike.id && x.e.at === day(3))).toBe(true)

    const svcs = await db.select().from(services).where(eq(services.documentId, doc.id))
    expect(svcs).toHaveLength(1)
    expect(svcs[0]).toMatchObject({ by: 'garage', garageName: 'Moto Garage Braga', at: day(3), hoursTenths: 1400, km: 3790 })
    expect(exps.every((x) => x.e.serviceId === svcs[0]!.id)).toBe(true)
    const links = await db.select().from(serviceItems).where(eq(serviceItems.serviceId, svcs[0]!.id))
    expect(links.map((l) => l.itemId)).toEqual([bearings])
    const exLinks = await db.select().from(expenseItems)
    expect(exLinks.map((l) => [l.expenseId, l.itemId])).toEqual([[exps[2]!.e.id, bearings]])

    const row = (await itemRows(bike.id, uid)).find((r) => r.id === bearings)!
    expect(row.status.state).toBe('ok')
    expect(row.last).toMatchObject({ by: 'garage', garageName: 'Moto Garage Braga' })
    expect(await reload(doc.id)).toMatchObject({ status: 'confirmed', supplierName: 'Moto Garage Braga', issuedAt: day(3) })
  })

  it('km bike: the invoice service stores hours null', async () => {
    const kmBike = await createBike(uid, {
      clientId: crypto.randomUUID(), name: 'Street', make: 'Honda', model: 'CB', year: 2020, stroke: '4T', meters: 'km', km: 9000,
      items: [{ name: 'Chain', everyKm: 5000 }],
    })
    const [chain] = await itemRows(kmBike.id, uid)
    const doc = await makeDoc()
    const res = await confirmInvoice(doc, kmBike, body({
      bikeId: kmBike.id, hoursTenths: 50, km: 8900,
      lines: [{ description: 'Chain', amountCents: 5000, categoryId: cat.maintenance, itemIds: [chain!.id] }],
    }))
    expect(res.status).toBe(200)
    const [svc] = await db.select().from(services).where(eq(services.documentId, doc.id))
    expect(svc).toMatchObject({ hoursTenths: null, km: 8900 })
  })

  it('the service links the union of every line’s items', async () => {
    const doc = await makeDoc()
    await confirmInvoice(doc, bike, body({
      lines: [
        { description: 'Óleo', amountCents: 1500, categoryId: cat.maintenance, itemIds: [gearbox] },
        { description: 'Rolamentos', amountCents: 5640, categoryId: cat.maintenance, itemIds: [bearings, gearbox] },
      ],
    }))
    const [svc] = await db.select().from(services).where(eq(services.documentId, doc.id))
    const links = await db.select().from(serviceItems).where(eq(serviceItems.serviceId, svc!.id))
    expect(links.map((l) => l.itemId).sort()).toEqual([bearings, gearbox].sort())
  })

  it('no line linked to an item → expenses only, no service', async () => {
    const doc = await makeDoc()
    await confirmInvoice(doc, bike, body({ lines: mixedLines().slice(0, 2) }))
    expect(await db.select().from(services).where(eq(services.documentId, doc.id))).toHaveLength(0)
    const exps = await db.select().from(expenses)
    expect(exps).toHaveLength(2)
    expect(exps.every((e) => e.serviceId === null)).toBe(true)
  })

  it('totals mismatch beyond max(50 cents, 1 %) → 409 with diffCents, nothing written; forceTotals saves', async () => {
    const doc = await makeDoc({ totalCents: 20000 })
    const res = await confirmInvoice(doc, bike, body())
    expect(res).toEqual({ status: 409, body: { error: 'totals-mismatch', diffCents: 1540 } })
    expect(await db.select().from(expenses)).toHaveLength(0)
    expect((await reload(doc.id))!.status).toBe('review')
    expect((await confirmInvoice(doc, bike, body({ forceTotals: true }))).status).toBe(200)
    expect(await db.select().from(expenses)).toHaveLength(3)
  })

  it('within tolerance passes; no total skips the check; the 1 % applies on big invoices', async () => {
    expect((await confirmInvoice(await makeDoc({ totalCents: 21500 }), bike, body())).status).toBe(200) // 40 cents off
    expect((await confirmInvoice(await makeDoc({ totalCents: null }), bike, body())).status).toBe(200)
    // 1 % of 215,40 is 2,15 -> 2,00 off passes
    expect((await confirmInvoice(await makeDoc({ totalCents: 21340 }), bike, body())).status).toBe(200)
    expect((await confirmInvoice(await makeDoc({ totalCents: 21300 }), bike, body())).status).toBe(409)
  })

  it('a confirmed document cannot be confirmed again (409)', async () => {
    const doc = await makeDoc()
    await confirmInvoice(doc, bike, body())
    await expect(confirmInvoice(doc, bike, body())).rejects.toMatchObject({ statusCode: 409 })
    expect(await db.select().from(expenses)).toHaveLength(3)
  })

  it('bad input is a 400 and writes nothing (transactional, same validation as services/expenses)', async () => {
    const [foreignCat] = await db.insert(categories).values({ userId: other, name: 'X', kind: 'other' }).returning()
    const doc = await makeDoc()
    const bads: Array<Record<string, unknown>> = [
      { lines: [] },
      { lines: [...mixedLines(), { description: 'x', amountCents: 100, categoryId: foreignCat!.id, itemIds: [] }] },
      { lines: [{ ...mixedLines()[2]!, amountCents: 0 }] },
      { lines: [{ ...mixedLines()[2]!, itemIds: ['00000000-0000-4000-8000-000000000000'] }] },
      { hoursTenths: 1500 }, // above the bike's current 142.0 h
      { at: '2026-13-45' },
      { at: day(-5) },
    ]
    for (const b of bads) await expect(confirmInvoice(doc, bike, body(b))).rejects.toMatchObject({ statusCode: 400 })
    expect(await db.select().from(expenses)).toHaveLength(0)
    expect(await db.select().from(services).where(eq(services.documentId, doc.id))).toHaveLength(0)
    expect((await reload(doc.id))!.status).toBe('review')
  })
})

describe('discardDocument', () => {
  it('deletes an unconfirmed document and its files', async () => {
    const doc = await makeDoc({ status: 'manual' })
    await discardDocument(doc)
    expect(await reload(doc.id)).toBeUndefined()
    expect(await db.select().from(documentFiles).where(eq(documentFiles.documentId, doc.id))).toHaveLength(0)
  })

  it('a confirmed document cannot be discarded (409), its expenses stay', async () => {
    const doc = await makeDoc()
    await confirmInvoice(doc, bike, body())
    await expect(discardDocument((await reload(doc.id))!)).rejects.toMatchObject({ statusCode: 409, statusMessage: "A confirmed invoice can't be discarded." })
    expect(await reload(doc.id)).toBeDefined()
    expect(await db.select().from(expenses)).toHaveLength(3)
  })
})

describe('meters on the service date (Review Focus 2)', () => {
  // readings: day(10) 130.5 h / 3600 km, day(2) 140.0 h / 3750 km, today (bike created) 142.0 h / 3800 km
  const fmt = (d: number) => {
    const x = new Date(`${day(d)}T00:00:00Z`)
    return `${x.getUTCDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][x.getUTCMonth()]}`
  }
  beforeEach(async () => {
    await db.insert(meterReadings).values([
      { bikeId: bike.id, userId: uid, at: new Date(`${day(10)}T09:00:00Z`), hoursTenths: 1305, km: 3600 },
      { bikeId: bike.id, userId: uid, at: new Date(`${day(2)}T09:00:00Z`), hoursTenths: 1400, km: 3750 },
    ])
  })

  it('a later reading does not allow more hours than the bike had on the day: 400 with the reading', async () => {
    const doc = await makeDoc()
    await expect(confirmInvoice(doc, bike, body({ at: day(5), hoursTenths: 1350, km: 3600 }))).rejects.toMatchObject({
      statusCode: 400,
      statusMessage: `On ${fmt(10)} the bike had 130.5 h — the service can't be at 135.0 h`,
    })
    await expect(confirmInvoice(doc, bike, body({ at: day(5), hoursTenths: 1300, km: 3700 }))).rejects.toMatchObject({
      statusMessage: `On ${fmt(10)} the bike had 3600 km — the service can't be at 3700 km`,
    })
    expect(await db.select().from(expenses)).toHaveLength(0)
  })

  it('the 400 is a warning the rider can accept: data.warn, then confirmAboveReading saves', async () => {
    const doc = await makeDoc()
    await expect(confirmInvoice(doc, bike, body({ at: day(5), hoursTenths: 1300, km: 3700 }))).rejects.toMatchObject({
      statusCode: 400,
      data: { warn: 'above-reading' },
    })
    const ok = await confirmInvoice(doc, bike, body({ at: day(5), hoursTenths: 1350, km: 3700, confirmAboveReading: true }))
    expect(ok.status).toBe(200)
    const [svc] = await db.select().from(services).where(eq(services.documentId, doc.id))
    expect(svc).toMatchObject({ hoursTenths: 1350, km: 3700 })
  })

  it('confirmAboveReading does not lift the cap of the latest reading', async () => {
    await expect(confirmInvoice(await makeDoc(), bike, body({ at: day(5), hoursTenths: 1300, km: 3900, confirmAboveReading: true }))).rejects.toMatchObject({ statusCode: 400 })
  })

  it('equal to, or below, the reading before the date is fine', async () => {
    expect((await confirmInvoice(await makeDoc(), bike, body({ at: day(5), hoursTenths: 1305, km: 3600 }))).status).toBe(200)
    expect((await confirmInvoice(await makeDoc(), bike, body({ at: day(5), hoursTenths: 1250, km: 3500 }))).status).toBe(200)
    // on the day of a reading, that reading counts
    expect((await confirmInvoice(await makeDoc(), bike, body({ at: day(2), hoursTenths: 1400, km: 3750 }))).status).toBe(200)
  })

  it('no reading by that date → nothing to check against; the Task 7 service path checks too', async () => {
    expect((await confirmInvoice(await makeDoc(), bike, body({ at: day(30), hoursTenths: 1410, km: 3790 }))).status).toBe(200)
    await expect(
      createService(bike, { clientId: crypto.randomUUID(), at: day(5), hoursTenths: 1350, by: 'diy', itemIds: [gearbox] }),
    ).rejects.toMatchObject({ statusCode: 400 })
  })
})

describe('invoice above latest reading', () => {
  it('returns 400 above-latest-reading when linked to items, then updateReading: true saves invoice and updates latest reading atomically', async () => {
    const doc = await makeDoc({ totalCents: 21540 })
    await expect(confirmInvoice(doc, bike, body({ at: day(0), hoursTenths: 1480, km: 3920 }))).rejects.toMatchObject({
      statusCode: 400,
      data: {
        warn: 'above-latest-reading',
        current: { hoursTenths: 1420, km: 3800 },
        next: { hoursTenths: 1480, km: 3920 },
      },
    })
    expect(await db.select().from(meterReadings).where(eq(meterReadings.bikeId, bike.id))).toHaveLength(1)

    const readingClientId = crypto.randomUUID()
    const ok = await confirmInvoice(doc, bike, body({ at: day(0), hoursTenths: 1480, km: 3920, updateReading: true, readingClientId }))
    expect(ok.status).toBe(200)
    const rds = await db.select().from(meterReadings).where(eq(meterReadings.bikeId, bike.id))
    expect(rds).toHaveLength(2)
    expect(rds.find((r) => r.clientId === readingClientId)).toMatchObject({ hoursTenths: 1480, km: 3920 })
  })

  it('composes totals-mismatch and replace: true cleanly, and skips reading update when invoice has no item links', async () => {
    const docMismatch = await makeDoc({ totalCents: 10000 })
    const m = await confirmInvoice(docMismatch, bike, body({ at: day(0), hoursTenths: 1500, km: 3950, updateReading: true }))
    expect(m.status).toBe(409)
    expect(await db.select().from(meterReadings).where(eq(meterReadings.bikeId, bike.id))).toHaveLength(1)
    expect((await confirmInvoice(docMismatch, bike, body({ at: day(0), hoursTenths: 1500, km: 3950, updateReading: true, forceTotals: true }))).status).toBe(200)
    expect(await db.select().from(meterReadings).where(eq(meterReadings.bikeId, bike.id))).toHaveLength(2)

    // No item links -> no service -> never errors or inserts reading even if meters look high
    const noSvcDoc = await makeDoc()
    expect((await confirmInvoice(noSvcDoc, bike, body({ at: day(0), hoursTenths: 9999, lines: mixedLines().slice(0, 2) }))).status).toBe(200)
    expect(await db.select().from(meterReadings).where(eq(meterReadings.bikeId, bike.id))).toHaveLength(2)
  })
})
