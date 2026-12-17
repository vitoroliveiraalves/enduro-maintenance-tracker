import { createError } from 'h3'
import type { ScanCfg } from './reading-scan'

export const MAX_SCAN_PHOTOS = 5
export const MAX_SCANNED_ITEMS = 20
const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions'
const TIMEOUT_MS = 45_000
const MOCK_FAIL = Buffer.from('MOCK-FAIL')

export type ScannedPartItem = {
  name: string
  qtyHundredths: number
  unit: string
  notes: string | null
  matchedPartId: string | null
  bikeId: string | null
  photoIndex: number
  confidence: 'high' | 'medium' | 'low'
}

export type PartScanResult = {
  readable: boolean
  items: ScannedPartItem[]
}

export type ScanContextBike = {
  id: string
  name: string
  make: string
  model: string
  year: number
  stroke: string
  vehicleType: string
}

export type ScanContextPart = {
  id: string
  name: string
  unit: string
  qtyHundredths: number
  bikeId: string | null
}

export type ScanContext = {
  mode: 'single' | 'multi'
  requestedBikeId: string | null
  bikes: ScanContextBike[]
  existingParts: ScanContextPart[]
}

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['readable', 'items'],
  properties: {
    readable: {
      type: 'boolean',
      description: 'false if the photo is blurred, dark, or shows no spare parts, fluids, or consumables.',
    },
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'qty', 'unit', 'notes', 'matchedPartId', 'bikeId', 'photoIndex', 'confidence'],
        properties: {
          name: {
            type: 'string',
            description: 'Concise spare part or consumable name including brand/spec/part number if visible, e.g. "NGK BR8ES Spark Plug" or "Motorex Cross Power 2T".',
          },
          qty: {
            type: 'number',
            description: 'Quantity visible (e.g. 2 for two spark plugs, 4 for a 4L oil jug or four 1L bottles, 1 for a single bottle/filter). Must be > 0.',
          },
          unit: {
            type: 'string',
            description: 'Unit of measure: "pcs" for countable items/filters/plugs/gaskets/kits, "L" for litres of oil/coolant/fluid, "ml" for small volumes, "m" for hose/cable.',
          },
          notes: {
            type: ['string', 'null'],
            description: 'Optional part number, viscosity, size, fitment note, or packaging detail printed on the item.',
          },
          matchedPartId: {
            type: ['string', 'null'],
            description: 'Exact ID from the existing shelf parts list if this clearly matches an existing part, otherwise null.',
          },
          bikeId: {
            type: ['string', 'null'],
            description: 'Exact ID from the vehicles list if packaging/fitment clearly matches one vehicle or a default vehicle was specified, otherwise null.',
          },
          photoIndex: {
            type: 'integer',
            description: '0-based index of the photo that best shows this item.',
          },
          confidence: {
            type: 'string',
            enum: ['high', 'medium', 'low'],
          },
        },
      },
    },
  },
} as const

const PCS_ALIASES = new Set(['pc', 'pcs', 'piece', 'pieces', 'unit', 'units', 'un', 'un.', 'ea', 'each', 'pç', 'pçs'])

function normalizeUnit(raw: unknown): string {
  if (typeof raw !== 'string') return 'pcs'
  const trimmed = raw.trim()
  if (!trimmed) return 'pcs'
  if (PCS_ALIASES.has(trimmed.toLowerCase())) return 'pcs'
  return trimmed.slice(0, 12)
}

function buildPrompt(ctx: ScanContext, imageCount: number): string {
  const bikesText = ctx.bikes.length
    ? ctx.bikes.map((b) => `- ${b.id}: ${b.name} (${b.make} ${b.model} ${b.year}, ${b.stroke}, ${b.vehicleType})`).join('\n')
    : '(none)'
  const partsText = ctx.existingParts.length
    ? ctx.existingParts.slice(0, 120).map((p) => `- ${p.id}: ${p.name} (${p.qtyHundredths / 100} ${p.unit})`).join('\n')
    : '(none)'

  return [
    'You identify motorcycle and automotive spare parts, fluids, filters, consumables, and tools from garage photos.',
    `Photos provided: ${imageCount} (indexed 0 to ${imageCount - 1}).`,
    ctx.mode === 'single'
      ? 'Mode: SINGLE — return only the single primary spare part or consumable shown.'
      : `Mode: MULTI — return each distinct spare part or consumable visible across the photos (up to ${MAX_SCANNED_ITEMS}).`,
    ctx.requestedBikeId ? `Default vehicle ID selected by user: ${ctx.requestedBikeId}` : null,
    'User vehicles:',
    bikesText,
    'Existing shelf parts (set matchedPartId to the exact ID if a visible item is clearly the same part):',
    partsText,
    'Rules:',
    '- Include brand, model, or part code in "name" when legible (e.g. "Hiflofiltro HF155 Oil Filter", "Motorex 10W-50", "NGK BR8ES").',
    '- Put secondary packaging details (viscosity, OEM/part number, dimensions, fitment) in "notes".',
    '- Count quantities accurately (e.g. 2 boxes = qty 2, unit "pcs"; two 1 L bottles = qty 2, unit "L"; one 4 L jug = qty 4, unit "L").',
    '- Use "pcs" for countable parts. Never invent items that are not in the photos.',
    '- Set "photoIndex" to the 0-based photo index that best shows that item.',
    '- Only use an ID from the lists above for matchedPartId or bikeId; otherwise use null.',
    '- If the photos are unreadable, blurry, or show no spare parts/consumables, set readable = false and items = [].',
  ]
    .filter(Boolean)
    .join('\n')
}

/** Validate and clamp model JSON output against owned IDs and schema limits. */
export function parsePartScan(raw: unknown, ctx: ScanContext, imageCount: number): PartScanResult {
  if (!raw || typeof raw !== 'object') return { readable: false, items: [] }
  const o = raw as Record<string, unknown>
  if (o.readable === false || !Array.isArray(o.items)) return { readable: false, items: [] }

  const ownedBikes = new Set(ctx.bikes.map((b) => b.id))
  const ownedParts = new Set(ctx.existingParts.map((p) => p.id))
  const maxIndex = Math.max(0, imageCount - 1)
  const items: ScannedPartItem[] = []

  for (const entry of o.items) {
    if (items.length >= MAX_SCANNED_ITEMS) break
    if (!entry || typeof entry !== 'object') continue
    const e = entry as Record<string, unknown>
    const rawName = typeof e.name === 'string' ? e.name.trim().slice(0, 80) : ''
    if (!rawName) continue

    const rawQty = typeof e.qty === 'number' && Number.isFinite(e.qty) && e.qty > 0 && e.qty <= 10_000 ? e.qty : 1
    const qtyHundredths = Math.max(1, Math.min(1_000_000, Math.round(rawQty * 100)))
    const unit = normalizeUnit(e.unit)
    const rawNotes = typeof e.notes === 'string' && e.notes.trim() ? e.notes.trim().slice(0, 500) : null
    const matchedPartId = typeof e.matchedPartId === 'string' && ownedParts.has(e.matchedPartId) ? e.matchedPartId : null
    const modelBikeId = typeof e.bikeId === 'string' && ownedBikes.has(e.bikeId) ? e.bikeId : null
    const requestedBike = ctx.requestedBikeId && ownedBikes.has(ctx.requestedBikeId) ? ctx.requestedBikeId : null
    const bikeId = modelBikeId ?? requestedBike
    const rawIdx = typeof e.photoIndex === 'number' && Number.isFinite(e.photoIndex) ? Math.trunc(e.photoIndex) : 0
    const photoIndex = Math.max(0, Math.min(maxIndex, rawIdx))
    const confidence = e.confidence === 'high' || e.confidence === 'medium' || e.confidence === 'low' ? e.confidence : 'medium'

    items.push({
      name: rawName,
      qtyHundredths,
      unit,
      notes: rawNotes,
      matchedPartId,
      bikeId,
      photoIndex,
      confidence,
    })
  }

  return { readable: items.length > 0, items }
}

function mockPartScan(images: Array<{ mime: string; data: Buffer }>, ctx: ScanContext): PartScanResult {
  if (images.some((img) => img.data.includes(MOCK_FAIL))) {
    return { readable: false, items: [] }
  }
  const fallbackBikeId = ctx.requestedBikeId ?? ctx.bikes[0]?.id ?? null
  if (ctx.mode === 'single') {
    return {
      readable: true,
      items: [
        {
          name: 'NGK BR8ES Spark Plug',
          qtyHundredths: 200,
          unit: 'pcs',
          notes: 'Part #5422 · 2T plug',
          matchedPartId: null,
          bikeId: fallbackBikeId,
          photoIndex: 0,
          confidence: 'high',
        },
      ],
    }
  }

  const matched = ctx.existingParts.find((p) => /filter|filtro|oil|óleo|plug|vela/i.test(p.name))
  const first: ScannedPartItem = matched
    ? {
        name: matched.name,
        qtyHundredths: 200,
        unit: matched.unit,
        notes: 'Scanned from photo',
        matchedPartId: matched.id,
        bikeId: matched.bikeId ?? fallbackBikeId,
        photoIndex: 0,
        confidence: 'high',
      }
    : {
        name: 'Twin Air Filter',
        qtyHundredths: 200,
        unit: 'pcs',
        notes: 'Pre-oiled dual-stage foam',
        matchedPartId: null,
        bikeId: fallbackBikeId,
        photoIndex: 0,
        confidence: 'high',
      }

  const second: ScannedPartItem = {
    name: 'Motorex Cross Power 2T',
    qtyHundredths: 100,
    unit: 'L',
    notes: 'Fully synthetic 2T oil',
    matchedPartId: null,
    bikeId: fallbackBikeId,
    photoIndex: images.length > 1 ? 1 : 0,
    confidence: 'high',
  }

  return { readable: true, items: [first, second] }
}

export async function scanPartsFromPhotos(
  images: Array<{ mime: string; data: Buffer }>,
  ctx: ScanContext,
  cfg: ScanCfg,
  fetchImpl: typeof fetch = fetch,
): Promise<PartScanResult> {
  if (cfg.reader === 'mock-fail') return { readable: false, items: [] }
  if (cfg.reader === 'mock' || !cfg.apiKey) {
    return mockPartScan(images, ctx)
  }

  const content: unknown[] = images.map((img) => ({
    type: 'image_url',
    image_url: { url: `data:${img.mime};base64,${img.data.toString('base64')}` },
  }))
  content.push({ type: 'text', text: buildPrompt(ctx, images.length) })

  const body = {
    model: cfg.model,
    messages: [{ role: 'user', content }],
    response_format: { type: 'json_schema', json_schema: { name: 'stock_parts_scan', strict: true, schema: SCHEMA } },
    provider: { require_parameters: true },
    temperature: 0,
  }

  let res: Response
  try {
    res = await fetchImpl(OPENROUTER_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.apiKey}`, 'Content-Type': 'application/json', 'X-Title': 'Dirt Garage' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch {
    throw createError({ statusCode: 502, statusMessage: "Photo scanning couldn't be processed — try again." })
  }

  if (!res.ok) throw createError({ statusCode: 502, statusMessage: "Photo scanning couldn't be processed — try again." })

  let parsed: unknown
  try {
    const json = await res.json()
    const rawContent = json?.choices?.[0]?.message?.content
    parsed = typeof rawContent === 'string' ? JSON.parse(rawContent) : null
  } catch {
    throw createError({ statusCode: 502, statusMessage: "Photo scanning couldn't be processed — try again." })
  }

  return parsePartScan(parsed, ctx, images.length)
}
