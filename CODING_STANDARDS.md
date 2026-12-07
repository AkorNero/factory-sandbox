# Coding standards

The judgement calls a reviewer checks a diff against. Anything a tool already enforces is left out: ESLint and
stylelint (`npm run lint`), `tsc`, core purity (`packages/core/test/purity.test.ts`), migration files
(`apps/api/test/migration-files.test.ts`) and the client schema matching Postgres (`apps/api/test/migrations.test.ts`).

## The core owns every rule

From spec #21's module design: the planner core is the deep module; the UI, the store adapter and the clock are shallow.

- **A domain rule lives in `packages/core`.** React renders what a query returns and sends commands; when it needs to
  know whether something is allowed, ticked, done, shown or offered, it asks the core (a query or a `can…` function).
  Flag any condition in `apps/web` that decides one of these, even a one-liner such as "unticking an Event unticks its
  Tasks". Layout, focus and which step of a sheet is open are UI state and stay in React.
- **Commands are pure.** State, a command and `now` go in; `Changes` come out. State is never mutated, an update lists
  only the columns that change and sets `updated_at`, and ids come from the caller or are derived (Occurrence ids are
  name-based UUIDs).
- **Derived facts are computed, never stored**: effective day, done-in Event, parent done-ness, "slot missed".
- **The store adapter holds no rules**: it reads the state snapshot and writes the core's changed rows.

## The glossary's language

- Names in code, tests, doc comments and UI copy are `GLOSSARY.md` terms. A word the glossary lists under _Avoid_ (for
  example "item" for a Task) is a finding, in visible copy above all.
- Doc comments state the domain rule in plain English, the way the glossary does.

## Tests at three seams

From spec #21's Testing Decisions:

- **Seam 1, planner core:** nearly all behaviour, test-first, as unit tests on commands and queries. A new rule arrives
  with its Seam 1 test.
- **Seam 2, upload endpoint:** thin integration tests of the Node API against a real Postgres.
- **Seam 3, whole app:** a few Playwright smoke tests per slice at a fixed clock, checking that fields, drags and menus
  reach the core and the screen updates. A smoke test that asserts a rule (a validation message, what an add skips)
  re-tests Seam 1: flag it.
- **No other seams**: no component-level React tests, no tests of the store adapter or PowerSync on their own.
- A good test drives a public seam and checks external behaviour (the day view, the changed rows), never internals. It
  reads like the glossary, and the test sets the clock.
