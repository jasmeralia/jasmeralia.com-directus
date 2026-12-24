# jasmeralia.com-directus

[Directus](https://directus.io/) + [Astro](https://astro.build/) stack for https://jasmeralia.com. The public repository owns the CMS deployment, static site, and site builder. Private game-library maintenance scripts live in `jasmeralia.com-mcp-scripts`.

- `builder/`: webhook receiver + build/publish scripts for Astro
- `site/`: Astro project source (static build)
- `docker-compose.yml`: local/TrueNAS stack definition (if present)
- `CHANGELOG.md`: change log for Astro project changes

## Secrets

Compose configuration contains no credential values. Keep each service's secret
files outside this checkout, under the host path configured by
`DIRECTUS_SECRETS_ROOT`; see [the secret migration and rotation runbook](docs/secrets-rotation.md)
for the directory layout, permissions, safe cutover steps, and validation. Never
put credentials in Compose `environment:`, `.env`, or committed documentation.
PostgreSQL remains published on LAN port `5432` for Databasus, Adminer, and
agents/scripts that connect from the LAN.

## Notes
- Directus is private (not exposed publicly).
- Static site is built in the builder container and published to S3/CloudFront.
- `/feed-completed.xml` reads dated `completion_events`, independently of changelog feed events, and includes up to 50 final completion and available-content milestones. Undated status changes are not assigned an invented date.
