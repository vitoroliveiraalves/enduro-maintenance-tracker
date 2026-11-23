import { BIG_JUMP_HOURS_TENTHS, BIG_JUMP_KM, type MeterValues, type ServiceReadingCheck } from '../../shared/utils/service-reading'
import { formatHours, formatHoursLong, formatKm } from './format'

/** Join non-null meters concisely, e.g. "145.0 h · 3 812 km". */
export function formatMeterPair(v: MeterValues): string {
  return [v.hoursTenths !== null ? formatHours(v.hoursTenths) : null, v.km !== null ? formatKm(v.km) : null].filter(Boolean).join(' · ')
}

/** Localized strings for only the meter(s) that exceeded the latest reading. */
export function formatExceededMeters(check: ServiceReadingCheck): { entered: string; current: string; next: string; jumpParts: string[] } {
  const entered = [check.hoursAbove ? formatHours(check.next.hoursTenths!) : null, check.kmAbove ? formatKm(check.next.km!) : null]
    .filter(Boolean)
    .join(' · ')
  const current = [check.hoursAbove ? formatHours(check.current.hoursTenths!) : null, check.kmAbove ? formatKm(check.current.km!) : null]
    .filter(Boolean)
    .join(' · ')
  const jumpParts: string[] = []
  if (check.deltaHoursTenths > BIG_JUMP_HOURS_TENTHS) jumpParts.push(formatHoursLong(check.deltaHoursTenths))
  if (check.deltaKm > BIG_JUMP_KM) jumpParts.push(formatKm(check.deltaKm))
  return { entered, current, next: formatMeterPair(check.next), jumpParts }
}
