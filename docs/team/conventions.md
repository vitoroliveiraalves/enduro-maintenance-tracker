# Conventions

`CLAUDE.md` holds the rules. This holds the habits and gotchas behind them. Learned something the hard way? Add it here in the same commit.

## Working

- **Features** start with the [`feature`](../../.claude/skills/feature/SKILL.md) skill (spec, yes, build); every change ends with [`verify`](../../.claude/skills/verify/SKILL.md).
- **Agent team:** `/team` runs a business owner, a product owner, builders and QA agents from priorities to `main` ([design](agent-team.md)). It stops for a person at the priorities, at every spec and before the push.
- **e2e tests click the real control.** Screenshots don't prove a button works, and `goto` or `setInputFiles` reach around a dead one.
- **UI proposals are rendered HTML mocks** with the app's tokens and realistic data, screenshotted at phone and desktop size. Never ASCII sketches. Show the state *after* the main action too.

## Tests

- **One run at a time.** Every e2e run uses port 3210 and the `enduro_e2e` database, and every unit run rebuilds `enduro_test`, whichever worktree it starts from. `scripts/e2e-queue.sh` makes them wait for each other; use it when agents are working.
- **Never push a guess for a CI-only failure.** Reproduce it first. Typecheck failing only in CI: try a clean worktree, because a warm `.nuxt` hides it.
- **A run that takes far too long, with tests stuck on waits,** is usually an overloaded or sleeping machine. Check `uptime`, then retry with `--workers=1`.

## Migrations

- **Drizzle applies migrations by the journal's `when`, not by name.** If two branches each add one, the one that lands second can be skipped in production. Only one branch with a migration at a time; otherwise regenerate the second after the first lands.
