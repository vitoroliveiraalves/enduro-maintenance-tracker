<script setup lang="ts">
import { downscaleImage } from '~/lib/image-downscale'
import { parseDecimal } from '~/lib/parse-number'
import type { PartScanResult, ScannedPartItem, ShelfPart } from '~/lib/shelf'
import { errorMessage } from '~/offline/outbox'

const { t } = useI18n()
const { mutate } = useApi()
const { qty: fmtQty } = useFormatters()
const toast = useToast()
const online = useOnline()

const MAX_SCAN_PHOTOS = 5
const MAX_PART_PHOTOS = 6

const props = defineProps<{ bikes: Array<{ id: string; name: string }>; parts: ShelfPart[] }>()
const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{ changed: [] }>()

type PickedPhoto = { key: number; blob: Blob; url: string }
type ReviewCard = {
  key: number
  clientId: string
  startClientId: string
  photoClientId: string
  createdId: string | null
  movementSaved: boolean
  photoSaved: boolean
  saved: boolean
  matchedPartId: string
  name: string
  qtyText: string
  unit: string
  bikeId: string
  notes: string
  photoIndex: number
  attachPhoto: boolean
}

let seq = 0
const step = ref<'pick' | 'review'>('pick')
const photos = ref<PickedPhoto[]>([])
const defaultBikeId = ref('')
const cards = ref<ReviewCard[]>([])
const scanning = ref(false)
const saving = ref(false)
const error = ref('')
const viewingPhoto = ref<string | null>(null)
const cameraPicker = ref<HTMLInputElement | null>(null)
const filePicker = ref<HTMLInputElement | null>(null)

const pcsWord = () => t.value.common.pcs

function dropPhotos() {
  for (const p of photos.value) URL.revokeObjectURL(p.url)
  photos.value = []
}

watch(open, (v) => {
  if (!v) {
    viewingPhoto.value = null
    dropPhotos()
    return
  }
  dropPhotos()
  step.value = 'pick'
  defaultBikeId.value = ''
  cards.value = []
  scanning.value = false
  saving.value = false
  error.value = ''
  viewingPhoto.value = null
})

onBeforeUnmount(dropPhotos)

async function onPick(e: Event) {
  const input = e.target as HTMLInputElement
  const files = [...(input.files ?? [])]
  input.value = ''
  error.value = ''
  for (const f of files) {
    if (photos.value.length >= MAX_SCAN_PHOTOS) {
      error.value = t.value.stockScan.maxPhotos(MAX_SCAN_PHOTOS)
      break
    }
    try {
      const blob = await downscaleImage(f, 1600, 0.85)
      photos.value.push({ key: ++seq, blob, url: URL.createObjectURL(blob) })
    } catch {
      error.value = t.value.stockScan.badPhoto
    }
  }
}

function removePhoto(key: number) {
  const target = photos.value.find((x) => x.key === key)
  if (target) URL.revokeObjectURL(target.url)
  photos.value = photos.value.filter((x) => x.key !== key)
}

function isPartPhotoFull(partId: string): boolean {
  if (!partId) return false
  const p = props.parts.find((x) => x.id === partId)
  return (p?.photos?.length ?? 0) >= MAX_PART_PHOTOS
}

function toCard(item: ScannedPartItem): ReviewCard {
  const matchedId = item.matchedPartId ?? ''
  const full = isPartPhotoFull(matchedId)
  const photoIndex = Math.max(0, Math.min(Math.max(0, photos.value.length - 1), item.photoIndex))
  return {
    key: ++seq,
    clientId: crypto.randomUUID(),
    startClientId: crypto.randomUUID(),
    photoClientId: crypto.randomUUID(),
    createdId: null,
    movementSaved: false,
    photoSaved: false,
    saved: false,
    matchedPartId: matchedId,
    name: item.name,
    qtyText: String(item.qtyHundredths / 100),
    unit: item.unit === 'pcs' ? pcsWord() : item.unit,
    bikeId: item.bikeId ?? defaultBikeId.value ?? '',
    notes: item.notes ?? '',
    photoIndex,
    attachPhoto: photos.value.length > 0 && !full,
  }
}

async function scan() {
  if (!photos.value.length || scanning.value) return
  if (!online.value) {
    error.value = t.value.errors.offline
    return
  }
  scanning.value = true
  error.value = ''
  try {
    const form = new FormData()
    form.append('mode', 'multi')
    if (defaultBikeId.value) form.append('bikeId', defaultBikeId.value)
    photos.value.forEach((p, idx) => form.append('files', p.blob, `part-${idx + 1}.jpg`))
    const res = await mutate<PartScanResult>('/api/parts/scan', form)
    if (!res.readable || !res.items.length) {
      error.value = t.value.stockScan.unreadable
      return
    }
    cards.value = res.items.map(toCard)
    step.value = 'review'
  } catch (err) {
    error.value = errorMessage(err, t.value.stockScan.scanFailed, true)
  } finally {
    scanning.value = false
  }
}

function addManualCard() {
  cards.value.push({
    key: ++seq,
    clientId: crypto.randomUUID(),
    startClientId: crypto.randomUUID(),
    photoClientId: crypto.randomUUID(),
    createdId: null,
    movementSaved: false,
    photoSaved: false,
    saved: false,
    matchedPartId: '',
    name: '',
    qtyText: '1',
    unit: pcsWord(),
    bikeId: defaultBikeId.value ?? '',
    notes: '',
    photoIndex: 0,
    attachPhoto: photos.value.length > 0,
  })
}

function onMatchChange(card: ReviewCard) {
  error.value = ''
  if (card.matchedPartId && isPartPhotoFull(card.matchedPartId)) {
    card.attachPhoto = false
  }
}

function matchedPart(partId: string): ShelfPart | undefined {
  return props.parts.find((p) => p.id === partId)
}

function parseQty(text: string): number | null {
  const n = parseDecimal(text.trim())
  return n === null ? null : Math.round(n * 100)
}

const unsavedCount = computed(() => cards.value.filter((c) => !c.saved).length)

async function confirmSave() {
  if (saving.value) return
  error.value = ''
  if (!cards.value.length) return void (error.value = t.value.stockScan.needItems)
  if (!online.value) return void (error.value = t.value.errors.offline)

  const pending = cards.value.filter((c) => !c.saved)
  for (const c of pending) {
    const q = parseQty(c.qtyText)
    if (q === null || q <= 0) return void (error.value = t.value.stockScan.needQty)
    if (!c.matchedPartId) {
      if (!c.name.trim()) return void (error.value = t.value.stockScan.needName)
      const typedUnit = c.unit.trim()
      if (!typedUnit) return void (error.value = t.value.stockScan.needUnit)
    }
  }

  saving.value = true
  try {
    const photoCounts = new Map<string, number>(props.parts.map((p) => [p.id, p.photos?.length ?? 0]))
    for (const c of pending) {
      const q = parseQty(c.qtyText)!
      let targetPartId: string
      if (!c.matchedPartId) {
        if (!c.createdId) {
          const typedUnit = c.unit.trim()
          const unit = typedUnit === pcsWord() ? 'pcs' : typedUnit
          const created = await mutate<ShelfPart>('/api/parts', {
            clientId: c.clientId,
            name: c.name.trim(),
            unit,
            qtyHundredths: q,
            startClientId: c.startClientId,
            bikeId: c.bikeId || null,
            notes: c.notes.trim() || null,
          })
          c.createdId = created.id
          c.movementSaved = true
        }
        targetPartId = c.createdId
      } else {
        if (!c.movementSaved) {
          await mutate(`/api/parts/${c.matchedPartId}/movements`, {
            clientId: c.clientId,
            qtyHundredths: q,
            kind: 'bought',
            ...(c.notes.trim() ? { note: c.notes.trim() } : {}),
          })
          c.movementSaved = true
        }
        targetPartId = c.matchedPartId
      }

      const photo = photos.value[c.photoIndex]
      const currentPhotos = photoCounts.get(targetPartId) ?? 0
      if (c.attachPhoto && !c.photoSaved && photo && currentPhotos < MAX_PART_PHOTOS) {
        const form = new FormData()
        form.append('clientId', c.photoClientId)
        form.append('file', photo.blob, 'photo.jpg')
        await mutate(`/api/parts/${targetPartId}/photos`, form)
        photoCounts.set(targetPartId, currentPhotos + 1)
        c.photoSaved = true
      }
      c.saved = true
    }

    const total = cards.value.length
    open.value = false
    toast.show(t.value.stockScan.savedToast(total))
    emit('changed')
  } catch (err) {
    error.value = errorMessage(err, t.value.stockScan.saveFailed, true)
  } finally {
    saving.value = false
  }
}

const field = 'mt-1 block w-full rounded-xl bg-surface px-3 py-2.5 text-sm normal-case text-white outline-none focus:ring-2 focus:ring-accent'
const lbl = 'block text-[11px] uppercase tracking-wider text-muted'
</script>

<template>
  <Sheet v-model:open="open" :title="t.stockScan.title" testid="stock-scan-sheet">
    <template v-if="step === 'pick'">
      <p class="text-sm text-muted">{{ t.stockScan.intro }}</p>

      <div class="mt-3 grid grid-cols-2 gap-2.5">
        <button
          type="button"
          :disabled="scanning || photos.length >= MAX_SCAN_PHOTOS"
          class="flex min-h-11 items-center justify-center gap-2 rounded-xl border border-white/15 bg-bg px-3 py-2.5 text-sm font-semibold text-white hover:border-accent disabled:opacity-50"
          data-testid="scan-pick-camera"
          @click="cameraPicker?.click()"
        >
          <Icon name="camera" :size="18" />
          <span>{{ t.stockScan.takePhoto }}</span>
        </button>
        <button
          type="button"
          :disabled="scanning || photos.length >= MAX_SCAN_PHOTOS"
          class="flex min-h-11 items-center justify-center gap-2 rounded-xl border border-white/15 bg-bg px-3 py-2.5 text-sm font-semibold text-white hover:border-accent disabled:opacity-50"
          data-testid="scan-pick-file"
          @click="filePicker?.click()"
        >
          <span>{{ t.stockScan.choosePhotos }}</span>
        </button>
      </div>

      <input
        ref="cameraPicker"
        type="file"
        accept="image/jpeg,image/png,image/*"
        capture="environment"
        class="sr-only"
        tabindex="-1"
        aria-hidden="true"
        data-testid="scan-camera-input"
        @change="onPick"
      >
      <input
        ref="filePicker"
        type="file"
        accept="image/jpeg,image/png,image/*"
        multiple
        class="sr-only"
        tabindex="-1"
        aria-hidden="true"
        data-testid="scan-file-input"
        @change="onPick"
      >

      <div v-if="photos.length" class="mt-3 grid grid-cols-3 gap-2">
        <div v-for="p in photos" :key="p.key" class="relative aspect-square overflow-hidden rounded-xl bg-bg" data-testid="scan-photo-thumb">
          <button type="button" class="size-full" @click="viewingPhoto = p.url">
            <img :src="p.url" alt="" class="size-full object-cover">
          </button>
          <button
            type="button"
            class="absolute right-1 top-1 flex size-8 items-center justify-center rounded-full bg-black/70 text-lg font-bold leading-none text-white"
            :aria-label="t.partSheet.removePhoto"
            @click="removePhoto(p.key)"
          >
            ×
          </button>
        </div>
      </div>

      <label v-if="props.bikes.length" class="mt-3 block" :class="lbl">
        {{ t.stockScan.defaultBike }}
        <select v-model="defaultBikeId" data-testid="scan-default-bike" class="mt-1 block w-full rounded-xl bg-bg px-3 py-3 text-base normal-case text-white outline-none focus:ring-2 focus:ring-accent">
          <option value="">{{ t.stockScan.anyBike }}</option>
          <option v-for="b in props.bikes" :key="b.id" :value="b.id">{{ b.name }}</option>
        </select>
      </label>

      <p v-if="error" role="alert" class="mt-3 text-sm text-danger-text" data-testid="scan-error">{{ error }}</p>

      <button
        type="button"
        :disabled="!photos.length || scanning"
        class="mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-accent py-3 text-base font-bold text-on-accent disabled:opacity-50"
        data-testid="scan-submit"
        @click="scan"
      >
        <span v-if="scanning" class="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />
        <span>{{ scanning ? t.stockScan.scanning : t.stockScan.scanBtn(photos.length || 1) }}</span>
      </button>
    </template>

    <template v-else>
      <div class="flex items-center justify-between gap-2">
        <p class="text-xs font-semibold font-tag text-muted" data-testid="scan-found-count">{{ t.stockScan.foundCount(cards.length) }}</p>
        <button
          type="button"
          :disabled="saving"
          class="text-xs font-semibold text-accent-text hover:underline disabled:opacity-50"
          data-testid="scan-again"
          @click="step = 'pick'; error = ''"
        >
          {{ t.stockScan.scanAgain }}
        </button>
      </div>

      <div v-if="photos.length" class="mt-2 flex gap-2 overflow-x-auto pb-1">
        <button
          v-for="(p, idx) in photos"
          :key="p.key"
          type="button"
          class="relative size-12 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-bg"
          @click="viewingPhoto = p.url"
        >
          <img :src="p.url" alt="" class="size-full object-cover">
          <span v-if="photos.length > 1" class="absolute bottom-0.5 right-0.5 rounded bg-black/70 px-1 font-tag text-[10px] text-white">{{ idx + 1 }}</span>
        </button>
      </div>

      <div class="mt-3 space-y-3">
        <article
          v-for="card in cards"
          :key="card.key"
          class="rounded-xl border border-white/10 bg-bg p-3"
          data-testid="scan-card"
        >
          <div class="flex items-center justify-between gap-2">
            <span
              class="rounded px-2 py-0.5 font-tag text-[10px] font-bold uppercase tracking-wider"
              :class="card.saved ? 'bg-ok/20 text-ok-text' : card.matchedPartId ? 'bg-warn/20 text-warn-text' : 'bg-accent/20 text-accent-text'"
              data-testid="scan-card-badge"
            >
              {{ card.saved ? t.stockScan.savedBadge : card.matchedPartId ? t.stockScan.restock : t.stockScan.newPart }}
            </span>
            <button
              v-if="!card.saved"
              type="button"
              class="min-h-8 px-1.5 text-xs text-muted hover:text-danger-text"
              data-testid="scan-card-remove"
              @click="cards = cards.filter((x) => x.key !== card.key)"
            >
              {{ t.stockScan.removeCard }}
            </button>
          </div>

          <label class="mt-2 block" :class="lbl">
            {{ t.stockScan.actionLabel }}
            <select
              v-model="card.matchedPartId"
              :disabled="card.saved || saving"
              data-testid="scan-card-match"
              :class="field"
              @change="onMatchChange(card)"
            >
              <option value="">{{ t.stockScan.createNew }}</option>
              <option v-for="p in props.parts" :key="p.id" :value="p.id">
                {{ t.stockScan.restockOption(p.name, fmtQty(p.qtyHundredths, p.unit)) }}
              </option>
            </select>
          </label>

          <template v-if="!card.matchedPartId">
            <label class="mt-2 block" :class="lbl">
              {{ t.stockScan.name }}
              <input v-model="card.name" maxlength="80" autocomplete="off" :disabled="card.saved || saving" data-testid="scan-card-name" :class="field">
            </label>
            <div class="mt-2 grid grid-cols-2 gap-2">
              <label :class="lbl">
                {{ t.stockScan.qty }}
                <input v-model="card.qtyText" inputmode="decimal" autocomplete="off" :disabled="card.saved || saving" data-testid="scan-card-qty" :class="field">
              </label>
              <label :class="lbl">
                {{ t.stockScan.unit }}
                <input v-model="card.unit" maxlength="12" autocomplete="off" :disabled="card.saved || saving" data-testid="scan-card-unit" :class="field">
              </label>
            </div>
            <label v-if="props.bikes.length" class="mt-2 block" :class="lbl">
              {{ t.partSheet.bike }}
              <select v-model="card.bikeId" :disabled="card.saved || saving" data-testid="scan-card-bike" :class="field">
                <option value="">{{ t.partSheet.anyBike }}</option>
                <option v-for="b in props.bikes" :key="b.id" :value="b.id">{{ b.name }}</option>
              </select>
            </label>
          </template>

          <template v-else>
            <div class="mt-2 grid grid-cols-2 items-end gap-2">
              <label :class="lbl">
                {{ t.stockScan.addQty }}
                <input v-model="card.qtyText" inputmode="decimal" autocomplete="off" :disabled="card.saved || saving" data-testid="scan-card-qty" :class="field">
              </label>
              <div class="pb-2.5 text-sm font-tag text-muted">
                {{ matchedPart(card.matchedPartId)?.unit === 'pcs' ? t.common.pcs : matchedPart(card.matchedPartId)?.unit }}
              </div>
            </div>
          </template>

          <label class="mt-2 block" :class="lbl">
            {{ t.stockScan.notes }}
            <input v-model="card.notes" maxlength="500" autocomplete="off" :disabled="card.saved || saving" data-testid="scan-card-notes" :class="field">
          </label>

          <div v-if="photos.length" class="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-white/5 bg-surface px-2.5 py-2">
            <label class="flex min-w-0 flex-1 items-center gap-2 text-xs text-text">
              <input
                v-model="card.attachPhoto"
                type="checkbox"
                :disabled="card.saved || saving || isPartPhotoFull(card.matchedPartId)"
                class="size-4 accent-accent"
                data-testid="scan-card-attach"
              >
              <span class="truncate">{{ isPartPhotoFull(card.matchedPartId) ? t.stockScan.photoFull : t.stockScan.attachPhoto }}</span>
            </label>
            <div class="flex shrink-0 items-center gap-1.5">
              <div v-if="photos.length > 1" class="flex gap-1">
                <button
                  v-for="(_, idx) in photos"
                  :key="idx"
                  type="button"
                  :disabled="card.saved || saving"
                  class="size-6 rounded font-tag text-[11px] font-bold"
                  :class="card.photoIndex === idx ? 'bg-accent text-on-accent' : 'bg-bg text-muted'"
                  @click="card.photoIndex = idx"
                >
                  {{ idx + 1 }}
                </button>
              </div>
              <button type="button" class="size-9 shrink-0 overflow-hidden rounded bg-bg" @click="viewingPhoto = photos[card.photoIndex]?.url ?? null">
                <img v-if="photos[card.photoIndex]" :src="photos[card.photoIndex]!.url" alt="" class="size-full object-cover">
              </button>
            </div>
          </div>
        </article>
      </div>

      <button
        type="button"
        :disabled="saving"
        class="mt-3 min-h-11 w-full rounded-xl border border-dashed border-white/20 py-2 text-sm font-semibold text-accent-text hover:border-accent disabled:opacity-50"
        data-testid="scan-add-manual"
        @click="addManualCard"
      >
        {{ t.stockScan.addManual }}
      </button>

      <p v-if="error" role="alert" class="mt-3 text-sm text-danger-text" data-testid="scan-error">{{ error }}</p>

      <button
        type="button"
        :disabled="saving || !cards.length"
        class="mt-4 w-full rounded-xl bg-accent py-3.5 text-base font-bold text-on-accent disabled:opacity-60"
        data-testid="scan-confirm"
        @click="confirmSave"
      >
        {{ saving ? t.common.saving : unsavedCount === 1 ? t.stockScan.saveOne : t.stockScan.saveMany(unsavedCount) }}
      </button>
    </template>

    <Teleport to="body">
      <div
        v-if="viewingPhoto"
        class="fixed inset-0 z-[60] flex items-center justify-center bg-black/90 p-2"
        role="dialog"
        :aria-label="t.partSheet.photo"
        data-testid="scan-photo-viewer"
        @click="viewingPhoto = null"
      >
        <img :src="viewingPhoto" alt="" class="max-h-full max-w-full object-contain">
        <button type="button" class="absolute right-2 top-[calc(0.5rem+env(safe-area-inset-top))] size-11 rounded-full bg-black/60 text-2xl text-white" :aria-label="t.partSheet.closePhoto" @click.stop="viewingPhoto = null">×</button>
      </div>
    </Teleport>
  </Sheet>
</template>
