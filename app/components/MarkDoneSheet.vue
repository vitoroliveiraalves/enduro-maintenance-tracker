<script setup lang="ts">
import { categoryLabel, itemLabel, serverText } from '~/lib/server-text'
import { parseCents, parseDecimal, todayLocal } from '~/lib/parse-number'
import { formatExceededMeters } from '~/lib/service-reading'
import { errorMessage } from '~/offline/outbox'
import { mergeUseLines, overdrawn } from '~/lib/parts-used'
import type { ShelfPart } from '~/lib/shelf'
import { evaluateServiceAgainstReading, type ServiceReadingCheck } from '../../shared/utils/service-reading'
import type { ItemRowJson } from '../../server/domain/item-row'
const { t } = useI18n()

type Detail = Record<string, unknown>
type Category = { id: string; name: string; kind: string }

const props = defineProps<{
  bikeId: string
  items: ItemRowJson[]
  current: { hoursTenths: number | null; km: number | null } | null
  itemId: string | null
  meters?: BikeMeters
}>()
const hasHours = computed(() => countsHours(props.meters ?? 'hours_km'))
const hasKm = computed(() => countsKm(props.meters ?? 'hours_km'))
const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{ saved: [detail: Detail, meta?: { topUp: boolean; readingUpdated: boolean }] }>()

const { get, mutate } = useApi()
const { qty: fmtQty } = useFormatters()

const at = ref(todayLocal())
const hoursText = ref('')
const kmText = ref('')
const by = ref<'diy' | 'garage'>('diy')
const garageName = ref('')
const picked = ref<string[]>([])
const costText = ref('')
const notesText = ref('')
const isTopUp = ref(false)
const topUpMlText = ref('')
const categoryId = ref('')
const categories = ref<Category[]>([])
const error = ref('')
/** The meters are above the reading on the service's day: the rider may still save. */
const readingWarn = ref('')
/** The meters are above the vehicle's latest reading: prompt the rider to update it too. */
const latestPrompt = ref<ServiceReadingCheck | null>(null)
const updateReadingAccepted = ref(false)
const hoursInput = ref<HTMLInputElement | null>(null)
const kmInput = ref<HTMLInputElement | null>(null)
const busy = ref(false)
// Parts used: the shelf (without parts still queued offline: the server does not know their ids yet),
// the rider's choice per part, and the parts added by hand with "Add from shelf".
type Use = { on: boolean; qtyText: string; anyway: boolean; clientId: string }
const shelf = ref<ShelfPart[]>([])
const use = ref<Record<string, Use>>({})
const addedIds = ref<string[]>([])
const addQuery = ref('')
const addOpen = ref(false)
const shelfLoading = ref(false)
let session = 0
// One id per "mark done" intent: a double tap or a retry can never create two services.
let clientId = crypto.randomUUID()
let readingClientId = crypto.randomUUID()

const aboveLatest = computed(() => {
  const h = hasHours.value && hoursText.value.trim() ? parseDecimal(hoursText.value) : null
  const k = hasKm.value && kmText.value.trim() ? parseDecimal(kmText.value) : null
  return evaluateServiceAgainstReading(
    props.meters ?? 'hours_km',
    {
      hoursTenths: h !== null && h >= 0 ? Math.round(h * 10) : null,
      km: k !== null && k >= 0 ? Math.round(k) : null,
    },
    props.current,
  )
})
const aboveLatestDisplay = computed(() => (aboveLatest.value.above ? formatExceededMeters(aboveLatest.value) : null))
const latestDisplay = computed(() => (latestPrompt.value ? formatExceededMeters(latestPrompt.value) : null))

function fixLatestReading() {
  const check = latestPrompt.value
  latestPrompt.value = null
  updateReadingAccepted.value = false
  nextTick(() => {
    if (check?.hoursAbove && hoursInput.value) hoursInput.value.focus()
    else if (check?.kmAbove && kmInput.value) kmInput.value.focus()
  })
}

const itemName = computed(() => itemLabel(props.items.find((i) => i.id === props.itemId)?.name ?? '') || t.value.markDone.item)
const others = computed(() => props.items.filter((i) => i.id !== props.itemId))

const doneIds = computed(() => (props.itemId ? [props.itemId, ...picked.value] : picked.value))
const linked = computed(() => shelf.value.filter((p) => p.itemIds.some((id) => doneIds.value.includes(id))))
const shownParts = computed(() => {
  const ids = new Set(linked.value.map((p) => p.id))
  return [...linked.value, ...addedIds.value.filter((id) => !ids.has(id)).map((id) => shelf.value.find((p) => p.id === id)).filter((p): p is ShelfPart => !!p)]
})
const addOptions = computed(() => {
  const shownIds = new Set(shownParts.value.map((p) => p.id))
  return shelf.value.filter((p) => !shownIds.has(p.id) && matches(addQuery.value, p.name, p.bikeName)).slice(0, 6)
})
const wanted = (p: ShelfPart): number | null => {
  const u = use.value[p.id]
  const n = u ? parseDecimal(u.qtyText) : null
  return n !== null && n > 0 ? Math.round(n * 100) : null
}
const short = (p: ShelfPart) => {
  const u = use.value[p.id]
  const w = wanted(p)
  return !!u?.on && w !== null && w > p.qtyHundredths
}

// Parts linked to what is being marked done start ticked with 1 (when there is some on the shelf).
watch(linked, (list) => {
  for (const p of list) {
    if (!use.value[p.id]) use.value[p.id] = { on: p.qtyHundredths > 0, qtyText: '1', anyway: false, clientId: crypto.randomUUID() }
  }
})
function addPart(p: ShelfPart) {
  use.value[p.id] = { on: true, qtyText: '1', anyway: false, clientId: crypto.randomUUID() }
  addedIds.value.push(p.id)
  addQuery.value = ''
  addOpen.value = false
}

watch(
  open,
  async (isOpen) => {
    if (!isOpen) return
    at.value = todayLocal()
    hoursText.value = hasHours.value && props.current?.hoursTenths != null ? String(props.current.hoursTenths / 10) : ''
    kmText.value = hasKm.value && props.current?.km != null ? String(props.current.km) : ''
    by.value = 'diy'
    garageName.value = ''
    picked.value = []
    costText.value = ''
    notesText.value = ''
    isTopUp.value = false
    topUpMlText.value = ''
    error.value = ''
    readingWarn.value = ''
    latestPrompt.value = null
    updateReadingAccepted.value = false
    use.value = {}
    addedIds.value = []
    addQuery.value = ''
    addOpen.value = false
    shelf.value = []
    const mine = ++session
    shelfLoading.value = true
    get<ShelfPart[]>('/api/parts')
      .then((list) => { if (mine === session && open.value) shelf.value = list.filter((p) => !p.pending && !p.id.startsWith('pending-')) })
      .catch(() => {})
      .finally(() => { if (mine === session) shelfLoading.value = false })
    try {
      categories.value = await get<Category[]>('/api/categories')
      categoryId.value = (categories.value.find((c) => c.kind === 'maintenance') ?? categories.value[0])?.id ?? ''
    } catch {
      categories.value = []
    }
  },
  { immediate: true },
)

function syncTopUpShelfQty(mlStr: string) {
  if (!isTopUp.value) return
  const ml = parseDecimal(mlStr)
  if (ml === null || ml <= 0) return
  for (const p of shownParts.value) {
    const u = use.value[p.id]
    if (!u) continue
    const unit = p.unit.trim().toLowerCase()
    if (unit === 'l' || unit === 'litro' || unit === 'litros' || unit === 'liters') {
      u.on = p.qtyHundredths > 0
      u.qtyText = String(Math.round((ml / 1000) * 100) / 100)
      u.anyway = false
    } else if (unit === 'ml') {
      u.on = p.qtyHundredths > 0
      u.qtyText = String(Math.round(ml))
      u.anyway = false
    }
  }
}

watch(isTopUp, (topUp) => {
  if (!topUp) return
  for (const p of shownParts.value) {
    const u = use.value[p.id]
    if (u && p.unit.trim().toLowerCase() === 'pcs') u.on = false
  }
  syncTopUpShelfQty(topUpMlText.value)
})

watch(topUpMlText, syncTopUpShelfQty)

async function save(opts: { confirmAboveReading?: boolean; updateReading?: boolean } = {}) {
  if (busy.value || !props.itemId) return
  error.value = ''
  readingWarn.value = ''
  latestPrompt.value = null
  const h = hasHours.value && hoursText.value.trim() ? parseDecimal(hoursText.value) : null
  const k = hasKm.value && kmText.value.trim() ? parseDecimal(kmText.value) : null
  if ((hasHours.value && hoursText.value.trim() && (h === null || h < 0)) || (hasKm.value && kmText.value.trim() && (k === null || k < 0))) {
    return void (error.value = t.value.logRide.asNumbers(hasHours.value && hasKm.value ? 'meters' : hasHours.value ? 'hours' : 'km'))
  }
  const cents = costText.value.trim() ? parseCents(costText.value) : null
  if (costText.value.trim() && cents === null) return void (error.value = t.value.markDone.costAmount)
  if (cents !== null && !categoryId.value) return void (error.value = t.value.markDone.costCategory)
  const mlParsed = isTopUp.value && topUpMlText.value.trim() ? parseDecimal(topUpMlText.value) : null
  if (isTopUp.value && topUpMlText.value.trim() && (mlParsed === null || mlParsed <= 0 || mlParsed > 50_000)) {
    return void (error.value = t.value.markDone.topUpMlInvalid)
  }
  const topUpMl = mlParsed !== null ? Math.round(mlParsed) : null
  const lines = []
  for (const p of shownParts.value) {
    const u = use.value[p.id]
    if (!u?.on) continue
    const w = wanted(p)
    if (w === null) return void (error.value = t.value.markDone.howMuch(p.name))
    lines.push({ clientId: u.clientId, partId: p.id, qtyHundredths: w, partName: p.name })
  }
  const partsUsed = mergeUseLines(lines)
  const counts = Object.fromEntries(shownParts.value.map((p) => [p.id, p.qtyHundredths]))
  for (const id of overdrawn(partsUsed, counts)) {
    const p = shownParts.value.find((x) => x.id === id)!
    if (!use.value[id]?.anyway) return void (error.value = t.value.markDone.onlyOnShelf(fmtQty(Math.max(p.qtyHundredths, 0), p.unit), p.name))
  }
  const hoursTenths = h !== null ? Math.round(h * 10) : null
  const kmVal = k !== null ? Math.round(k) : null
  const evalLatest = evaluateServiceAgainstReading(props.meters ?? 'hours_km', { hoursTenths, km: kmVal }, props.current)
  const doUpdateReading = Boolean(opts.updateReading ?? updateReadingAccepted.value)
  if (evalLatest.above && !doUpdateReading) {
    latestPrompt.value = evalLatest
    return
  }
  if (doUpdateReading) updateReadingAccepted.value = true
  busy.value = true
  try {
    const detail = await mutate<Detail>('/api/services', {
      clientId,
      bikeId: props.bikeId,
      at: at.value,
      ...(hoursTenths !== null ? { hoursTenths } : {}),
      ...(kmVal !== null ? { km: kmVal } : {}),
      by: by.value,
      ...(by.value === 'garage' && garageName.value.trim() ? { garageName: garageName.value.trim() } : {}),
      itemIds: isTopUp.value ? [props.itemId] : [props.itemId, ...picked.value],
      ...(isTopUp.value ? { topUp: true, ...(topUpMl !== null ? { topUpMl } : {}) } : {}),
      ...(notesText.value.trim() ? { notes: notesText.value.trim() } : {}),
      ...(partsUsed.length ? { partsUsed } : {}),
      ...(cents !== null ? { expenses: [{ amountCents: cents, categoryId: categoryId.value, description: itemName.value }] } : {}),
      ...(opts.confirmAboveReading ? { confirmAboveReading: true } : {}),
      ...(doUpdateReading ? { updateReading: true, readingClientId } : {}),
    }, { queue: true })
    const savedTopUp = isTopUp.value
    const readingUpdated = doUpdateReading && evalLatest.above
    clientId = crypto.randomUUID()
    readingClientId = crypto.randomUUID()
    updateReadingAccepted.value = false
    open.value = false
    emit('saved', detail, { topUp: savedTopUp, readingUpdated })
  } catch (e) {
    const data = (e as { data?: { statusMessage?: string; data?: { warn?: string } & Partial<ServiceReadingCheck> } }).data
    if (data?.data?.warn === 'above-latest-reading' && data.data.current && data.data.next) {
      latestPrompt.value = {
        above: true,
        hoursAbove: !!data.data.hoursAbove,
        kmAbove: !!data.data.kmAbove,
        current: data.data.current,
        next: data.data.next,
        bigJump: !!data.data.bigJump,
        deltaHoursTenths: data.data.deltaHoursTenths ?? 0,
        deltaKm: data.data.deltaKm ?? 0,
      }
    } else if (data?.data?.warn === 'above-reading' && data.statusMessage) {
      readingWarn.value = serverText(data.statusMessage)
    } else {
      error.value = errorMessage(e, t.value.markDone.failed)
    }
  } finally {
    busy.value = false
  }
}

const field = 'mt-1 block w-full rounded-xl bg-bg px-3 py-3 text-base normal-case text-white outline-none focus:ring-2 focus:ring-accent'
</script>

<template>
  <Sheet v-model:open="open" :title="t.markDone.title(itemName)" testid="mark-done-sheet">
    <form @submit.prevent="save()" @input="error = ''; readingWarn = ''; latestPrompt = null; updateReadingAccepted = false" @change="error = ''; readingWarn = ''; latestPrompt = null; updateReadingAccepted = false">
      <div class="mb-3 flex gap-1.5" role="radiogroup" :aria-label="t.markDone.modeLabel">
        <button
          type="button"
          role="radio"
          :aria-checked="!isTopUp"
          data-testid="md-mode-service"
          class="flex-1 rounded-full px-2 py-2 text-sm font-semibold transition"
          :class="!isTopUp ? 'bg-accent text-on-accent' : 'bg-bg text-muted'"
          @click="isTopUp = false"
        >
          {{ t.markDone.modeService }}
        </button>
        <button
          type="button"
          role="radio"
          :aria-checked="isTopUp"
          data-testid="md-mode-topup"
          class="flex-1 rounded-full px-2 py-2 text-sm font-semibold transition"
          :class="isTopUp ? 'bg-accent text-on-accent' : 'bg-bg text-muted'"
          @click="isTopUp = true"
        >
          {{ t.markDone.modeTopUp }}
        </button>
      </div>
      <div v-if="isTopUp" class="mb-3 rounded-xl border border-track bg-bg/70 p-3 space-y-2.5">
        <p class="text-xs text-muted">{{ t.markDone.topUpHint }}</p>
        <label class="block text-[11px] uppercase tracking-wider text-muted">
          {{ t.markDone.topUpMl }}
          <input
            v-model="topUpMlText"
            inputmode="decimal"
            autocomplete="off"
            :placeholder="t.markDone.topUpMlPh"
            data-testid="md-topup-ml"
            :class="field"
          >
        </label>
        <div class="flex gap-1.5">
          <button
            v-for="preset in [250, 500, 1000]"
            :key="preset"
            type="button"
            class="flex-1 rounded-lg border border-white/10 bg-surface py-1.5 font-tag text-xs font-semibold text-text hover:border-accent transition"
            :data-testid="`md-topup-preset-${preset}`"
            @click="topUpMlText = String(preset)"
          >
            {{ preset }} ml
          </button>
        </div>
      </div>
      <label class="block text-[11px] uppercase tracking-wider text-muted">
        {{ t.common.date }}
        <input v-model="at" type="date" :max="todayLocal()" required data-testid="md-date" :class="field">
      </label>
      <div class="mt-3 flex gap-2.5">
        <label v-if="hasHours" class="flex-1 text-[11px] uppercase tracking-wider text-muted">
          {{ t.common.hours }}
          <input ref="hoursInput" v-model="hoursText" inputmode="decimal" autocomplete="off" data-testid="md-hours" :class="field">
        </label>
        <label v-if="hasKm" class="flex-1 text-[11px] uppercase tracking-wider text-muted">
          {{ t.common.km }}
          <input ref="kmInput" v-model="kmText" inputmode="decimal" autocomplete="off" data-testid="md-km" :class="field">
        </label>
      </div>
      <p v-if="aboveLatestDisplay && !latestPrompt" class="mt-1.5 text-xs text-warn-text" data-testid="md-above-latest-hint">
        {{ t.markDone.aboveLatestHint(aboveLatestDisplay.current) }}
      </p>
      <div class="mt-3 flex gap-1.5" role="radiogroup" :aria-label="t.markDone.doneBy">
        <button
          v-for="o in [{ k: 'diy', l: t.common.diy }, { k: 'garage', l: t.markDone.garage }] as const"
          :key="o.k"
          type="button"
          role="radio"
          :aria-checked="by === o.k"
          :data-testid="`md-by-${o.k}`"
          class="flex-1 rounded-full px-1 py-2 text-sm font-semibold"
          :class="by === o.k ? 'bg-accent text-on-accent' : 'bg-bg text-muted'"
          @click="by = o.k"
        >
          {{ o.l }}
        </button>
      </div>
      <label v-if="by === 'garage'" class="mt-3 block text-[11px] uppercase tracking-wider text-muted">
        {{ t.markDone.garageName }}
        <input v-model="garageName" autocomplete="off" maxlength="80" data-testid="md-garage" :class="field">
      </label>
      <fieldset v-if="others.length && !isTopUp" class="mt-3">
        <legend class="text-[11px] uppercase tracking-wider text-muted">{{ t.markDone.alsoDone }}</legend>
        <div class="mt-1 max-h-44 space-y-1 overflow-y-auto rounded-xl bg-bg p-2">
          <label v-for="i in others" :key="i.id" class="flex min-h-10 items-center gap-2.5 py-1.5 text-sm text-white">
            <input v-model="picked" type="checkbox" :value="i.id" class="h-5 w-5 shrink-0 accent-accent">
            {{ itemLabel(i.name) }}
          </label>
        </div>
      </fieldset>
      <fieldset v-if="shownParts.length || shelf.length" class="mt-3" data-testid="parts-used">
        <legend class="text-[11px] uppercase tracking-wider text-muted">{{ t.markDone.partsUsed }}</legend>
        <ul v-if="shownParts.length" class="mt-1 space-y-1 rounded-xl bg-bg p-2">
          <li v-for="p in shownParts" :key="p.id" class="text-sm text-white" data-testid="parts-used-row">
            <div class="flex items-center gap-2">
              <label class="flex min-h-11 min-w-0 flex-1 items-center gap-2">
                <input v-model="use[p.id]!.on" type="checkbox" class="h-5 w-5 shrink-0 accent-accent" :aria-label="t.markDone.used(p.name)" data-testid="parts-used-check" @change="use[p.id]!.anyway = false">
                <span class="min-w-0">
                  <span class="block truncate">{{ p.name }}</span>
                  <span class="block text-xs" :class="p.qtyHundredths <= 0 ? 'text-danger-text' : 'text-muted'">{{ t.markDone.onShelf(fmtQty(p.qtyHundredths, p.unit)) }}</span>
                </span>
              </label>
              <input
                v-if="use[p.id]?.on"
                v-model="use[p.id]!.qtyText"
                inputmode="decimal"
                autocomplete="off"
                :aria-label="t.markDone.quantity(p.name)"
                data-testid="parts-used-qty"
                class="min-h-11 w-16 shrink-0 rounded-lg bg-surface px-2 text-center text-base text-white outline-none focus:ring-2 focus:ring-accent"
                @input="use[p.id]!.anyway = false"
              >
              <span v-if="use[p.id]?.on && p.unit !== 'pcs'" class="shrink-0 text-xs text-muted">{{ p.unit }}</span>
            </div>
            <div v-if="short(p)" class="flex items-center justify-between gap-2 pb-1 pl-7 text-xs text-warn-text" data-testid="parts-short">
              <span>{{ t.markDone.moreThanShelf }}</span>
              <button
                v-if="!use[p.id]!.anyway"
                type="button"
                class="min-h-11 shrink-0 px-2 font-bold text-accent-text"
                data-testid="parts-use-anyway"
                @click="use[p.id]!.anyway = true"
              >
                {{ t.markDone.useAnyway }}
              </button>
              <span v-else class="shrink-0 px-2 text-muted">{{ t.markDone.belowZero }}</span>
            </div>
          </li>
        </ul>
        <button v-if="!addOpen && shelf.length" type="button" class="mt-1 min-h-11 text-sm font-semibold text-accent-text" data-testid="parts-add-open" @click="addOpen = true">{{ t.markDone.addFromShelf }}</button>
        <div v-if="addOpen">
          <input v-model="addQuery" type="search" autocomplete="off" :placeholder="t.markDone.searchShelf" :aria-label="t.markDone.searchShelf" data-testid="parts-add" :class="field">
          <ul class="mt-1 space-y-1">
            <li v-for="p in addOptions" :key="p.id">
              <button type="button" class="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl bg-bg px-3 text-left text-sm text-white" data-testid="parts-add-option" @click="addPart(p)">
                <span class="truncate">{{ p.name }}</span>
                <span class="shrink-0 text-xs text-muted">{{ fmtQty(p.qtyHundredths, p.unit) }}</span>
              </button>
            </li>
          </ul>
        </div>
      </fieldset>
      <div class="mt-3 flex gap-2.5">
        <label class="flex-1 text-[11px] uppercase tracking-wider text-muted">
          {{ t.markDone.cost }}
          <input v-model="costText" inputmode="decimal" autocomplete="off" :placeholder="t.markDone.costPh" data-testid="md-cost" :class="field">
        </label>
        <label class="flex-1 text-[11px] uppercase tracking-wider text-muted">
          {{ t.markDone.category }}
          <select v-model="categoryId" data-testid="md-category" :class="field">
            <option v-for="c in categories" :key="c.id" :value="c.id">{{ categoryLabel(c.name) }}</option>
          </select>
        </label>
      </div>
      <label class="mt-3 block text-[11px] uppercase tracking-wider text-muted">
        {{ t.markDone.notes }}
        <input v-model="notesText" maxlength="500" autocomplete="off" :placeholder="t.markDone.notesPh" data-testid="md-notes" :class="field">
      </label>
      <p v-if="error" role="alert" class="mt-3 text-sm text-danger-text" data-testid="md-error">{{ error }}</p>
      <div v-if="readingWarn" role="alert" class="mt-3 border border-warn/40 bg-warn/10 p-3 text-sm" data-testid="md-above-reading">
        <p class="text-warn-text">{{ readingWarn }}</p>
        <p class="mt-1 text-muted">{{ t.markDone.aboveReading }}</p>
        <button type="button" class="mt-2 bg-warn px-3 py-1.5 font-semibold text-on-warn active:scale-95" :disabled="busy" data-testid="md-force-reading" @click="save({ confirmAboveReading: true })">{{ t.markDone.saveAnyway }}</button>
      </div>
      <div v-if="latestPrompt && latestDisplay" role="alert" class="mt-3 border border-warn/40 bg-warn/10 p-3 text-sm" data-testid="md-update-reading-prompt">
        <p class="font-semibold text-warn-text">{{ t.markDone.aboveLatestTitle(latestDisplay.entered, latestDisplay.current) }}</p>
        <p class="mt-1 text-text/90">
          {{ isTopUp ? t.markDone.aboveLatestTopUpAsk(latestDisplay.next) : t.markDone.aboveLatestServiceAsk(latestDisplay.next) }}
        </p>
        <p v-if="latestPrompt.bigJump && latestDisplay.jumpParts.length" class="mt-1.5 font-semibold text-warn-text" data-testid="md-big-jump-warn">
          {{ t.markDone.aboveLatestBigJump(latestDisplay.jumpParts) }}
        </p>
        <div class="mt-3 flex gap-2">
          <button
            type="button"
            class="min-h-11 flex-1 bg-accent px-3 py-2 font-bold text-on-accent active:scale-95 disabled:opacity-60"
            :disabled="busy"
            data-testid="md-update-reading-confirm"
            @click="save({ updateReading: true })"
          >
            {{ t.markDone.updateAndSave }}
          </button>
          <button
            type="button"
            class="min-h-11 border border-text/15 bg-bg px-4 py-2 font-semibold text-text active:scale-95"
            :disabled="busy"
            data-testid="md-update-reading-fix"
            @click="fixLatestReading"
          >
            {{ t.markDone.fixIt }}
          </button>
        </div>
      </div>
      <button v-if="!latestPrompt" type="submit" :disabled="busy || shelfLoading" class="mt-4 w-full rounded-xl bg-accent py-3.5 text-base font-bold text-on-accent disabled:opacity-60" data-testid="md-save">{{ t.common.save }}</button>
    </form>
  </Sheet>
</template>
