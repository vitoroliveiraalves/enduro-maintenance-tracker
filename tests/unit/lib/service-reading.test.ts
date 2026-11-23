import { describe, expect, it } from 'vitest'
import {
  ABOVE_LATEST_READING,
  BIG_JUMP_HOURS_TENTHS,
  BIG_JUMP_KM,
  aboveLatestMessage,
  computeServiceReadingAt,
  evaluateServiceAgainstReading,
} from '../../../shared/utils/service-reading'

describe('evaluateServiceAgainstReading', () => {
  it('detects hours above, km above, and both above on hours_km bikes', () => {
    const cur = { hoursTenths: 1425, km: 3812 }

    const hOnly = evaluateServiceAgainstReading('hours_km', { hoursTenths: 1450, km: 3812 }, cur)
    expect(hOnly).toEqual({
      above: true,
      hoursAbove: true,
      kmAbove: false,
      current: cur,
      next: { hoursTenths: 1450, km: 3812 },
      bigJump: false,
      deltaHoursTenths: 25,
      deltaKm: 0,
    })

    const kmOnly = evaluateServiceAgainstReading('hours_km', { hoursTenths: 1425, km: 3900 }, cur)
    expect(kmOnly).toMatchObject({ above: true, hoursAbove: false, kmAbove: true, next: { hoursTenths: 1425, km: 3900 }, deltaKm: 88 })

    const both = evaluateServiceAgainstReading('hours_km', { hoursTenths: 1450, km: 3900 }, cur)
    expect(both).toMatchObject({ above: true, hoursAbove: true, kmAbove: true, next: { hoursTenths: 1450, km: 3900 } })
  })

  it('equal or lower values are not above', () => {
    const cur = { hoursTenths: 1425, km: 3812 }
    expect(evaluateServiceAgainstReading('hours_km', cur, cur).above).toBe(false)
    expect(evaluateServiceAgainstReading('hours_km', { hoursTenths: 1400, km: 3700 }, cur).above).toBe(false)
    expect(evaluateServiceAgainstReading('hours_km', { hoursTenths: null, km: null }, cur).above).toBe(false)
  })

  it('merges monotonically with Math.max when one meter is blank or lower', () => {
    const cur = { hoursTenths: 1425, km: 3812 }
    expect(evaluateServiceAgainstReading('hours_km', { hoursTenths: 1450, km: null }, cur)).toMatchObject({
      above: true,
      hoursAbove: true,
      kmAbove: false,
      next: { hoursTenths: 1450, km: 3812 },
    })
    expect(evaluateServiceAgainstReading('hours_km', { hoursTenths: 1450, km: 3500 }, cur)).toMatchObject({
      above: true,
      hoursAbove: true,
      kmAbove: false,
      next: { hoursTenths: 1450, km: 3812 },
    })
  })

  it('respects km-only and hours-only bikes and ignores uncounted meters', () => {
    expect(evaluateServiceAgainstReading('km', { hoursTenths: 9999, km: 12000 }, { hoursTenths: 100, km: 12000 })).toMatchObject({
      above: false,
      current: { hoursTenths: null, km: 12000 },
      next: { hoursTenths: null, km: 12000 },
    })
    expect(evaluateServiceAgainstReading('km', { hoursTenths: 9999, km: 12500 }, { hoursTenths: 100, km: 12000 })).toMatchObject({
      above: true,
      hoursAbove: false,
      kmAbove: true,
      next: { hoursTenths: null, km: 12500 },
      deltaKm: 500,
    })
    expect(evaluateServiceAgainstReading('hours', { hoursTenths: 1500, km: 99999 }, { hoursTenths: 1425, km: 3000 })).toMatchObject({
      above: true,
      hoursAbove: true,
      kmAbove: false,
      next: { hoursTenths: 1500, km: null },
    })
  })

  it('handles null current reading and switched-meter null unit', () => {
    expect(evaluateServiceAgainstReading('hours_km', { hoursTenths: 1500, km: 3900 }, null).above).toBe(false)
    expect(evaluateServiceAgainstReading('hours_km', { hoursTenths: 100, km: 3800 }, { hoursTenths: null, km: 3800 })).toMatchObject({
      above: false,
      next: { hoursTenths: 100, km: 3800 },
    })
    expect(evaluateServiceAgainstReading('hours_km', { hoursTenths: 100, km: 3900 }, { hoursTenths: null, km: 3800 })).toMatchObject({
      above: true,
      kmAbove: true,
      hoursAbove: false,
      next: { hoursTenths: 100, km: 3900 },
    })
  })

  it('flags big jumps strictly above threshold', () => {
    const cur = { hoursTenths: 1000, km: 3000 }
    expect(evaluateServiceAgainstReading('hours_km', { hoursTenths: 1000 + BIG_JUMP_HOURS_TENTHS, km: 3000 + BIG_JUMP_KM }, cur).bigJump).toBe(false)
    expect(evaluateServiceAgainstReading('hours_km', { hoursTenths: 1000 + BIG_JUMP_HOURS_TENTHS + 1, km: 3000 }, cur).bigJump).toBe(true)
    expect(evaluateServiceAgainstReading('hours_km', { hoursTenths: 1000, km: 3000 + BIG_JUMP_KM + 1 }, cur).bigJump).toBe(true)
  })

  it('formats aboveLatestMessage matching assertNotAboveMeters', () => {
    expect(ABOVE_LATEST_READING).toBe('above-latest-reading')
    const hMsg = aboveLatestMessage(evaluateServiceAgainstReading('hours_km', { hoursTenths: 1450, km: 3900 }, { hoursTenths: 1425, km: 3800 }))
    expect(hMsg).toBe("Service: 145.0 h is more than the bike's current 142.5 h")
    const kmMsg = aboveLatestMessage(evaluateServiceAgainstReading('km', { km: 3900 }, { hoursTenths: null, km: 3800 }))
    expect(kmMsg).toBe("Service: 3900 km is more than the bike's current 3800 km")
  })
})

describe('computeServiceReadingAt', () => {
  it('places reading at now on service day without exceeding now, clamping clock skew to currentAt', () => {
    const now = new Date('2026-11-23T18:00:00Z')
    expect(computeServiceReadingAt('2026-11-23', new Date('2026-11-20T10:00:00Z'), now).toISOString()).toBe('2026-11-23T18:00:00.000Z')
    // Future reading day with timezone slack (+1 day) still clamps to <= now
    expect(computeServiceReadingAt('2026-11-24', new Date('2026-11-20T10:00:00Z'), now).toISOString()).toBe('2026-11-23T18:00:00.000Z')
    // Clock skew where currentAt is slightly ahead of now
    expect(computeServiceReadingAt('2026-11-23', new Date('2026-11-23T19:00:00Z'), now).toISOString()).toBe('2026-11-23T19:00:00.000Z')
  })

  it('places backdated service on service noon UTC when strictly after currentAt', () => {
    const now = new Date('2026-11-23T18:00:00Z')
    expect(computeServiceReadingAt('2026-11-18', new Date('2026-11-01T10:00:00Z'), now).toISOString()).toBe('2026-11-18T12:00:00.000Z')
  })

  it('places same-day later reading after currentAt within service day when currentAt was past noon', () => {
    const now = new Date('2026-11-23T18:00:00Z')
    expect(computeServiceReadingAt('2026-11-18', new Date('2026-11-18T14:00:00Z'), now).toISOString()).toBe('2026-11-18T14:00:01.000Z')
  })

  it('falls back to now on paradoxical backdate strictly before currentAt day', () => {
    const now = new Date('2026-11-23T18:00:00Z')
    expect(computeServiceReadingAt('2026-11-10', new Date('2026-11-20T10:00:00Z'), now).toISOString()).toBe('2026-11-23T18:00:00.000Z')
  })
})
