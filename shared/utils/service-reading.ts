import { countsHours, countsKm, keepCounted, type BikeMeters } from './meters'

export const ABOVE_LATEST_READING = 'above-latest-reading'
export const BIG_JUMP_HOURS_TENTHS = 500
export const BIG_JUMP_KM = 1500

export type MeterValues = {
  hoursTenths: number | null
  km: number | null
}

export type ServiceReadingCheck = {
  above: boolean
  hoursAbove: boolean
  kmAbove: boolean
  current: MeterValues
  next: MeterValues
  bigJump: boolean
  deltaHoursTenths: number
  deltaKm: number
}

/**
 * Compare a service's meters against the vehicle's latest reading (for counted meters only).
 * Computes the monotonic merged values (`next`) so updating the latest reading never lowers either meter.
 */
export function evaluateServiceAgainstReading(
  meters: BikeMeters,
  service: Partial<MeterValues>,
  current: MeterValues | null,
): ServiceReadingCheck {
  const svc = keepCounted(meters, service)
  if (!current) {
    return {
      above: false,
      hoursAbove: false,
      kmAbove: false,
      current: { hoursTenths: null, km: null },
      next: svc,
      bigJump: false,
      deltaHoursTenths: 0,
      deltaKm: 0,
    }
  }
  const cur = keepCounted(meters, current)
  const hoursAbove = countsHours(meters) && svc.hoursTenths !== null && cur.hoursTenths !== null && svc.hoursTenths > cur.hoursTenths
  const kmAbove = countsKm(meters) && svc.km !== null && cur.km !== null && svc.km > cur.km
  const nextHours = !countsHours(meters)
    ? null
    : svc.hoursTenths !== null && cur.hoursTenths !== null
      ? Math.max(svc.hoursTenths, cur.hoursTenths)
      : (svc.hoursTenths ?? cur.hoursTenths)
  const nextKm = !countsKm(meters)
    ? null
    : svc.km !== null && cur.km !== null
      ? Math.max(svc.km, cur.km)
      : (svc.km ?? cur.km)
  const deltaHoursTenths = hoursAbove ? nextHours! - cur.hoursTenths! : 0
  const deltaKm = kmAbove ? nextKm! - cur.km! : 0
  return {
    above: hoursAbove || kmAbove,
    hoursAbove,
    kmAbove,
    current: cur,
    next: { hoursTenths: nextHours, km: nextKm },
    bigJump: deltaHoursTenths > BIG_JUMP_HOURS_TENTHS || deltaKm > BIG_JUMP_KM,
    deltaHoursTenths,
    deltaKm,
  }
}

/**
 * Choose a chronological timestamp (`<= now`) for a reading created alongside a service on `serviceDay` (`YYYY-MM-DD`).
 * Keeps backdated services on their own day when after `currentAt`, without pushing readings into the future.
 */
export function computeServiceReadingAt(serviceDay: string, currentAt: Date, now = new Date()): Date {
  const startOfAtMs = Date.parse(`${serviceDay}T00:00:00Z`)
  const endOfAt = new Date(startOfAtMs + 86_400_000 - 1)
  const noonOfAt = new Date(`${serviceDay}T12:00:00Z`)
  if (now.getTime() <= endOfAt.getTime()) {
    return now.getTime() < currentAt.getTime() ? currentAt : now
  }
  if (noonOfAt.getTime() >= currentAt.getTime()) {
    return noonOfAt
  }
  if (endOfAt.getTime() >= currentAt.getTime()) {
    return new Date(Math.min(endOfAt.getTime(), currentAt.getTime() + 1000))
  }
  return now.getTime() < currentAt.getTime() ? currentAt : now
}

export function aboveLatestMessage(check: ServiceReadingCheck): string {
  if (check.hoursAbove) {
    return `Service: ${(check.next.hoursTenths! / 10).toFixed(1)} h is more than the bike's current ${(check.current.hoursTenths! / 10).toFixed(1)} h`
  }
  return `Service: ${check.next.km!} km is more than the bike's current ${check.current.km!} km`
}
