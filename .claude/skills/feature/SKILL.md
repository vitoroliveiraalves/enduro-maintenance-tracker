---
name: feature
description: Use when starting a new user-visible feature or server slice in Dirt Garage. Enforces the workflow - write a one-screen spec, get explicit approval, then build under the verify protocol with e2e and unit tests. Invoke before writing any code for a new feature.
---

# Feature: the Dirt Garage feature workflow

**Spec, approve, build, verify.** No code starts before the spec is approved.

## When this applies

Anything that adds something a rider can see or do, or a new server slice. Refactors, bugfixes, copy tweaks and dependency bumps don't need a spec: go straight to the [verify](../verify/SKILL.md) protocol.

For a whole round with separate agents for the spec, the build and the QA, a person starts [`/team`](../team/SKILL.md).

## 1. Write the spec

`docs/superpowers/specs/YYYY-MM-DD-<slug>-design.md`, one screen of reading. It is a contract, not a design essay. In this order:

```markdown
# <Name>: design

**Status: to approve (YYYY-MM-DD).**

**Why.** The rider's problem, in a sentence or two.

**Goals.** What's in: screens, routes, tables. Be specific.

**Non-goals.** Nearby things that are not in this one.

**User flow.** Numbered steps, top to bottom, with a real bike and real numbers.

**Data.** New tables or columns, or which existing ones it touches. Units: integer cents, tenths of an hour, whole km, hundredths of a part.

**Server.** One bullet per route: method, path, one-line purpose.

**Offline.** What is cached to read; which writes are online-only and which queue (the list in CLAUDE.md).

**Words.** The new texts, in English and pt-PT.

**Tests.** The e2e flows that prove it works, and the unit-test surface.

**Open questions.** Anything unresolved. Not empty = not ready for approval.
```

What isn't in the spec is out of scope. Something missing mid-build? Stop and update the spec.

## 2. Get explicit approval

Post the spec and wait for a clear yes. Until then: read code, ask questions, edit the spec. No app code, packages, schema or migrations.

After the yes, set `**Status: approved (YYYY-MM-DD).**`. A substantial change later needs a new yes.

## 3. Build

In dependency order: schema, server, composables, components, pages. Every commit leaves `pnpm check` and `pnpm test` green. Every change goes through [verify](../verify/SKILL.md).

**A feature without an e2e that walks its user flow isn't done**, even with every unit test green.

## 4. Done when

- [ ] Every goal is built and every flow under *Tests* has a passing Playwright spec.
- [ ] The verify checklist is complete.
- [ ] The spec says what was actually built.
- [ ] Committed and pushed to `main`, as CLAUDE.md says.
