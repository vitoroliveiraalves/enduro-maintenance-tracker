import { and, eq, isNull } from 'drizzle-orm'
import { createError, defineEventHandler, getHeader, readMultipartFormData } from 'h3'
import { db } from '../../db/client'
import { bikes, parts } from '../../db/schema'
import { aiEnabled } from '../../utils/admin'
import { ownedBike } from '../../utils/owned'
import { MAX_SCAN_PHOTOS, scanPartsFromPhotos } from '../../utils/part-scan'
import { assertScanAllowed } from '../../utils/rate-limit'
import { scanAvailable, scanConfig } from '../../utils/reading-scan'
import { requireUser } from '../../utils/require-user'
import { assertContentLength, magicOk, MAX_FILE_BYTES, MAX_REQUEST_BYTES } from '../../utils/upload-guard'
import { isUuid } from '../../utils/validate'

const ALLOWED_MIMES = ['image/jpeg', 'image/png']

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const cfg = scanConfig(event)
  if (!scanAvailable(cfg)) throw createError({ statusCode: 503, statusMessage: 'Photo scanning is not set up on this server.' })
  if (!(await aiEnabled(user.id))) throw createError({ statusCode: 403, statusMessage: 'Automatic reading is off for this account.' })

  assertContentLength(getHeader(event, 'content-length'), MAX_REQUEST_BYTES, 'Files too large (10 MB max).')
  const formParts = await readMultipartFormData(event)
  if (!formParts?.length) throw createError({ statusCode: 400, statusMessage: 'Invalid form data' })

  const rawMode = formParts.find((p) => p.name === 'mode')?.data.toString('utf8').trim()
  if (rawMode && rawMode !== 'single' && rawMode !== 'multi') {
    throw createError({ statusCode: 400, statusMessage: 'Invalid mode' })
  }
  const mode: 'single' | 'multi' = rawMode === 'single' ? 'single' : 'multi'

  const rawBikeId = formParts.find((p) => p.name === 'bikeId')?.data.toString('utf8').trim() ?? ''
  let requestedBikeId: string | null = null
  if (rawBikeId) {
    if (!isUuid(rawBikeId)) throw createError({ statusCode: 400, statusMessage: 'Invalid bikeId' })
    const bike = await ownedBike(event, rawBikeId)
    requestedBikeId = bike.id
  }

  const fileParts = formParts.filter((p) => (p.name === 'files' || p.name === 'file' || p.name === 'image') && p.data.length > 0)
  if (!fileParts.length) throw createError({ statusCode: 400, statusMessage: 'File missing' })
  if (fileParts.length > MAX_SCAN_PHOTOS) {
    throw createError({ statusCode: 400, statusMessage: `At most ${MAX_SCAN_PHOTOS} photos per scan.` })
  }

  const images: Array<{ mime: string; data: Buffer }> = []
  for (const f of fileParts) {
    if (f.data.length > MAX_FILE_BYTES) throw createError({ statusCode: 413, statusMessage: 'File too large (10 MB max).' })
    const mime = f.type || 'image/jpeg'
    if (!ALLOWED_MIMES.includes(mime)) throw createError({ statusCode: 400, statusMessage: 'Unsupported format — use JPEG or PNG.' })
    if (!magicOk(mime, f.data)) throw createError({ statusCode: 400, statusMessage: 'The file is not a valid image.' })
    images.push({ mime, data: Buffer.from(f.data) })
  }

  assertScanAllowed(user.id, cfg.dailyCap, Date.now(), cfg.globalDailyCap)

  const [userBikes, existingParts] = await Promise.all([
    db
      .select({
        id: bikes.id,
        name: bikes.name,
        make: bikes.make,
        model: bikes.model,
        year: bikes.year,
        stroke: bikes.stroke,
        vehicleType: bikes.vehicleType,
      })
      .from(bikes)
      .where(and(eq(bikes.userId, user.id), isNull(bikes.archivedAt))),
    db
      .select({
        id: parts.id,
        name: parts.name,
        unit: parts.unit,
        qtyHundredths: parts.qtyHundredths,
        bikeId: parts.bikeId,
      })
      .from(parts)
      .where(eq(parts.userId, user.id)),
  ])

  return scanPartsFromPhotos(images, { mode, requestedBikeId, bikes: userBikes, existingParts }, cfg)
})
