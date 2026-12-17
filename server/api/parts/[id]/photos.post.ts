import { createError, defineEventHandler, getHeader, getRouterParam, readMultipartFormData } from 'h3'
import { ownedPart } from '../../../utils/owned'
import { addPartPhoto } from '../../../utils/parts'
import { assertContentLength, MAX_REQUEST_BYTES } from '../../../utils/upload-guard'

/** One photo per request (multipart: clientId, file). The client downscales it to JPEG first. */
export default defineEventHandler(async (event) => {
  const part = await ownedPart(event, getRouterParam(event, 'id') ?? '')
  assertContentLength(getHeader(event, 'content-length'), MAX_REQUEST_BYTES, 'Photo too large (10 MB max).')
  const parts = (await readMultipartFormData(event)) ?? []
  if (parts.length > 3) throw createError({ statusCode: 400, statusMessage: 'One photo per upload.' })
  const file = parts.find((p) => p.name === 'file' && p.data.length)
  if (!file) throw createError({ statusCode: 400, statusMessage: 'File missing' })
  const clientId = parts.find((p) => p.name === 'clientId')?.data.toString('utf8').trim()
  return addPartPhoto(part, { clientId, mime: file.type, data: Buffer.from(file.data) })
})
