---
name: verify
description: Use whenever you modify code in Dirt Garage, before declaring the change done. Walks the validation loop from CLAUDE.md - unit tests, typecheck and lint, a Playwright e2e that exercises the change, and looking at the screen at 380x780.
---

# Verify: the Dirt Garage change protocol

One rule for every code change: **prove it works**. The loop is in `CLAUDE.md` ("Validation loop"); this is how to do each part well. Skip a part only when it can't apply, and say why in the commit body. Changes to `*.md` only are exempt.

## 1. Unit test

Any logic ships with a Vitest test under `tests/unit/`, next to the tests of its neighbours.

- Cover what types can't: `142.5` and `142,5`, zero, empty, uncounted meters, another rider's id.
- A purely presentational component doesn't need one; its e2e covers it.
- `pnpm test`. It rebuilds the shared `enduro_test` database, so never run two at once; when other agents or worktrees are active, `scripts/e2e-queue.sh --unit` waits its turn.

## 2. Typecheck and lint

`pnpm check`.

## 3. Playwright e2e

Every user-visible change has a spec in `tests/e2e/`: one file per screen or flow, not one per test.

- Exercise the change; "the page loaded" proves nothing.
- Click the real control (`getByRole(...).click()`), and reach the screen the way a rider does at least once. `goto` and `setInputFiles` hide dead links and dead buttons.
- New routes go in `bad-input.spec.ts`.
- `pnpm e2e` builds and runs everything on 3210. After test-only edits, `pnpm e2e:run <spec>`. When others may be running: `scripts/e2e-queue.sh [--no-build] [spec]`.

## 4. Look at the screen

Add a test to `tests/e2e/screenshots.spec.ts`, then:

```sh
SCREENSHOTS=1 pnpm e2e:run tests/e2e/screenshots.spec.ts -g "<test name>"
```

Open the PNG from `tests/e2e/__screenshots__/` with Read and really look: cut text, things under the bottom tabs, the state after the main action. Commit only the screenshots this change touched. If the change shows on desktop too, look at 1440×900.

## 5. Words and numbers

- Every visible word in `app/i18n/en.ts` and `app/i18n/pt.ts`. pt-PT, never Brazilian: *telemóvel*, *mota*, *fatura*, *palavra-passe*.
- Money, hours, km and dates only through `useFormatters()`.
- Colours only from the tokens; check both looks when colours change.

## Done when

- [ ] `pnpm test` and `pnpm check` are green.
- [ ] An e2e exercises the change and passes; the full `pnpm e2e` ran for UI changes, and any failure was compared with `main`.
- [ ] The screenshot was opened and looked at.
- [ ] Both languages are there.
- [ ] Anything skipped has its reason in the commit body.

If a box is unchecked, the change isn't done: say so and finish it.
