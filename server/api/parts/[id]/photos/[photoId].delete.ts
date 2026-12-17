import { createError, defineEventHandler, getRouterParam } from 'h3'
import { ownedPart } from '../../../../utils/owned'
import { deletePartPhoto } from '../../../../utils/parts'
import { isUuid } from '../../../../utils/validate'

export default defineEventHandler(async (event) => {
  const part = await ownedPart(event, getRouterParam(event, 'id') ?? '')
  const photoId = getRouterParam(event, 'photoId') ?? ''
  if (!isUuid(photoId)) throw createError({ statusCode: 404, statusMessage: 'Not found' })
  return deletePartPhoto(part, photoId)
})
