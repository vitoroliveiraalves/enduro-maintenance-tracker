import { describe, expect, it, vi } from 'vitest'
import { MAX_SCANNED_ITEMS, parsePartScan, scanPartsFromPhotos, type ScanContext } from '../../../server/utils/part-scan'
import type { ScanCfg } from '../../../server/utils/reading-scan'

const mockCfg: ScanCfg = {
  apiKey: '',
  model: 'google/gemini-3.1-flash-lite',
  reader: 'mock',
  dailyCap: 60,
  globalDailyCap: 600,
}

const jpeg = (extra = '') => ({
  mime: 'image/jpeg',
  data: Buffer.from(`\xFF\xD8\xFF${extra}`),
})

const baseCtx = (over: Partial<ScanContext> = {}): ScanContext => ({
  mode: 'multi',
  requestedBikeId: null,
  bikes: [{ id: 'bike-1', name: 'KTM 300', make: 'KTM', model: '300 EXC', year: 2023, stroke: '2T', vehicleType: 'motorcycle' }],
  existingParts: [{ id: 'part-1', name: 'Twin Air Filter', unit: 'pcs', qtyHundredths: 100, bikeId: 'bike-1' }],
  ...over,
})

describe('scanPartsFromPhotos', () => {
  it('mock single mode returns a single spark plug item', async () => {
    const res = await scanPartsFromPhotos([jpeg()], baseCtx({ mode: 'single' }), mockCfg)
    expect(res.readable).toBe(true)
    expect(res.items).toHaveLength(1)
    expect(res.items[0]).toMatchObject({
      name: 'NGK BR8ES Spark Plug',
      qtyHundredths: 200,
      unit: 'pcs',
      matchedPartId: null,
      bikeId: 'bike-1',
      photoIndex: 0,
    })
  })

  it('mock multi mode matches existing part when relevant and creates new ones otherwise', async () => {
    const withMatch = await scanPartsFromPhotos([jpeg(), jpeg()], baseCtx(), mockCfg)
    expect(withMatch.readable).toBe(true)
    expect(withMatch.items).toHaveLength(2)
    expect(withMatch.items[0]).toMatchObject({ matchedPartId: 'part-1', name: 'Twin Air Filter', photoIndex: 0 })
    expect(withMatch.items[1]).toMatchObject({ matchedPartId: null, name: 'Motorex Cross Power 2T', photoIndex: 1 })

    const noParts = await scanPartsFromPhotos([jpeg()], baseCtx({ existingParts: [] }), mockCfg)
    expect(noParts.readable).toBe(true)
    expect(noParts.items.every((i) => i.matchedPartId === null)).toBe(true)
  })

  it('mock mode returns unreadable for MOCK-FAIL', async () => {
    const res = await scanPartsFromPhotos([jpeg('MOCK-FAIL')], baseCtx(), mockCfg)
    expect(res).toEqual({ readable: false, items: [] })
  })

  it('parses OpenRouter response, strips unowned ids, normalizes units, and clamps photoIndex', async () => {
    const apiCfg: ScanCfg = { ...mockCfg, apiKey: 'sk-test', reader: '' }
    const modelOutput = {
      readable: true,
      items: [
        {
          name: '  Motul 710 2T  ',
          qty: 2,
          unit: 'L',
          notes: '1L bottles',
          matchedPartId: 'foreign-part-id',
          bikeId: 'foreign-bike-id',
          photoIndex: 99,
          confidence: 'high',
        },
        {
          name: 'Brake pads',
          qty: 1,
          unit: 'pieces',
          notes: null,
          matchedPartId: 'part-1',
          bikeId: 'bike-1',
          photoIndex: -2,
          confidence: 'medium',
        },
      ],
    }
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(modelOutput) } }] }), { status: 200 }),
    )

    const res = await scanPartsFromPhotos([jpeg(), jpeg()], baseCtx({ requestedBikeId: 'bike-1' }), apiCfg, fetchImpl as unknown as typeof fetch)
    expect(res.readable).toBe(true)
    expect(res.items).toEqual([
      {
        name: 'Motul 710 2T',
        qtyHundredths: 200,
        unit: 'L',
        notes: '1L bottles',
        matchedPartId: null,
        bikeId: 'bike-1',
        photoIndex: 1,
        confidence: 'high',
      },
      {
        name: 'Brake pads',
        qtyHundredths: 100,
        unit: 'pcs',
        notes: null,
        matchedPartId: 'part-1',
        bikeId: 'bike-1',
        photoIndex: 0,
        confidence: 'medium',
      },
    ])
  })

  it('throws 502 when OpenRouter returns an HTTP error or invalid JSON', async () => {
    const apiCfg: ScanCfg = { ...mockCfg, apiKey: 'sk-test', reader: '' }
    const failFetch = vi.fn(async () => new Response('Server error', { status: 500 }))
    await expect(scanPartsFromPhotos([jpeg()], baseCtx(), apiCfg, failFetch as unknown as typeof fetch)).rejects.toMatchObject({ statusCode: 502 })

    const badJsonFetch = vi.fn(async () => new Response('not-json', { status: 200 }))
    await expect(scanPartsFromPhotos([jpeg()], baseCtx(), apiCfg, badJsonFetch as unknown as typeof fetch)).rejects.toMatchObject({ statusCode: 502 })
  })
})

describe('parsePartScan', () => {
  it('drops empty names and caps at MAX_SCANNED_ITEMS', () => {
    const items = [
      { name: '   ', qty: 1, unit: 'pcs', notes: null, matchedPartId: null, bikeId: null, photoIndex: 0, confidence: 'low' },
      ...Array.from({ length: MAX_SCANNED_ITEMS + 5 }, (_, i) => ({
        name: `Part ${i}`,
        qty: 1,
        unit: 'pcs',
        notes: null,
        matchedPartId: null,
        bikeId: null,
        photoIndex: 0,
        confidence: 'high',
      })),
    ]
    const parsed = parsePartScan({ readable: true, items }, baseCtx(), 1)
    expect(parsed.readable).toBe(true)
    expect(parsed.items).toHaveLength(MAX_SCANNED_ITEMS)
    expect(parsed.items[0]!.name).toBe('Part 0')
  })
})
