# Dirt Garage

(Repo, package, Docker image, Dexie db and storage keys keep the old `enduro` names on purpose: renaming them would drop riders' offline data and settings.)

Nuxt 4 SPA (`ssr: false`) PWA for enduro bike maintenance and costs. Postgres + drizzle + better-auth on the Nitro server.

## Ports
- Web dev: **3010** (`pnpm dev`); E2E production build: **3210**
- Postgres: **5433** (`docker compose up -d`, container `enduro-postgres`, db/user/password `enduro`)
- 3000, 3001, 3002 and 5432 belong to other local projects.

## Validation loop (non-negotiable, every task)
1. `pnpm test` (Vitest) green
2. `pnpm check` (typecheck + lint) green
3. Playwright e2e under `tests/e2e/` for any UI, phone project 380x780: `pnpm e2e`
4. Browser-validate the screen at 380x780; screenshots are opt-in: add a test to `tests/e2e/screenshots.spec.ts` (skipped unless `SCREENSHOTS=1`), run `SCREENSHOTS=1 pnpm e2e:run tests/e2e/screenshots.spec.ts`, look at the PNG in `tests/e2e/__screenshots__/` and commit it. No other spec writes screenshots.

Loop fix and rerun until all pass; if one is N/A, say why in the commit body.

How to do each step well: the [verify](.claude/skills/verify/SKILL.md) skill.

## Workflow
- New feature: the [feature](.claude/skills/feature/SKILL.md) skill (spec in `docs/superpowers/specs/`, explicit yes, then build). Habits and gotchas: `docs/team/conventions.md`; add lasting ones there.
- `/team` (only a person starts it) runs the agent team from priorities to `main`: `docs/team/agent-team.md`, roles in `.claude/agents/`. Its rounds wait for a yes before pushing.
- While other agents or worktrees are running, run tests through `scripts/e2e-queue.sh` (`--unit`, `--open`, `--no-build`): runs share port 3210 and the test databases.

## Code rules
- **API calls from UI code go through `useApi()`** (`app/composables/useApi.ts`): `get(url)` (network first, cached screens fall back to the last synced copy after 4 s) and `mutate(url, body, opts)`. Never `$fetch` from pages/components. Writes are online-only by default; queueing in the offline outbox is opt-in with `{ queue: true }`, and only for readings, services, expenses, reminders, bike/item create/patch, shelf parts (create, patch, movements) and shopping entries (create, patch).
- **Server input validation uses `server/utils/validate.ts`** (`day`, `timestamp`, `uuid`, `int` and their `is*` forms). Bad input is a 400 (bad id in the path: 404), never a 500; `tests/e2e/bad-input.spec.ts` covers every route — add new routes to it.
- **Env**: every variable is listed with a comment in `.env.example` (placeholders only). Never read or create a real `.env`. Deploy notes in `README.md`.

## Global constraints
- A bike counts hours & km, km only or hours only (`bikes.meters`, helpers in `shared/utils/meters.ts`); show and ask only counted meters. Uncounted values on writes are ignored (stored null), never a 400.
- UI in English and European Portuguese (pt-PT, never Brazilian: telemóvel, mota, fatura, palavra-passe). Default = phone language (any `pt-*` → pt), changeable per device in Settings (`enduro.locale`: auto/en/pt). Every visible word lives in `app/i18n/en.ts` + `app/i18n/pt.ts` (typed, a unit test checks pt covers every key); read it via `useI18n().t` in components, `msgs()` in plain TS. The API stays English: show server messages through `serverText()`, seeded categories through `categoryLabel()`, template item names through `itemLabel()` (`app/lib/server-text.ts`). Push texts use the subscription's `locale` column.
- Money = integer cents EUR, shown `1.234,56 €` via `useFormatters().money()` in both languages; hours = integer tenths, shown `142.5 h` (pt: `142,5 h`); km integer, shown with thin-space thousands (`3 812 km`).
- Numeric inputs accept `142.5` and `142,5` (`parseDecimal`).
- Two looks, picked per device in Settings (`app/lib/theme.ts`, `html[data-theme]`): Old-school tricolor (default, red/white/blue) and Stamped Steel (black and white). Colours are tokens in `app/assets/css/main.css` (`bg`, `surface`, `accent`, `danger`, `warn`, `ok`, `text`, `muted`, `on-accent`/`on-danger`/`on-warn` for text on fills, `*-text` for state labels); use the tokens, never hex in components. Fonts self-hosted: Archivo (wide, heavy uppercase headings) and IBM Plex Mono (`font-tag`, numbers and small labels). Square corners. Line icons via `<Icon>`, no emoji.
- Open registration (email + password at `/register`, better-auth IP rate limit on) with a short privacy note; categories seeded on sign-up via `databaseHooks.user.create.after`. `pnpm user:create <email> <password>` for tests/seeding.
- Invoice reads capped at 30/user/day (`NUXT_INVOICE_DAILY_CAP`) -> 429 "Daily invoice reading limit reached — you can still add the lines yourself."
- Voice notes (`POST /api/voice`, never writes): WAV ≤ 2.5 MB / 62 s or a transcript; caps `NUXT_VOICE_DAILY_CAP` 60/user/day, `NUXT_VOICE_GLOBAL_DAILY_CAP` 600/day, 20/user/10 min (counted after input validation) -> 429 "Daily voice limit reached — you can still use the app as usual." Proposals carry owned ids only; the rider saves cards through the existing routes. Offline notes wait in Dexie `pendingVoice`. `NUXT_VOICE_READER=mock` in e2e.
- Invoice uploads: 30/user/24 h and at most 20 unconfirmed per user -> 429 (`server/utils/documents.ts`).
- Every API row is scoped by `userId` through `server/utils/owned.ts`; never query bikes/items/expenses without it.
- Invoice reading: QR first (Portaria 195/2020), AI only for lines; photos downscaled to 2400 px longest side, JPEG 0.85; <= 5 photos or one PDF <= 10 MB; never save without rider confirmation; image always kept; rate limit 60 reads/user/10 min. Env: `NUXT_OPENROUTER_API_KEY`, `NUXT_OPENROUTER_MODEL` (default `google/gemini-3.1-flash-lite`). No key -> calm notice, manual entry.
- Saved invoices: listed on `/invoice` (`GET /api/documents`). Change = `confirm` with `replace: true`, which undoes what the invoice made (its expenses, its service and its `bought` shelf movements) and saves again in one transaction. `DELETE /api/documents/:id` undoes the same and also removes a part one of its saves created (`parts.createdByDocumentId`, migration 0007) that nothing else touched. Discard stays for unsaved ones only.
- Port code from `~/encomentio` by copying and adapting; never import from it. Ignore `~/moto-tracker`.
- Every create POST carries a `clientId` (uuid); server upserts on `(userId, clientId)`.
- Commit and push to `origin/main` after each task without waiting to be asked; messages end with the session attribution lines.
