# Directus stack secret migration and rotation

This runbook implements Odoo task **#358**, based on design plan
`create-a-read-only-implementation-wobbly-hellman.md`. It covers the public
`jasmeralia.com-directus` repository and the custom Compose app
`directus-jasmeralia` on TrueNAS.

## Rules and current state

- Never print, log, paste, or pass secret values in chat, shell history, command
  arguments, `midclt app.update` payloads, or committed files. Use secure files
  and stdin pipes. Report only setting names, success/failure, and lengths when
  needed.
- Keep PostgreSQL `5432:5432` published on the LAN. Databasus, Adminer, and
  agents/scripts use it.
- Keep migration and rotation changes separate. Move the current credential
  value first; rotate it only in its own cutover with all consumers identified.
- Always take a full `directus` database dump before changing the PostgreSQL
  role password. Protect the dump as a secret because it contains Directus
  flow configuration and token hashes.
- Before `ALTER ROLE ... PASSWORD`, run
  `SET log_statement='none'; SET log_min_error_statement='panic';` in that same
  SQL session. Feed SQL through stdin; never use `psql -c` with a password.
- Use `truenas-app classify directus-jasmeralia` before app changes. It must be
  a Compose YAML app. For arbitrary Compose changes, build a path-only
  `app.update` payload from `app.config`; do not put credential values in it.
- Before rotation, TrueNAS version rollback can restore the previous app
  definition. After a credential rotates, do not roll back to a version that
  contains the old plaintext; restore the current definition and secret files.

The shared AWS access key for publishing and media was securely rotated and
installed in the TrueNAS app on 2026-12-11; the former key was deleted. Treat
the installed key as current during relocation. Do not restore the deleted key,
or rotate the fresh key again without a concrete security reason. Splitting the
shared permissions into service-specific IAM identities is deferred until such
a reason is established and separately reviewed.

## File layout

Set `DIRECTUS_SECRETS_ROOT` to a host directory outside the builder's writable
repository mount, for example `/mnt/myzmirror/secrets/directus-jasmeralia`.
The parent is root-owned mode `0700`. Bind each service subdirectory read-only
at `/run/secrets`:

| Host file | Container setting | Owner and mode |
|---|---|---|
| `directus/key` | `KEY_FILE` | Directus UID 1000, `0400` |
| `directus/secret` | `SECRET_FILE` | Directus UID 1000, `0400` |
| `directus/db_password` | `DB_PASSWORD_FILE` | Directus UID 1000, `0400` |
| `directus/s3_key` | `STORAGE_S3_KEY_FILE` | Directus UID 1000, `0400` |
| `directus/s3_secret` | `STORAGE_S3_SECRET_FILE` | Directus UID 1000, `0400` |
| `db/postgres_password` | `POSTGRES_PASSWORD_FILE` | root, `0400` |
| `builder/builder.env` | `BUILDER_ENV_FILE` | root, `0400` |

The `directus`, `db`, and `builder` subdirectories must be traversable by their
container process (for example, service-owned mode `0500`). The parent remains
root-only. The database init variable only applies to a new empty data
directory; keep its file synchronized with `directus/db_password` for disaster
recovery.

`builder.env` contains `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`,
`DIRECTUS_TOKEN`, `WEBHOOK_SECRET`, and optionally
`WEBHOOK_SECRET_PREVIOUS`. The compose file contains only the non-secret
`BUILDER_ENV_FILE` path and resource/configuration values. Do not add
`ADMIN_EMAIL` or `ADMIN_PASSWORD`: they are bootstrap-only and the account
already exists.

## Preparation and consumer inventory

Before moving or rotating any credential, inspect the current app config, the
repository, and every known consumer. Search the public and private repos for
webhook calls, the builder endpoint, static-token variables, and database
URLs; search TrueNAS cron jobs with `midclt call cronjob.query`. Do not print
matching lines if they might contain values. Check Databasus' stored database
connection, and confirm how Adminer obtains its login password.

Also record:

- AWS identity, policies, CloudFormation ownership, and last-used metadata for
  any planned key action. Verify the builder publish code does not touch
  `media/` before considering any media-path deny rule.
- PostgreSQL logging settings, local `pg_hba` rules, role ownership, and whether
  local socket `pg_dump` works without a password prompt.
- Container UIDs; current Directus docs and the running image's support for
  `*_FILE`; Redis/session behavior; and available TrueNAS app rollback versions.
- Current health and a successful backup/build baseline.

The observed deployment uses Directus UID 1000 and PostgreSQL UID 70. Directus
documents the `_FILE` environment suffix. Verify these again before changing a
deployment because images and service configuration can change.

## Builder release

The builder supports both a file and the existing plain environment variables,
so local development remains compatible. When `BUILDER_ENV_FILE` is configured,
the process loads it at startup, fails closed if it is unreadable or malformed,
and leaves an already-set process environment variable in precedence. Webhook
authentication accepts the current secret and, during a planned overlap, a
non-empty previous secret. Both must be at least 16 characters. Matching uses
`timingSafeEqual` on equal-length buffers and logs only whether `current` or
`previous` matched.

The build script scrubs AWS keys, Directus tokens, and webhook secrets from
dependency install/audit and Pagefind processes. `astro build` receives only
the Directus token; publishing and CloudFront invalidation receive only AWS
credentials. This reduces inherited process environment exposure, but the
root builder can still read its mounted secret file.

Review and merge the public feature branch through its PR workflow. Wait for
all required checks, including delayed Codecov results. After merge, return the
checkout to `master`, pull, watch the resulting Actions run to completion, then
use `truenas-app pull-latest directus-jasmeralia builder` for the floating GHCR
image. Validate the running image and both manual and content-triggered builds
before relocating secrets.

## Relocate existing values without rotation

1. Classify the app and verify the live service names and `5432:5432` publish.
   Take a full database dump to a root-only backup file before the app config
   migration.
2. Read `midclt call app.config` into a local Python process on TrueNAS. Write
   the existing secret values directly to the service files under a restrictive
   umask, then set ownership and modes from the table above. Print filenames
   and lengths only.
3. Build the replacement Compose config in memory from the existing config.
   Remove every secret environment key, plus bootstrap-only `ADMIN_EMAIL` and
   `ADMIN_PASSWORD`. Add only the `*_FILE`/`BUILDER_ENV_FILE` paths and
   read-only mounts. Assert that no current secret value appears anywhere in
   the payload before calling `midclt call -j app.update`.
4. Restart only if `app.update` did not redeploy the app.
5. Validate `app.config` and a key-only `docker inspect` scan contain no secret
   env keys. Confirm the containers are healthy, Directus login works, a
   public asset loads through S3, PostgreSQL is healthy, Databasus completes a
   backup, a manual rebuild finishes successfully after its trigger time, and
   the public site loads. Confirm LAN `psql` connectivity on port 5432.
6. If validation fails before rotation, use the recorded TrueNAS app-version
   rollback. Use a path-only update only when version rollback is unavailable.

## Rotate credentials one at a time

For every credential, generate it directly into a protected file. Cut over one
consumer group at a time, validate, retain the old value only for the rollback
window, then revoke or securely delete it. Keep a short success/failure record
without values in Odoo task #358.

### Builder webhook secret

Generate a new 48-character alphanumeric value. Put it in `builder.env` as
`WEBHOOK_SECRET` and move the old value to `WEBHOOK_SECRET_PREVIOUS`; restart
the builder. Update only the two Directus request operations' header values,
preserving their other options, and update any inventoried external caller.
Trigger a manual build and a content-change build; verify the current value is
accepted, the old value works during overlap, a wrong value gets `401`, and
logs identify the matched generation without values. Watch for about 24 hours
or until no previous matches occur. Remove `WEBHOOK_SECRET_PREVIOUS`, restart,
verify the old value now gets `401`, then securely delete its file.

### Astro Readonly static token

Find and confirm the Astro Readonly user and ensure no build is running or
queued. Generate a new token in a protected file. Update only that Directus
user's token, rewrite `DIRECTUS_TOKEN` in `builder.env`, and restart the
builder. Verify `/users/me` identifies the expected user, the old token is
rejected, and a manual build succeeds. Keep the previous token securely until
validation, then delete it; Directus permits only one static token per user.

### AWS access key

The shared key was just rotated on 2026-12-11. Do not repeat that rotation or
restore the deleted key. For the current task, relocate the installed pair into
`builder.env` and Directus S3 key files without changing it. If a concrete
reason later justifies splitting the shared permissions, first inventory the
IAM owner and CloudFormation source, prepare scoped publish and media
identities, and get a separate review of the policies. Cut over builder then
Directus, test publish/invalidation and S3 read/upload/delete, verify each
identity's last-used activity and access boundaries, and deactivate the old
key before any delayed deletion.

### Directus `SECRET` and `KEY`

Relocate both to files. Rotate `SECRET` only in a quiet window: save the old
file, write the new one, restart Directus, and validate a fresh browser login,
the admin static token, Astro token, and a successful build. Expect browser
sessions and refresh tokens to be invalidated. Restore the old file and
restart if validation fails. Rotate `KEY` only if current Directus
documentation and data inspection confirm that no stored encryption depends
on it; otherwise relocate it only.

### Admin password

Remove the bootstrap-only `ADMIN_PASSWORD` from Compose. Morgan changes the
existing account password interactively in the Directus UI using the password
manager. Do not put the password in a command or message. Log out and back in,
then verify the admin static token still works. Consider enabling Directus
two-factor authentication as a separate account-security follow-up.

### PostgreSQL `directus` role password

This has the broadest impact. Inventory Directus, the Postgres init file,
`.mcp.json` `DATABASE_URL`, Databasus, Adminer, crons, and scripts. Take a new
full `pg_dump` immediately before changing the role. Generate the new value to
a file and use a local socket session that reads it from a protected mount.
Set `log_statement` and `log_min_error_statement` as specified above in the
same session before `ALTER ROLE`. Then update `directus/db_password`, the
init-only `db/postgres_password`, `.mcp.json`, Databasus, and the Adminer
password-manager entry. Keep the LAN port published throughout.

Validate Directus health and database-backed pages, a LAN `SELECT 1` using the
new password, rejection of the old password over TCP, Databasus backup,
Adminer login, local-socket `pg_dump`, and no password-bearing statements in
OpenSearch logs. Rollback by restoring the old role password from its protected
file and restoring every consumer. Delete the old file only after every
consumer succeeds.

## Acceptance checklist

- `app.config` and key-filtered `docker inspect` show no credential values or
  secret environment keys. Secret files remain outside the repo mount and are
  readable only by their intended service.
- PostgreSQL remains LAN-published on `5432:5432`; LAN clients, Databasus,
  Adminer, and agents/scripts can connect.
- Directus health, browser login, admin token, Astro token, and S3 assets work.
- A new S3 upload and delete succeed in the existing test area.
- Manual and content-change builds finish successfully; publish and
  CloudFront invalidation work; the public site loads.
- Databasus backup, Adminer login, `.mcp.json` Directus/DB access, and local
  `pg_dump` work after any relevant rotation.
- Old webhook secret, static token, and database password are rejected after
  revocation. Any IAM key retirement has its own documented last-used waiting
  period.
- OpenSearch logs for the migration/rotation window contain no credential
  material.

Close Odoo #358 only after the applicable acceptance checks pass. Set both the
project's Done stage and `state="1_done"`, then post an HTML chatter summary
with task #358 and this runbook identifier. Never include credential values.
