import { describe, expect, it } from 'vitest'
import { overlay } from '../../../app/offline/overlay'
import type { OutboxRow } from '../../../app/offline/db'

const row = (over: Partial<OutboxRow>): OutboxRow => ({
  clientId: 'c',
  userId: 'u',
  url: '',
  method: 'POST',
  body: {},
  createdAt: Date.parse('2026-11-23T15:00:00Z'),
  label: '',
  attempts: 0,
  ...over,
})

const cachedDetail = {
  bike: { id: 'b1', meters: 'hours_km' },
  latestReading: { at: '2026-11-20T10:00:00.000Z', hoursTenths: 1425, km: 3812 },
  items: [{ id: 'i1', name: 'Gearbox oil' }],
}

const cachedList = [
  { id: 'b1', meters: 'hours_km', latestReading: { at: '2026-11-20T10:00:00.000Z', hoursTenths: 1425, km: 3812 } },
]

describe('overlay: service reading updates', () => {
  it('updates latestReading for a queued service with updateReading: true using Math.max and full ISO timestamp', () => {
    const svc = row({
      url: '/api/services',
      body: { bikeId: 'b1', at: '2026-11-23', hoursTenths: 1450, updateReading: true },
    })
    const detail = overlay('/api/bikes/b1', cachedDetail, [svc]) as typeof cachedDetail & { latestReading: { pending?: boolean } }
    expect(detail.latestReading).toMatchObject({
      at: '2026-11-23T15:00:00.000Z',
      hoursTenths: 1450,
      km: 3812,
      pending: true,
    })

    const list = overlay('/api/bikes', cachedList, [svc]) as typeof cachedList
    expect(list[0]!.latestReading).toMatchObject({ hoursTenths: 1450, km: 3812, pending: true })
  })

  it('ignores services without updateReading: true and stacks with subsequent queued rides', () => {
    const ignored = row({ url: '/api/services', body: { bikeId: 'b1', at: '2026-11-23', hoursTenths: 1450 } })
    expect((overlay('/api/bikes/b1', cachedDetail, [ignored]) as typeof cachedDetail).latestReading.hoursTenths).toBe(1425)

    const svc = row({
      url: '/api/services',
      createdAt: Date.parse('2026-11-23T14:00:00Z'),
      body: { bikeId: 'b1', at: '2026-11-21', hoursTenths: 1450, km: 3700, updateReading: true },
    })
    const ride = row({
      url: '/api/readings',
      body: { bikeId: 'b1', at: '2026-11-23T16:00:00.000Z', hoursTenths: 1465, km: 3850 },
    })
    const detail = overlay('/api/bikes/b1', cachedDetail, [svc, ride]) as typeof cachedDetail
    expect(detail.latestReading).toMatchObject({ at: '2026-11-23T16:00:00.000Z', hoursTenths: 1465, km: 3850, pending: true })
  })

  it('does not lower existing reading when updateReading service is below current (multi-device catch-up)', () => {
    const svc = row({
      url: '/api/services',
      body: { bikeId: 'b1', at: '2026-11-23', hoursTenths: 1400, updateReading: true },
    })
    const detail = overlay('/api/bikes/b1', cachedDetail, [svc]) as typeof cachedDetail
    expect(detail.latestReading).toEqual(cachedDetail.latestReading)
  })
})
