# Dripl

[![License](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![Node](https://img.shields.io/badge/node-20-brightgreen.svg)](https://nodejs.org)
[![pnpm](https://img.shields.io/badge/pnpm-10.33.0-orange.svg)](https://pnpm.io)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-blue.svg)](https://www.typescriptlang.org)
[![Next.js](https://img.shields.io/badge/Next.js-16-black.svg)](https://nextjs.org)
[![Prisma](https://img.shields.io/badge/Prisma-7-purple.svg)](https://prisma.io)

Real-time collaborative whiteboard with hand-drawn rendering, live cursors, and
shareable links. Turborepo monorepo: a Next.js frontend plus separate Express and
WebSocket servers over PostgreSQL 16. The evidence-weighted security and
maturity assessment is [`docs/codebase-audit.md`](docs/codebase-audit.md); it
records both what is verified and what is not. Dripl is an early-beta product,
not a production-ready service, and its collaboration sync is versioned JSON
deltas rather than a CRDT.

## Requirements

- Node.js 20 (`.nvmrc`; CI pins `node-version: 20`)
- pnpm 10.33.0 (`packageManager` in the root `package.json`)
- PostgreSQL 16 — `docker compose up -d postgres` provides one

## Quick Start

```bash
pnpm install
cp .env.example .env   # then set the required values below
pnpm db:generate       # pnpm dev does this too
pnpm --filter @dripl/db exec prisma migrate deploy
pnpm dev
```

`prisma migrate deploy` applies the checked-in migrations to the database named by
`DATABASE_URL`; check that target before running it. A populated historical
database may need the read-only preflight in
[`docs/database-migration-notes.md`](./docs/database-migration-notes.md) first.
`pnpm dev` runs `db:generate`, clears `apps/dripl-app/.next`, then starts all three
services.

## Services

| Workspace     | Runtime              | Development port     |
| ------------- | -------------------- | -------------------- |
| `dripl-app`   | Next.js 16, React 19 | `3000`               |
| `http-server` | Express 5 (REST)     | `3002` (`HTTP_PORT`) |
| `ws-server`   | `ws` (WebSocket)     | `3001` (`WS_PORT`)   |

## Configuration

Copy `.env.example` to `.env`. Each server validates its environment with Zod at
boot (`apps/http-server/src/env.ts`, `apps/ws-server/src/env.ts`) and exits on
failure. `dripl-app` has no env schema: its handlers use `HTTP_SERVER_URL`
server-to-server and `NEXT_PUBLIC_API_URL` / `NEXT_PUBLIC_WS_URL` in the browser.

| Variable                                   | Required by                  | Notes                                                          |
| ------------------------------------------ | ---------------------------- | -------------------------------------------------------------- |
| `DATABASE_URL`                             | both servers                 | PostgreSQL connection string                                   |
| `JWT_SECRET`                               | both servers                 | Minimum 32 characters when `NODE_ENV=production`               |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | `http-server`                | Google OAuth                                                   |
| `HTTP_SERVER_URL`                          | `dripl-app`, `ws-server`     | Internal http-server URL; never `localhost` inside a container |
| `INTERNAL_SECRET`                          | both servers, in production  | Minimum 32 characters, and must differ from `JWT_SECRET`       |
| `FRONTEND_URL` or `NEXT_PUBLIC_APP_URL`    | `http-server`, in production | Origin allowlist for CORS and share links                      |

Optional: `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_WS_URL`, `NEXT_PUBLIC_APP_URL`;
`UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` for
distributed rate limiting and fan-out, with bounded process-local limiters when
absent; `SMTP_USER` and `SMTP_PASS`, both required when mail is sent;
`GEMINI_API_KEY`; `IMAGE_STORAGE_DIR` (default `./uploads/images`); `SENTRY_DSN`;
`TRUST_PROXY`; `DEBUG_PRISMA`; `DB_ALLOW_INSECURE_TLS`; `DB_POOL_SIZE`; `LOG_LEVEL`.
`SMTP_HOST` and `SMTP_PORT`, declared in `render.yaml`, are read by no code.

Set the Google client ID and secret on the HTTP API. The frontend reads the
client ID from that API at sign-in. Set `HTTP_SERVER_URL` on the frontend to the
matching API deployment and include the frontend origin in the API allowlist.

For local Google sign-in, set `NEXT_PUBLIC_APP_URL=http://localhost:3000` so the
redirect URI matches the registered local callback, then run
`pnpm check:google-oauth`. The check validates both the client id/secret pair and
the exact redirect URI against Google's authorize endpoint. A deployment using a
different origin needs that origin's `/api/auth/google/callback` registered in
the Google console; a copied production `.env` will otherwise point local sign-in
at the production callback.

### Image storage

Images live on the local filesystem under `IMAGE_STORAGE_DIR` unless
`IMAGE_S3_BUCKET` is set, which selects an S3-compatible bucket instead. That
single variable is the whole switch; nothing else is required and an existing
deployment changes behaviour only by setting it.

| Variable                     | Required by    | Notes                                                     |
| ---------------------------- | -------------- | --------------------------------------------------------- |
| `IMAGE_STORAGE_DIR`          | default driver | Local directory; created on first write, not at boot      |
| `IMAGE_S3_BUCKET`            | S3 driver      | Set to switch drivers. Bucket name, not a URL             |
| `IMAGE_S3_REGION`            | S3 driver      | Default `us-east-1`; also sets the AWS endpoint host      |
| `IMAGE_S3_ENDPOINT`          | S3 driver      | Bare origin. Required for R2, MinIO and B2                |
| `IMAGE_S3_PATH_STYLE`        | S3 driver      | Default `true`. Set `false` for virtual-hosted addressing |
| `IMAGE_S3_ACCESS_KEY_ID`     | S3 driver      | Required with `IMAGE_S3_BUCKET`                           |
| `IMAGE_S3_SECRET_ACCESS_KEY` | S3 driver      | Required with `IMAGE_S3_BUCKET`                           |
| `IMAGE_S3_SESSION_TOKEN`     | S3 driver      | Only for temporary credentials                            |
| `IMAGE_S3_TIMEOUT_MS`        | S3 driver      | Per-request bound; default `15000`                        |

Any S3-compatible endpoint works — AWS S3, Cloudflare R2, MinIO, Backblaze B2 —
with no provider-specific code. Requests are plain S3 REST signed with SigV4
(`apps/http-server/src/storage/sigv4.ts`, tested against AWS's published
`aws-sig-v4-test-suite`). No credential ever appears in a URL: the access key id
appears only in the `Authorization` header and the secret key nowhere at all, so
there are no presigned URLs.

An unreachable bucket **fails the request** (500) and is logged as
`image_store_failure`. It never falls back to local disk, because two sources of
truth would make a stored image and a served image disagree in a way nothing
would report. Misconfiguration is caught per request rather than at boot, so a
bad bucket variable cannot take `GET /health` or any other route down.

Existing local files migrate with
`scripts/migrate-images-to-object-store.ts --apply`, which copies only, verifies
each object by reading it back, skips keys already present, and refuses to run
without a destination bucket. It never deletes a source file.

## Commands

| Command                                       | Purpose                                            |
| --------------------------------------------- | -------------------------------------------------- |
| `pnpm dev`                                    | Generate client, clear `.next`, start all services |
| `pnpm build`                                  | `turbo run build` across all workspaces            |
| `pnpm test` / `pnpm test:coverage`            | `turbo run test` across all workspaces             |
| `pnpm lint` / `pnpm check-types`              | Lint and type-check via Turborepo                  |
| `pnpm boundaries`                             | Enforce package boundaries                         |
| `pnpm format`                                 | Prettier over `**/*.{ts,tsx,md}`                   |
| `pnpm db:generate` / `db:migrate` / `db:push` | Prisma client, dev migrations, schema push         |
| `pnpm benchmark:canvas`, `check:google-oauth` | Headless canvas benchmark; validate Google OAuth   |

Per workspace: `pnpm --filter <name> dev|build|start|test|lint|check-types`;
`dripl-app` adds `test:e2e` (Playwright), both servers add `health` and build with
esbuild (`scripts/bundle-server.mjs`), starting from `dist/index.js`. `pnpm test`
needs no database; the PostgreSQL-backed suites are opt-in:

```bash
RUN_DB_INTEGRATION=true RUN_WS_DB_INTEGRATION=true \
  pnpm --filter http-server --filter ws-server --filter @dripl/db test
```

[`CONTRIBUTING.md`](./CONTRIBUTING.md) covers the test matrix, the boot smoke
against built servers, browser tests, and the pull request flow.

## Local Docker Stack

`docker-compose.yml` builds the three `docker/Dockerfile.*` images on the same ports
as `pnpm dev`, next to a `postgres:16-alpine` service. Compose interpolates the four
variables above with `${VAR:?}` and refuses to load without them.

```bash
export JWT_SECRET=... INTERNAL_SECRET=... GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=...
docker compose up -d postgres
pnpm --filter @dripl/db exec prisma migrate deploy
docker compose up --build
```

## Deployment

| Target             | Services                                                   | Configuration                                              |
| ------------------ | ---------------------------------------------------------- | ---------------------------------------------------------- |
| Vercel             | `dripl-app`                                                | `apps/dripl-app/vercel.json`                               |
| Render             | Both servers as Node web services, `PORT=10000`, `/health` | `render.yaml`                                              |
| Google Cloud Run   | Both servers on 8080                                       | `docker/Dockerfile.cloudrun`, `scripts/deploy-cloudrun.sh` |
| Any container host | All three                                                  | `docker/Dockerfile.*` with `docker-compose.yml`            |

## Features

- **Canvas**: select, hand, rectangle, ellipse, diamond, arrow, line, freehand
  draw, text, image, frame, eraser, laser pointer; multi-select, resize, group,
  alignment; undo/redo bounded to 100 snapshots and a 10 MB budget; zoom and grid
  toggles; light and dark themes. Shortcuts: `apps/dripl-app/lib/canvas/keybindings.ts`.
- **Collaboration**: authenticated WebSocket rooms. The server sends a full
  `sync_room_state` snapshot on join, carrying `protocolEpoch: 2`, then JSON
  `scene-delta` messages for changes, plus cursor, presence, element-lock, viewport,
  and follow messages. Reconnect queues replay only after the room sync is
  acknowledged.
- **Sharing**: Google OAuth, owner-scoped view/edit file capabilities, read-only
  room capability pages, share links, teams, folders, snapshot history.
- **Export**: PNG, SVG, PDF, JSON, and `.dripl`
  (`apps/dripl-app/utils/export`). `.dripl` is Dripl's own scene document and is
  the same format the file open/save path uses, so a canvas round-trips through
  export and import without depending on another tool's schema. Optional
  Gemini-backed diagram generation via
  `/api/ai/generate`.

## Known Limitations

- Collaboration sync is versioned JSON deltas with per-element last-writer-wins,
  not a CRDT. What is now _proven_ rather than assumed: the merge is a strict
  total order on `(version, versionNonce)` — property-tested as antisymmetric,
  irreflexive and transitive — and a property-based convergence test feeds the
  same update sets to replicas in **every** ordering, checking they reach
  byte-identical state across 4,000 generated scenarios and 438,538 orderings,
  including same-element conflicts and edits to related elements. The exact
  condition under which that fails: one element id receiving two _different_
  payloads under one identical `(version, versionNonce)` pair, where the tie is
  broken by arrival order. The one user-reachable route to that — the `.dripl`
  import path minting a constant tie-break — is fixed; the residual is a ~2^-31
  random collision on the live mutation path.
- **Convergence is not preservation.** Two people editing the same element
  concurrently lose one of the edits, silently. Related elements are reconciled
  independently, so a bound-text edit can leave a label attached to a shape
  whose text has moved on. Making that safe is a rewrite of the sync layer, not
  a bug fix.
- **Room state now shards across instances, but the system as a whole does not
  yet scale horizontally.** ws-server elects one authoritative writer per room
  via a TTL'd Redis lease and refuses a join on a non-owner with close code
  4010, so rooms partition cleanly (`ADR-002` in `AGENTS.md`; demonstrated by
  `apps/ws-server/scripts/two-instance-proof.mjs`). http-server's internal
  ticket state and its fallback rate-limit counters remain process-local, so
  http-server still needs sticky routing or shared ticket state. The lease is
  also not zero-data-loss across a crash, and a Redis outage fails open, which
  re-opens divergence.
- **Images support object storage, but only optionally.** A driver seam
  (`apps/http-server/src/storage/`) selects between the local filesystem — the
  default, so an unconfigured deployment is unchanged — and an S3-compatible
  backend that also serves R2, MinIO and B2, enabled by `IMAGE_S3_BUCKET`.
  There is still no CDN in front of either, and no per-image capability
  revocation.
- WebSocket messages are capped at 200 KB (`MAX_MESSAGE_BYTES`). This is a
  deliberate protocol bound rather than an oversight: raising it multiplies
  per-connection memory for in-flight messages and widens the untrusted-input
  surface, and scenes larger than that are better served by several messages
  than by one.
- Deployment evidence is partial. The production Docker stack has been built, booted
  healthy, and exercised by the Playwright smoke suite. The `production-e2e` CI job
  repeats those checks on a GitHub runner and completed green on 2026-10-02
  (run 36995255425, commit `2eb0aaa`). The live Render deployment is not observable
  from this repository.

## Documentation and License

[`ARCHITECTURE.md`](./ARCHITECTURE.md), [`DESIGN.md`](./DESIGN.md),
[`PRODUCT.md`](./PRODUCT.md), [`CLAUDE.md`](./CLAUDE.md),
[`CHANGELOG.md`](./CHANGELOG.md),
[`docs/collaboration-crdt-e2ee-decision.md`](docs/collaboration-crdt-e2ee-decision.md).
MIT licensed; see [`LICENSE`](./LICENSE).
