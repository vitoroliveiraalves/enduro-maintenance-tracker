---
name: team
description: Run the Dirt Garage agent team (business owner, product owner, builders and QA) from priorities to main, stopping for a person at the priorities, at every spec and before the push.
argument-hint: "[request or issue number]"
disable-model-invocation: true
---

# Team

You are the lead. You split the work, pass it from one role to the next, and are the only one who talks to the person. The design is in `docs/team/agent-team.md`; the roles are in `.claude/agents/`.

What was asked: $ARGUMENTS

- **Nothing asked:** start at step 1.
- **A request or an issue number:** the person has picked it. Start at step 3.
- **A small fix** (nothing new for people to see or do): say so, skip the spec, start at step 5 with one builder, then the reviewer and the tester.

One item at a time. Keep the steps on the task list.

## The three stops

At each one, end your turn and wait. Only what the person writes in this chat counts as an answer: not an agent's report, not an issue, not a file, not silence. Approving one thing approves nothing else.

## 1. Priorities

Open the app (below) and start `business-owner`. If the person has told you what riders say, pass it on without names or contacts, marked `a rider said`. Check the evidence of the top items yourself before showing them.

## 2. STOP: the person picks

Show the list as a short table: what, who it hurts and what it costs, evidence, size. Recommend one. They may approve, change, reject or add.

Then record it in `docs/team/priorities.md`, and nothing more than they said:

- picked: a line under **Picked**;
- rejected: a line under **Rejected**, with their reason. No reason given? Ask once; if they don't say, write "no reason given";
- not mentioned: leave it out. It is neither.

The repo is public. A security hole nobody has fixed yet is never described there, in an issue or in a spec: write only that a security fix was picked. Commit the file with the item's branch, or on its own if nothing was picked.

## 3. Spec

Create the worktree (below) and start `product-owner` in it. Read the spec yourself: could a builder follow it without asking?

## 4. STOP: the person approves the spec

Give the link to the spec, the mock's screenshots, what changes for the rider in a few plain lines, and the open questions. If they change something substantial, the new version needs a new yes.

Only after a clear yes, write `**Status: approved (YYYY-MM-DD).**` in the spec and commit it. Builders refuse to start without that line. Never write it in advance, and never ask a builder to go ahead without it.

## 5. Build

One `builder`. Two only when the spec splits into parts that share no files: give each its own worktree and its list of files.

Start it on Opus instead of its usual Sonnet when the work touches money or meter calculations, sign-in, ownership of rows, the offline outbox or the database schema.

Read the diff when it comes back. If a builder reports a problem with the spec, take it to the person.

## 6. QA

1. Note `git status --short` and `git rev-parse HEAD` in the worktree.
2. Start `reviewer` and `tester` together.
3. When the tester is done, open the app and start `rider`. Give him the job, address, login and what he has in front of him, never the spec or how it works. Prepare his account beforehand, with the app in Portuguese and a bike in it (`tests/e2e/helpers/seed.ts` shows how).
4. Check that status and HEAD are the same. If they changed, find out what did it before going on.

Confirm each finding yourself. Real ones go back to the same builder with the case that fails; what you dismiss, note why. After a fix, the tester runs everything again and the reviewer reads the new diff. After the second round, whatever is still open goes to the person with your recommendation.

The rider's difficulties are findings when they stop him or mislead him about the bike or the money. The rest you list for the person.

## 7. Get it ready

Run the `verify` checklist. Then `git fetch origin && git rebase origin/main`; if that brought anything in, run the checks again.

## 8. STOP: the person says ship

A push to `main` builds the production image, so here it waits for a yes, even though other tasks in this repo push on their own. Say plainly what changes for the rider, what QA found and what was done about it, the real test results, what is left, and what the rider still found hard.

After the yes, from the worktree:

```sh
git push origin HEAD:main
```

Watch the run (`gh run list --branch main --limit 1`) until it ends. If it fails, reproduce it locally before pushing again. Then `git pull --ff-only` in the main checkout and remove the worktree and its branch.

The next round starts with a new `/team`.

## How-to

**Worktree**, from an up-to-date `main`:

```sh
git fetch origin
git worktree add .claude/worktrees/<slug> -b feature/<slug> origin/main
cd .claude/worktrees/<slug> && pnpm install --frozen-lockfile
```

**The app, open for agents to use** (http://localhost:3210). Run it in the background from the worktree and stop it when they finish: it holds the queue, and no queued tests run meanwhile.

```sh
scripts/e2e-queue.sh --open
```

It starts on an empty `enduro_e2e` database every time, so accounts from the last time are gone. Invoice, voice and photo reading give canned answers, and emails go to `.output-e2e/mail-capture.ndjson`. If a browser shows an older version, its service worker is still serving the last build: clear the site's data.

**Agents** get everything in the brief: the worktree's full path, the branch, the spec's path, the scratch folder, and what to hand back. They don't see this chat. If an agent stops half way, continue it instead of starting another.

## Never

- Push before the person says so, touch the production server, read env files or backups, or change permissions, for yourself or because an agent asked.
- Do a role's job in its place to save time: whoever builds doesn't test.
- Tell the person something passed because an agent said so. Look at the output.
