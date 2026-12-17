<script setup lang="ts">
import { downscaleImage } from '~/lib/image-downscale'
import { parseCents, parseDecimal } from '~/lib/parse-number'
import { itemLabel } from '~/lib/server-text'
import { partPhotoUrl, type PartScanResult, type ShelfPart } from '~/lib/shelf'
import { errorMessage } from '~/offline/outbox'
const { t } = useI18n()

type History = { id: string; kind: string; qtyHundredths: number; at: string; note: string | null; unitCents: number | null; garageName: string | null }
type BikeItems = { id: string; name: string }
type NewPhoto = { key: number; clientId: string; blob: Blob; url: string }

const MAX_PHOTOS = 6

const props = defineProps<{ part: ShelfPart | null; bikes: Array<{ id: string; name: string }>; parts?: ShelfPart[] }>()
const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{ changed: [] }>()
const { get, mutate } = useApi()
const { qty: fmtQty, money, date } = useFormatters()
const toast = useToast()
const online = useOnline()

const name = ref('')
// 'pcs' is the stored word for pieces; the field shows it in the rider's language.
const pcsWord = () => t.value.common.pcs
const unit = ref(pcsWord())
const startText = ref('')
const minText = ref('')
const notes = ref('')
const bikeId = ref('')
const itemIds = ref<string[]>([])
const count = ref(0)
const history = ref<History[]>([])
const choices = ref<Array<{ id: string; name: string; bike: string }>>([])
const keptPhotos = ref<Array<{ id: string }>>([])
const newPhotos = ref<NewPhoto[]>([])
const viewingPhoto = ref<string | null>(null)
const scanning = ref(false)
const scanMatchName = ref('')
const error = ref('')
const busy = ref(false)
const confirmDelete = ref(false)
const restockOpen = ref(false)
const restockQtyText = ref('1')
const restockCostText = ref('')
const photoPicker = ref<HTMLInputElement | null>(null)
const scanPicker = ref<HTMLInputElement | null>(null)

let seq = 0
let clientId = crypto.randomUUID()
let startClientId = crypto.randomUUID()
let createdId: string | null = null

const minHundredths = computed(() => props.part?.minHundredths ?? null)
const isNew = computed(() => !props.part)
const photoCount = computed(() => keptPhotos.value.length + newPhotos.value.length)
const hundredths = (text: string) => {
  const n = parseDecimal(text.trim())
  return n === null ? null : Math.round(n * 100)
}

function dropNewPhotos() {
  for (const p of newPhotos.value) URL.revokeObjectURL(p.url)
  newPhotos.value = []
}

async function loadChoices() {
  const ids = bikeId.value ? [bikeId.value] : props.bikes.map((b) => b.id)
  const out: typeof choices.value = []
  for (const id of ids) {
    try {
      const d = await get<{ bike: { name: string }; items: BikeItems[] }>(`/api/bikes/${id}`)
      for (const it of d.items) out.push({ id: it.id, name: itemLabel(it.name), bike: d.bike.name })
    } catch {
      // offline and never opened: that bike's items just aren't offered
    }
  }
  choices.value = out
}
// A part only links to items of its own bike: drop links the new choice doesn't offer.
watch(bikeId, async () => {
  if (!open.value) return
  await loadChoices()
  if (bikeId.value && choices.value.length) itemIds.value = itemIds.value.filter((id) => choices.value.some((c) => c.id === id))
})

watch(open, async (v) => {
  if (!v) {
    viewingPhoto.value = null
    dropNewPhotos()
    return
  }
  dropNewPhotos()
  const p = props.part
  error.value = ''
  confirmDelete.value = false
  restockOpen.value = false
  restockQtyText.value = '1'
  restockCostText.value = ''
  history.value = []
  viewingPhoto.value = null
  scanning.value = false
  scanMatchName.value = ''
  clientId = crypto.randomUUID()
  startClientId = crypto.randomUUID()
  createdId = null
  name.value = p?.name ?? ''
  unit.value = !p || p.unit === 'pcs' ? pcsWord() : p.unit
  startText.value = ''
  minText.value = p?.minHundredths != null ? String(p.minHundredths / 100) : ''
  notes.value = p?.notes ?? ''
  bikeId.value = p?.bikeId ?? ''
  itemIds.value = [...(p?.itemIds ?? [])]
  keptPhotos.value = [...(p?.photos ?? [])]
  count.value = p?.qtyHundredths ?? 0
  void loadChoices()
  void loadHistory()
})

onBeforeUnmount(dropNewPhotos)

async function loadHistory() {
  if (!props.part) return
  try {
    history.value = (await get<{ history: History[] }>(`/api/parts/${props.part.id}`)).history
  } catch {
    // no copy offline: the history just stays as it was
  }
}

const multiBike = computed(() => !bikeId.value && new Set(choices.value.map((c) => c.bike)).size > 1)
function toggle(id: string) {
  itemIds.value = itemIds.value.includes(id) ? itemIds.value.filter((x) => x !== id) : [...itemIds.value, id]
}

async function onPhotoPick(e: Event) {
  const input = e.target as HTMLInputElement
  const files = [...(input.files ?? [])]
  input.value = ''
  error.value = ''
  for (const f of files) {
    if (photoCount.value >= MAX_PHOTOS) {
      error.value = t.value.partSheet.maxPhotos(MAX_PHOTOS)
      break
    }
    try {
      const blob = await downscaleImage(f, 1600, 0.85)
      newPhotos.value.push({ key: ++seq, clientId: crypto.randomUUID(), blob, url: URL.createObjectURL(blob) })
    } catch {
      error.value = t.value.partSheet.badPhoto
    }
  }
}

function removeNewPhoto(key: number) {
  const p = newPhotos.value.find((x) => x.key === key)
  if (p) URL.revokeObjectURL(p.url)
  newPhotos.value = newPhotos.value.filter((x) => x.key !== key)
}

async function onScanPick(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || scanning.value || busy.value) return
  scanning.value = true
  error.value = ''
  scanMatchName.value = ''
  let blob: Blob
  try {
    blob = await downscaleImage(file, 1600, 0.85)
  } catch {
    error.value = t.value.partSheet.badPhoto
    scanning.value = false
    return
  }
  if (photoCount.value < MAX_PHOTOS) {
    newPhotos.value.push({ key: ++seq, clientId: crypto.randomUUID(), blob, url: URL.createObjectURL(blob) })
  }
  try {
    const form = new FormData()
    form.append('mode', 'single')
    if (bikeId.value) form.append('bikeId', bikeId.value)
    form.append('files', blob, 'part.jpg')
    const res = await mutate<PartScanResult>('/api/parts/scan', form)
    const item = res.items[0]
    if (!res.readable || !item) {
      error.value = t.value.partSheet.scanUnreadable
      return
    }
    name.value = item.name
    startText.value = String(item.qtyHundredths / 100)
    unit.value = item.unit === 'pcs' ? pcsWord() : item.unit
    if (item.notes) notes.value = item.notes
    if (!bikeId.value && item.bikeId) bikeId.value = item.bikeId
    if (item.matchedPartId) {
      const matched = props.parts?.find((p) => p.id === item.matchedPartId)
      if (matched) scanMatchName.value = matched.name
    }
  } catch (err) {
    error.value = errorMessage(err, t.value.partSheet.scanFailed, true)
  } finally {
    scanning.value = false
  }
}

async function move(delta: number) {
  const p = props.part
  if (!p || busy.value) return
  busy.value = true
  error.value = ''
  try {
    const res = await mutate<ShelfPart | { queued: true }>(`/api/parts/${p.id}/movements`, { qtyHundredths: delta }, { queue: true })
    count.value = isQueued(res) ? count.value + delta : (res as ShelfPart).qtyHundredths
    emit('changed')
    if (!isQueued(res)) void loadHistory()
  } catch (e) {
    error.value = errorMessage(e, t.value.partSheet.countFailed)
  } finally {
    busy.value = false
  }
}

async function restock() {
  const p = props.part
  if (!p || busy.value) return
  const q = hundredths(restockQtyText.value)
  if (q === null || q <= 0) return void (error.value = t.value.partSheet.startNumber)
  let amountCents: number | null = null
  if (restockCostText.value.trim()) {
    amountCents = parseCents(restockCostText.value)
    if (amountCents === null || amountCents < 0) return void (error.value = t.value.common.tryAgain)
  }
  busy.value = true
  error.value = ''
  try {
    const res = await mutate<ShelfPart | { queued: true }>(
      `/api/parts/${p.id}/movements`,
      { qtyHundredths: q, kind: 'bought', ...(amountCents !== null && amountCents > 0 ? { amountCents } : {}) },
      { queue: true },
    )
    count.value = isQueued(res) ? count.value + q : (res as ShelfPart).qtyHundredths
    restockOpen.value = false
    restockQtyText.value = '1'
    restockCostText.value = ''
    toast.show(t.value.partSheet.restockedToast(p.name))
    emit('changed')
    if (!isQueued(res)) void loadHistory()
  } catch (e) {
    error.value = errorMessage(e, t.value.partSheet.countFailed)
  } finally {
    busy.value = false
  }
}

async function save() {
  if (busy.value) return
  error.value = ''
  const n = name.value.trim()
  const typed = unit.value.trim()
  const u = typed === pcsWord() ? 'pcs' : typed
  if (!n) return void (error.value = t.value.partSheet.needName)
  if (!u) return void (error.value = t.value.partSheet.needUnit)
  let min: number | null = null
  if (minText.value.trim()) {
    min = hundredths(minText.value)
    if (min === null || min < 0) return void (error.value = t.value.partSheet.minNumber)
  }
  let start = 0
  if (isNew.value && startText.value.trim()) {
    const s = hundredths(startText.value)
    if (s === null || s < 0) return void (error.value = t.value.partSheet.startNumber)
    start = s
  }
  const removed = (props.part?.photos ?? []).filter((p) => !keptPhotos.value.some((k) => k.id === p.id))
  const hasPhotoChanges = removed.length > 0 || newPhotos.value.length > 0
  if (hasPhotoChanges && !online.value) {
    error.value = t.value.errors.offline
    return
  }

  busy.value = true
  try {
    const common = { name: n, unit: u, minHundredths: min, notes: notes.value.trim() || null, bikeId: bikeId.value || null, itemIds: itemIds.value }
    const existingId = props.part?.id ?? createdId
    if (!hasPhotoChanges && !existingId) {
      const res = await mutate('/api/parts', { ...common, ...(start > 0 ? { qtyHundredths: start, startClientId } : {}) }, { queue: true })
      open.value = false
      toast.show(isQueued(res) ? t.value.partSheet.savedHere(n) : t.value.partSheet.saved(n))
      emit('changed')
      return
    }
    if (!hasPhotoChanges && existingId && props.part) {
      const res = await mutate(`/api/parts/${existingId}`, common, { method: 'PATCH', queue: true })
      open.value = false
      toast.show(isQueued(res) ? t.value.partSheet.savedHere(n) : t.value.partSheet.saved(n))
      emit('changed')
      return
    }

    const saved = existingId
      ? await mutate<ShelfPart>(`/api/parts/${existingId}`, common, { method: 'PATCH' })
      : await mutate<ShelfPart>('/api/parts', { clientId, ...common, ...(start > 0 ? { qtyHundredths: start, startClientId } : {}) })
    createdId = saved.id

    for (const p of removed) {
      await mutate(`/api/parts/${saved.id}/photos/${p.id}`, {}, { method: 'DELETE' })
    }
    while (newPhotos.value.length) {
      const p = newPhotos.value[0]!
      const form = new FormData()
      form.append('clientId', p.clientId)
      form.append('file', p.blob, 'photo.jpg')
      await mutate(`/api/parts/${saved.id}/photos`, form)
      URL.revokeObjectURL(p.url)
      newPhotos.value.shift()
    }

    open.value = false
    toast.show(t.value.partSheet.saved(n))
    emit('changed')
  } catch (e) {
    error.value = errorMessage(e, t.value.partSheet.failed)
  } finally {
    busy.value = false
  }
}

async function remove() {
  if (!props.part || busy.value) return
  busy.value = true
  try {
    await mutate(`/api/parts/${props.part.id}`, {}, { method: 'DELETE' })
    open.value = false
    toast.show(t.value.partSheet.deleted(props.part.name))
    emit('changed')
  } catch (e) {
    error.value = errorMessage(e, t.value.partSheet.deleteFailed)
  } finally {
    busy.value = false
    confirmDelete.value = false
  }
}

const kindLabel = (h: History) => {
  const p = t.value.partSheet
  return h.kind === 'used' || h.kind === 'service' ? (h.garageName ? p.usedAt(h.garageName) : p.kinds.used!) : (p.kinds[h.kind] ?? h.kind)
}
/** Counts shown with the stored unit ('pcs' shows none). */
const storedUnit = computed(() => (unit.value.trim() === pcsWord() ? 'pcs' : unit.value))
const field = 'mt-1 block w-full rounded-xl bg-bg px-3 py-3 text-base normal-case text-white outline-none focus:ring-2 focus:ring-accent'
const lbl = 'block text-[11px] uppercase tracking-wider text-muted'
</script>

<template>
  <Sheet v-model:open="open" :title="isNew ? t.partSheet.add : t.partSheet.part" testid="part-sheet">
    <form @submit.prevent="save" @input="error = ''">
      <div v-if="isNew" class="mb-3">
        <button
          type="button"
          :disabled="scanning || busy"
          class="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-accent/50 bg-accent/10 px-3 py-2.5 text-sm font-semibold text-accent-text hover:border-accent disabled:opacity-60"
          data-testid="part-scan-btn"
          @click="scanPicker?.click()"
        >
          <span v-if="scanning" class="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />
          <Icon v-else name="camera" :size="18" />
          <span>{{ scanning ? t.partSheet.scanning : t.partSheet.scanFromPhoto }}</span>
        </button>
        <input
          ref="scanPicker"
          type="file"
          accept="image/jpeg,image/png,image/*"
          capture="environment"
          class="sr-only"
          tabindex="-1"
          aria-hidden="true"
          data-testid="part-scan-input"
          @change="onScanPick"
        >
        <p v-if="scanMatchName" class="mt-2 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-xs text-warn-text" data-testid="part-scan-match-hint">
          {{ t.partSheet.scanMatchedHint(scanMatchName) }}
        </p>
      </div>

      <label :class="lbl">
        {{ t.partSheet.name }}
        <input v-model="name" maxlength="80" autocomplete="off" data-testid="part-name" :class="field">
      </label>

      <div v-if="!isNew" class="mt-3 flex items-center justify-between rounded-xl bg-bg p-1.5" data-testid="part-counter">
        <button type="button" class="size-12 rounded-lg bg-surface text-2xl font-bold text-white disabled:opacity-50" :aria-label="t.partSheet.oneLess" :disabled="busy" data-testid="part-minus" @click="move(-100)">−</button>
        <div class="text-center">
          <div class="text-2xl font-bold" :class="count <= 0 ? 'text-muted' : minHundredths !== null && count < minHundredths ? 'text-danger-text' : 'text-white'" data-testid="part-count">{{ fmtQty(count, storedUnit) }}</div>
          <div class="text-[11px] uppercase tracking-wider text-muted">{{ t.partSheet.onShelf }}</div>
        </div>
        <button type="button" class="size-12 rounded-lg bg-surface text-2xl font-bold text-white disabled:opacity-50" :aria-label="t.partSheet.oneMore" :disabled="busy" data-testid="part-plus" @click="move(100)">+</button>
      </div>

      <div v-if="!isNew" class="mt-2">
        <Transition
          mode="out-in"
          enter-active-class="transition-all duration-200 ease-out"
          enter-from-class="-translate-y-1 opacity-0"
          enter-to-class="translate-y-0 opacity-100"
          leave-active-class="transition-all duration-150 ease-in"
          leave-from-class="translate-y-0 opacity-100"
          leave-to-class="-translate-y-1 opacity-0"
        >
          <button
            v-if="!restockOpen"
            type="button"
            class="w-full rounded-xl border border-dashed border-white/15 py-2.5 text-xs font-semibold text-accent-text hover:border-accent"
            data-testid="part-restock-open"
            @click="restockOpen = true"
          >
            {{ t.partSheet.restockBtn }}
          </button>
          <div v-else class="rounded-xl border border-white/10 bg-bg p-3" data-testid="part-restock-panel">
            <div class="grid grid-cols-2 gap-2.5">
              <label :class="lbl">
                {{ t.partSheet.restockQty }}
                <input v-model="restockQtyText" inputmode="decimal" autocomplete="off" data-testid="part-restock-qty" class="mt-1 block w-full rounded-lg bg-surface px-2.5 py-2 text-sm text-white outline-none focus:ring-2 focus:ring-accent">
              </label>
              <label :class="lbl">
                {{ t.partSheet.restockCost }}
                <input v-model="restockCostText" inputmode="decimal" autocomplete="off" :placeholder="t.partSheet.restockCostPh" data-testid="part-restock-cost" class="mt-1 block w-full rounded-lg bg-surface px-2.5 py-2 text-sm text-white outline-none focus:ring-2 focus:ring-accent">
              </label>
            </div>
            <div class="mt-2.5 flex gap-2">
              <button
                type="button"
                :disabled="busy"
                class="min-h-11 flex-1 rounded-lg bg-accent py-2 text-xs font-bold text-on-accent disabled:opacity-60"
                data-testid="part-restock-save"
                @click="restock"
              >
                {{ t.partSheet.restockSave }}
              </button>
              <button
                type="button"
                class="min-h-11 rounded-lg border border-white/15 px-3 py-2 text-xs text-muted"
                data-testid="part-restock-cancel"
                @click="restockOpen = false"
              >
                {{ t.partSheet.restockCancel }}
              </button>
            </div>
          </div>
        </Transition>
      </div>

      <div class="mt-3 grid grid-cols-2 gap-2.5">
        <label v-if="isNew" :class="lbl">
          {{ t.partSheet.howMany }}
          <input v-model="startText" inputmode="decimal" autocomplete="off" data-testid="part-start" :class="field">
        </label>
        <label :class="lbl">
          {{ t.partSheet.unit }}
          <input v-model="unit" maxlength="12" autocomplete="off" data-testid="part-unit" :class="field">
        </label>
        <label :class="lbl">
          {{ t.partSheet.keepAtLeast }}
          <input v-model="minText" inputmode="decimal" autocomplete="off" :placeholder="t.common.optional" data-testid="part-min" :class="field">
        </label>
      </div>

      <label class="mt-3 block" :class="lbl">
        {{ t.partSheet.bike }}
        <select v-model="bikeId" data-testid="part-bike" :class="field">
          <option value="">{{ t.partSheet.anyBike }}</option>
          <option v-for="b in props.bikes" :key="b.id" :value="b.id">{{ b.name }}</option>
        </select>
      </label>

      <div v-if="choices.length" class="mt-3">
        <div :class="lbl">{{ t.partSheet.fits }}</div>
        <div class="mt-1.5 flex flex-wrap gap-1.5" data-testid="part-items">
          <button
            v-for="c in choices"
            :key="c.id"
            type="button"
            class="min-h-11 rounded-full px-3 text-sm"
            :class="itemIds.includes(c.id) ? 'bg-accent/20 text-accent-text' : 'border border-white/15 text-muted'"
            :aria-pressed="itemIds.includes(c.id)"
            data-testid="part-item"
            @click="toggle(c.id)"
          >
            {{ c.name }}<template v-if="multiBike"> · {{ c.bike }}</template>
          </button>
        </div>
      </div>

      <label class="mt-3 block" :class="lbl">
        {{ t.common.notes }}
        <textarea v-model="notes" rows="2" maxlength="500" data-testid="part-notes" :class="field" />
      </label>

      <div class="mt-4">
        <p :class="lbl">{{ t.partSheet.photos }} <span class="normal-case tracking-normal">{{ t.partSheet.upTo(MAX_PHOTOS) }}</span></p>
        <div class="mt-2 grid grid-cols-3 gap-2">
          <div v-for="p in keptPhotos" :key="p.id" class="relative aspect-square overflow-hidden rounded-xl bg-bg" data-testid="part-photo">
            <button type="button" class="size-full" :aria-label="t.partSheet.openPhoto" @click="viewingPhoto = partPhotoUrl(props.part!.id, p.id)">
              <img :src="partPhotoUrl(props.part!.id, p.id)" alt="" class="size-full object-cover">
            </button>
            <button
              type="button"
              class="absolute right-1 top-1 flex size-8 items-center justify-center rounded-full bg-black/70 text-lg font-bold leading-none text-white"
              :aria-label="t.partSheet.removePhoto"
              data-testid="part-photo-remove"
              @click="keptPhotos = keptPhotos.filter((x) => x.id !== p.id)"
            >
              ×
            </button>
          </div>
          <div v-for="p in newPhotos" :key="p.key" class="relative aspect-square overflow-hidden rounded-xl bg-bg" data-testid="part-photo-new">
            <button type="button" class="size-full" :aria-label="t.partSheet.openPhoto" @click="viewingPhoto = p.url">
              <img :src="p.url" alt="" class="size-full object-cover">
            </button>
            <button
              type="button"
              class="absolute right-1 top-1 flex size-8 items-center justify-center rounded-full bg-black/70 text-lg font-bold leading-none text-white"
              :aria-label="t.partSheet.removePhoto"
              data-testid="part-photo-new-remove"
              @click="removeNewPhoto(p.key)"
            >
              ×
            </button>
          </div>
          <button
            v-if="photoCount < MAX_PHOTOS"
            type="button"
            class="flex aspect-square flex-col items-center justify-center rounded-xl border border-dashed border-white/20 text-sm text-muted hover:border-accent hover:text-text"
            data-testid="part-add-photo"
            @click="photoPicker?.click()"
          >
            <span class="text-2xl leading-none">+</span>{{ t.partSheet.photo }}
          </button>
        </div>
        <input
          ref="photoPicker"
          type="file"
          accept="image/jpeg,image/png,image/*"
          multiple
          class="sr-only"
          tabindex="-1"
          aria-hidden="true"
          data-testid="part-photo-input"
          @change="onPhotoPick"
        >
      </div>

      <p v-if="error" role="alert" class="mt-3 text-sm text-danger-text" data-testid="part-error">{{ error }}</p>
      <button v-if="!restockOpen" type="submit" :disabled="busy" class="mt-4 w-full rounded-xl bg-accent py-3.5 text-base font-bold text-on-accent disabled:opacity-60" data-testid="part-save">{{ busy ? t.common.saving : t.common.save }}</button>
    </form>

    <section v-if="!isNew" class="mt-5">
      <h3 class="text-[11px] uppercase tracking-wider text-muted">{{ t.partSheet.history }}</h3>
      <ul v-if="history.length" class="mt-1.5 divide-y divide-white/5" data-testid="part-history">
        <li v-for="h in history" :key="h.id" class="flex min-h-11 items-center justify-between gap-3 py-2 text-sm">
          <span class="min-w-0">
            <span class="block truncate text-white">{{ kindLabel(h) }}<template v-if="h.unitCents !== null">{{ t.partSheet.each(money(h.unitCents)) }}</template></span>
            <span class="block truncate text-xs text-muted">{{ date(h.at) }}<template v-if="h.note"> · {{ h.note }}</template></span>
          </span>
          <span class="shrink-0 font-semibold" :class="h.qtyHundredths < 0 ? 'text-muted' : 'text-ok-text'">{{ h.qtyHundredths > 0 ? '+' : '' }}{{ fmtQty(h.qtyHundredths, storedUnit) }}</span>
        </li>
      </ul>
      <p v-else class="mt-1.5 text-sm text-muted">{{ t.partSheet.noMovements }}</p>

      <div class="mt-5">
        <button v-if="!confirmDelete" type="button" class="min-h-11 w-full rounded-xl border border-danger/40 text-sm font-semibold text-danger-text" data-testid="part-delete" @click="confirmDelete = true">{{ t.partSheet.deletePart }}</button>
        <div v-else class="rounded-xl bg-bg p-3" data-testid="part-delete-confirm">
          <p class="text-sm text-white">{{ keptPhotos.length ? t.partSheet.deleteAskPhotos(props.part?.name ?? '') : t.partSheet.deleteAsk(props.part?.name ?? '') }}</p>
          <div class="mt-2.5 grid grid-cols-2 gap-2">
            <button type="button" class="min-h-11 rounded-lg border border-white/15 text-sm" @click="confirmDelete = false">{{ t.partSheet.keepIt }}</button>
            <button type="button" :disabled="busy" class="min-h-11 rounded-lg bg-danger text-sm font-bold text-on-danger disabled:opacity-60" data-testid="part-delete-yes" @click="remove">{{ t.common.delete }}</button>
          </div>
        </div>
      </div>
    </section>

    <Teleport to="body">
      <div
        v-if="viewingPhoto"
        class="fixed inset-0 z-[60] flex items-center justify-center bg-black/90 p-2"
        role="dialog"
        :aria-label="t.partSheet.photo"
        data-testid="part-photo-viewer"
        @click="viewingPhoto = null"
      >
        <img :src="viewingPhoto" alt="" class="max-h-full max-w-full object-contain">
        <button type="button" class="absolute right-2 top-[calc(0.5rem+env(safe-area-inset-top))] size-11 rounded-full bg-black/60 text-2xl text-white" :aria-label="t.partSheet.closePhoto" @click.stop="viewingPhoto = null">×</button>
      </div>
    </Teleport>
  </Sheet>
</template>
