# Launch Runbook (small, one-instance)

Scope: showcase/early launch (<100 users), **one instance per service**, no HA,
near-free budget. This is an operator checklist, not a full SRE program.

## One-instance assumption

Do not scale HTTP/WS above 1 replica without redesign:

- HTTP auth/general rate limits are in-memory per process unless Upstash Redis is
  configured; multiple replicas make limits per-replica.
- WS collaboration state is in-memory per room owner. Redis room leases prevent
  two owners, but deploy overlap is not transparent migration: old-instance
  clients are closed and unsaved edits are only as durable as the last
  successful save (debounce/periodic/shutdown drain).
- Keep one trusted proxy hop and consistent `TRUST_PROXY`/BFF secrets.

## Migrations in deploy (L6)

- Schema changes are applied with `prisma migrate deploy` (forward-only).
- Local/Compose: `docker compose` runs the `db-migrate` service before app
  services (`prisma migrate deploy` after `db:preflight`).
- Render: `render.yaml` includes `preDeployCommand: pnpm --filter @dripl/db db:migrate:deploy`.
  Confirm in the Render dashboard that `preDeployCommand` is honored for this
  service type/env; if not, run `pnpm --filter @dripl/db db:migrate:deploy`
  manually before promoting a deploy, or make the one-instance start command run
  it before boot.
- Never run destructive migrations without an explicit rollback/restore plan.

## Backup and tested restore (L4)

Free/local procedure (works with any Postgres, including Render Postgres):

```sh
# backup (custom format, includes schema + data)
pg_dump "$DATABASE_URL" --format=custom --file dripl-backup.dump

# restore into a fresh database
createdb dripl_restore
pg_restore --dbname "$DATABASE_URL_RESTORE" --no-owner --no-privileges dripl-backup.dump
```

Tested locally on 2026-12-24 against Postgres 16 (`postgres:16-alpine`) with all
Prisma migrations applied: inserted a `User` row, took a `pg_dump --format=custom`
backup, restored into a fresh `dripl_restore` database with `pg_restore`, and
verified the row and `_prisma_migrations` count (11) were present.

Free alternative when managed backups require a paid plan: schedule `pg_dump` to
S3-compatible object storage (the same MinIO/S3 bucket class already used for
images) via cron/GitHub Actions. Render managed Postgres point-in-time backups
need a paid Render database plan.

## Rollback (L5)

- App rollback: redeploy the previous known-good Render deploy or revert the bad
  commit on `main` (main auto-deploys). Keep commits small so rollback is a
  single revert.
- DB rollback: migrations are forward-only. Prefer backward-compatible migrations
  so the previous app version can run on the new schema during rollback.
- If a migration is destructive or not backward-compatible: stop, take a fresh
  backup, and use a tested restore plan before/with rollback.
- WS server restart/rollback drops in-memory room state; dirty state is bounded by
  the normal save window. Clients reconnect.

## Small staging smoke check (L5)

Local smoke performed on 2026-12-24:

- `prisma migrate deploy` applied cleanly to a fresh Postgres 16.
- `http-server` booted with production env against that DB.
- `GET /live` => 200 `{"status":"ok",...}`
- `GET /health` => 200 `{"status":"ok",...}`

Before a real deploy, repeat against a staging DB with the same env shape as
Render (TRUST_PROXY=true, S3 image store configured, secrets set).
