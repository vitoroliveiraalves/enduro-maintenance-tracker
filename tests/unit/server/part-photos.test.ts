import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../../../server/db/client'
import { partPhotos, parts, user } from '../../../server/db/schema'
import type { Part } from '../../../server/db/schema'
import {
  addPartPhoto,
  createPart,
  deletePartPhoto,
  listPartRows,
  MAX_PART_PHOTOS,
  partPhoto,
} from '../../../server/utils/parts'
import { MAX_FILE_BYTES } from '../../../server/utils/upload-guard'
import { truncateUsers } from '../../support/truncate'

let uid: string
let part: Part
const jpeg = (n = 1) => Buffer.from([0xff, 0xd8, 0xff, 0xe0, n, 2, 3, 4])
const png = (n = 1) => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, n])

beforeEach(async () => {
  await truncateUsers()
  const [u] = await db.insert(user).values({ name: 'A', email: 'a@example.com' }).returning()
  uid = u!.id
  part = await db.transaction((tx) => createPart(tx, uid, { clientId: crypto.randomUUID(), name: 'Air filter' }))
})

describe('part photos', () => {
  it('stores JPEG and PNG photos, lists ids in order, serves bytes, and deletes', async () => {
    const a = await addPartPhoto(part, { clientId: crypto.randomUUID(), mime: 'image/jpeg', data: jpeg(1) })
    const b = await addPartPhoto(part, { clientId: crypto.randomUUID(), mime: 'image/png', data: png(2) })

    const rows = await listPartRows(uid, part.id)
    expect(rows[0]!.photos).toEqual([{ id: a.id }, { id: b.id }])

    const servedA = await partPhoto(part, a.id)
    expect(servedA?.mime).toBe('image/jpeg')
    expect(servedA?.bytes.equals(jpeg(1))).toBe(true)

    await deletePartPhoto(part, a.id)
    expect(await partPhoto(part, a.id)).toBeNull()
    expect((await listPartRows(uid, part.id))[0]!.photos).toEqual([{ id: b.id }])
  })

  it('replaying clientId is idempotent and enforces magic bytes, 10 MB cap, and 6-photo limit', async () => {
    const cid = crypto.randomUUID()
    const first = await addPartPhoto(part, { clientId: cid, mime: 'image/jpeg', data: jpeg(1) })
    const replay = await addPartPhoto(part, { clientId: cid, mime: 'image/jpeg', data: jpeg(1) })
    expect(replay.id).toBe(first.id)

    await expect(addPartPhoto(part, { clientId: crypto.randomUUID(), mime: 'image/jpeg', data: Buffer.from('<svg>') })).rejects.toMatchObject({ statusCode: 400 })
    await expect(addPartPhoto(part, { clientId: crypto.randomUUID(), mime: 'application/pdf', data: Buffer.from('%PDF-1.4') })).rejects.toMatchObject({ statusCode: 400 })

    const tooBig = Buffer.concat([jpeg(9), Buffer.alloc(MAX_FILE_BYTES)])
    await expect(addPartPhoto(part, { clientId: crypto.randomUUID(), mime: 'image/jpeg', data: tooBig })).rejects.toMatchObject({ statusCode: 413 })

    for (let i = 1; i < MAX_PART_PHOTOS; i++) {
      await addPartPhoto(part, { clientId: crypto.randomUUID(), mime: 'image/jpeg', data: jpeg(i + 1) })
    }
    await expect(addPartPhoto(part, { clientId: crypto.randomUUID(), mime: 'image/jpeg', data: jpeg(99) })).rejects.toMatchObject({ statusCode: 400 })
    expect((await listPartRows(uid, part.id))[0]!.photos).toHaveLength(MAX_PART_PHOTOS)
  })

  it('cascades part_photos when the part is deleted', async () => {
    await addPartPhoto(part, { clientId: crypto.randomUUID(), mime: 'image/jpeg', data: jpeg() })
    await db.delete(parts).where(eq(parts.id, part.id))
    expect(await db.select().from(partPhotos)).toHaveLength(0)
  })
})
