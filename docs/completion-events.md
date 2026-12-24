# Completion events

This is a review specification only. Do not create the collection, indexes, permissions, or flow until Morgan approves the Directus schema change. `completed_on` is the Los Angeles calendar date, stored as a plain `YYYY-MM-DD` date with no time or zone. Never derive it from UTC or `$NOW`.

## Proposed collection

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

Proposed PostgreSQL uniqueness constraints (confirm generated table and column names against the approved schema before applying):

```sql
CREATE UNIQUE INDEX completion_events_one_final_per_game
  ON completion_events (games_id)
  WHERE kind = 'final' AND bundle_member_id IS NULL;

CREATE UNIQUE INDEX completion_events_one_final_per_member
  ON completion_events (bundle_member_id)
  WHERE kind = 'final' AND bundle_member_id IS NOT NULL;
```

## Manual flow: Record Completion

Create one manual flow named `Record Completion` on both `games` and `game_bundle_members`. It runs as the triggering user (`accountability: $trigger`). Add an optional confirmation input field for the date in `YYYY-MM-DD` format. Read it as `{{ $trigger.body.completion_date }}`.

Operation 1 is Run Script with key `today_la`:

```js
module.exports = function (data) {
  const today_la = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  return { today_la };
};
```

Use its result as `{{ today_la.today_la }}`. This script was verified on Morgan's Directus 12.8.0 instance.

The flow then reads the target's `player_status` and `game_status`. For a member, read its parent game's `game_status`; member section style is treated as linear. Map `released` to `player_status: completed` and `kind: final`. Map `in_development` to `player_status: waiting_for_update` and `kind: available_content`. Any other game status must return an error and write nothing.

When the date input is blank, use `today_la.today_la`. Otherwise require the exact `YYYY-MM-DD` form and validate the calendar date. Require `completed_on <= today_la.today_la` using the normalized date strings. Reject invalid or future dates.

If the target is final and already has a final event, retain that event's date and do not create a second event. If the target maps to available content and already has a final event, refuse the operation.

For linear games (`section_style: linear`) and all members, read the target's `game_sections` rows. A game uses rows with its `games_id` and `bundle_member_id: null`; a member uses rows with its `bundle_member_id`. If rows exist, find the highest `number`. If multiple rows share that number, refuse. Mark all target rows `completed: true`, then update the target once with the mapped player status, `current_section: last.number`, and `current_render: last.render_count` (or `null` if the last row has no render count). With no rows, skip section updates. Nonlinear games leave section rows untouched.

Write in this order: section updates, target update, then the `completion_events` row. Each step must be safe to rerun. The existing final event rule above prevents duplicates and preserves its original date.

## Backfills and corrections

Backfills are created by a script in the private tooling repository in a later task. They require an explicit historical date, use `source: backfill`, and must never be represented as a plain player-status edit. Never invent a date for an undated completion.

Correct a date by editing the completion event row in its Directus item form. `completed_on` is a plain date field. Add a note describing the correction. Do not use `date_updated` as the completion date.

## Feed behavior

`/feed-completed.xml` is sourced from completion events and capped at 50 entries. Final entries retain their existing GUIDs. `available_content` entries use `Caught Up` titles and event-specific GUIDs, and explain that the player finished all content available at the time and the game is not final. The feed uses `date_created` when its Los Angeles date matches `completed_on`; otherwise it uses noon Los Angeles time on `completed_on`. Sort newest first by `completed_on`, then `date_created`, then event ID. Events without dates do not appear.

The feed fetch is isolated in `site/src/lib/feed-builder.ts`. It will fail during a site build until the collection exists and Astro Readonly has read permission.
