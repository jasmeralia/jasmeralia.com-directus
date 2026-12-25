# Completion events

## Current status

The `completion_events` collection, its fields, and its relations to `games` and `game_bundle_members` (both CASCADE) exist on the live Directus instance. The TrueNAS PostgreSQL database has the two partial unique indexes below, and Astro Readonly has read permission for the collection. `completed_on` is the Los Angeles calendar date, stored as a plain `YYYY-MM-DD` date with no time or zone. Never derive it from UTC or `$NOW`.

Two manual flows exist: `Record Completion` on `games` and `Record Completion (bundle member)` on `game_bundle_members`. They use the same steps and have `error_on_reject` enabled so refusals return their message.

The flow validates the optional date against the Los Angeles `today_la` value from a Run Script, reads the target and checks existing events, then maps `released` to `completed` and `final`, or `in_development` to `waiting_for_update` and `available_content`. Other statuses are refused. It writes section rows only for linear games (a null `section_style` counts as linear), then writes the target, creates the event, and reports `recorded` or `unchanged`.

Live checks confirmed refusal of a future date, an impossible date, and an unhandled status. A real run on Horizon Zero Dawn (id 154) created one event using the Los Angeles date; a rerun created no second event. The section-writing path and the bundle-member flow have not yet been tested live. The `update_sections` step (an item update by filter with no explicit limit) was checked against the Directus 12.8.0 source in the container: `getKeysByQuery` and `readByQuery` apply no default cap to a top-level filter, so a 102-row game such as Mortal Kombat 1 is updated in full. The 100-row default cap applies to nested relations (the game page's `sections`), which the site already handles with `deep` limits. That source reading is not a live test.

The backfill script `mcp/scripts/backfill_completion_events.py` in the private tooling repository records dated events for specific games (see Backfills and corrections below). A full historical backfill of older completed games is not planned, because their dates cannot be reliably determined. Those games stay out of the feed and appear on the `Completion Date - Missing` filter page. The recap page is a separate task.

## Collection fields

`completion_events` fields:

| Field | Type and meaning |
|---|---|
| `games_id` | Required M2O to `games`. For member events this remains the parent game. |
| `bundle_member_id` | Nullable M2O to `game_bundle_members`. Set for a member event. |
| `kind` | `final` or `available_content`. |
| `completed_on` | Required plain Directus `date`, the Los Angeles calendar day. |
| `source` | `flow`, `backfill`, or `history_seed`. |
| `note` | Nullable text for context and corrections. |
| `date_created` | Directus system creation timestamp. |

The live PostgreSQL partial unique indexes are:

```sql
CREATE UNIQUE INDEX completion_events_one_final_per_game
  ON completion_events (games_id)
  WHERE kind = 'final' AND bundle_member_id IS NULL;

CREATE UNIQUE INDEX completion_events_one_final_per_member
  ON completion_events (bundle_member_id)
  WHERE kind = 'final' AND bundle_member_id IS NOT NULL;
```

## Manual flows

Both manual flows run as the triggering user (`accountability: $trigger`). Each has an optional confirmation input field for the date in `YYYY-MM-DD` format, read as `{{ $trigger.body.completion_date }}`.

Operation 1 is Run Script with key `today_la`:

```js
module.exports = function (data) {
  const today_la = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  return { today_la };
};
```

Use its result as `{{ today_la.today_la }}`. This script was verified on Morgan's Directus 12.8.0 instance.

The flow reads the target's `player_status` and `game_status`. For a member, it reads its parent game's `game_status`; member section style is treated as linear. Map `released` to `player_status: completed` and `kind: final`. Map `in_development` to `player_status: waiting_for_update` and `kind: available_content`. Any other game status returns an error and writes nothing.

When the date input is blank, use `today_la.today_la`. Otherwise require the exact `YYYY-MM-DD` form and validate the calendar date. Require `completed_on <= today_la.today_la` using the normalized date strings. Reject invalid or future dates.

If the target is final and already has a final event, retain that event's date and do not create a second event. If the target maps to available content and already has a final event, refuse the operation.

For linear games (`section_style: linear`; a null style counts as linear) and all members, read the target's `game_sections` rows. A game uses rows with its `games_id` and `bundle_member_id: null`; a member uses rows with its `bundle_member_id`. If rows exist, find the highest `number`. If multiple rows share that number, refuse. Mark all target rows `completed: true`, then update the target once with the mapped player status, `current_section: last.number`, and `current_render: last.render_count` (or `null` if the last row has no render count). With no rows, skip section updates. Nonlinear games leave section rows untouched.

Write in this order: section updates, target update, then the `completion_events` row. Each step is safe to rerun. The existing final event rule above prevents duplicates and preserves its original date. Report `recorded` when a new event is created and `unchanged` when an existing final event is retained.

## Backfills and corrections

Backfills are created by `mcp/scripts/backfill_completion_events.py` in the private tooling repository. It runs as a dry run by default; `--apply` writes. It takes a single game (`--game-slug`, `--kind`, `--date`) or a JSON batch (`--from-json`), and checks every row before writing. Each row needs an explicit historical date. The script writes only `completion_events` rows, never player-status or section edits. Use `source: backfill` for supplied dates and `source: history_seed` for dates taken from revision history. Never invent a date for an undated completion.

After a backfill writes rows, trigger a manual site rebuild instead of waiting for the automatic debounced one. See "Site rebuild" in `AGENTS.md`.

Correct a date by editing the completion event row in its Directus item form. `completed_on` is a plain date field. Add a note describing the correction. Do not use `date_updated` as the completion date.

## Feed behavior

`/feed-completed.xml` is sourced from completion events and capped at 50 entries. Final entries retain their existing GUIDs. `available_content` entries use `Caught Up` titles and event-specific GUIDs, and explain that the player finished all content available at the time and the game is not final. The feed uses `date_created` when its Los Angeles date matches `completed_on`; otherwise it uses noon Los Angeles time on `completed_on`. Sort newest first by `completed_on`, then `date_created`, then event ID. Events without dates do not appear.

The feed fetch is isolated in `site/src/lib/feed-builder.ts`. The collection and Astro Readonly permission exist on the live instance.
