# Active state for completed game sections

Nonlinear section rows use `completed` to record whether a quest is finished and
`is_active` to record whether it is currently active in the game's journal. A
completed row must not be active.

The site Active filter excludes completed rows as a defensive display rule. The
database enforces the same invariant for every writer:

- A PostgreSQL trigger sets `is_active` to false whenever a row is inserted or
  updated with `completed = true`.
- A check constraint rejects any completed row that is still active if the
  trigger is bypassed.

The migration is
[`database/2026-12-25-game-sections-active-completion.sql`](../database/2026-12-25-game-sections-active-completion.sql).
It is safe to reapply. Before any schema change, take a full database dump as
described in `AGENTS.md`.

The separate Odoo follow-up considers whether a single section status field
would be easier to maintain than the current `completed` and `is_active`
booleans.
