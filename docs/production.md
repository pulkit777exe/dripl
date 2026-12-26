# Production runbook

Use this runbook to configure a release and record which checks passed on
the release candidate. The October results below are historical.

## Deployment assumption (current)

Run **one instance per service** (one HTTP, one WS). This release is not
validated for horizontal scaling:

- HTTP rate limits are process-local unless Upstash Redis is configured; with
  multiple instances limits are per-instance, not global.
- WS room state is authoritative in-memory on the owning instance. Room
  ownership uses a Redis lease so only one instance serves a room at a time,
  but deploy overlap is not zero-downtime for that room (clients on the old
  instance are drained/closed; unsaved edits are bounded by the normal save
  window).
- Ticket/image/other flows assume a single trusted proxy hop and matching
  shared secrets across services.

Scale out only after adding shared rate-limit/ticket state and a room-routing
strategy.

## Release candidate, 2026-12-12

Docker Compose applies migrations in `db-migrate` before starting either
backend. It stores local uploads in the `image_data` volume. For Render or
Cloud Run, run `pnpm --filter @dripl/db db:preflight` followed by
`pnpm --filter @dripl/db exec prisma migrate deploy` against the target
database before rolling out the application.

| Service   | Configuration                                                                                                                                                                                                                                                       |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Next.js   | Set `NEXT_PUBLIC_APP_URL`, the public `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_WS_URL`, and a reachable `HTTP_SERVER_URL` for server requests. Set `DATABASE_URL` and the same `JWT_SECRET` used by HTTP. Set Google OAuth credentials if offering Google sign-in.    |
| HTTP      | Set `DATABASE_URL`, `JWT_SECRET`, `INTERNAL_SECRET`, `FRONTEND_URL`, and the public `NEXT_PUBLIC_API_URL`. Render's service URL is the default on Render. Configure SMTP for registration and password reset. Use durable image storage for replaceable containers. |
| WebSocket | Set `DATABASE_URL`, `INTERNAL_SECRET`, `FRONTEND_URL`, and `HTTP_SERVER_URL`. `INTERNAL_SECRET` must match HTTP. Use one instance until room routing and distributed tickets are verified in the target topology.                                                   |

Use a separate random `BFF_CLIENT_SECRET` shared by Next.js and HTTP. In
production the HTTP server refuses to start if it is missing or empty (dev may
leave it unset). On Vercel, the application forwards the platform-provided
client address with a short-lived signature for HTTP rate limiting. On a
self-hosted frontend, set `TRUST_PROXY=true` only when a trusted last proxy
normalizes the forwarded client address and the Next.js server is reachable
solely through that proxy.

Render and Cloud Run use S3-compatible image inputs. On an existing Render
Blueprint, fill the newly added `sync: false` inputs in the service dashboard.
On Cloud Run, use `scripts/deploy-cloudrun.sh help` for Secret Manager access,
Artifact Registry, and the bucket region and endpoint.

The **Production stack E2E** CI job builds the images, boots the migrated
stack, and exercises sign-in, private room creation, an accepted drawing,
a database-backed read, reload, and revocation of an already-open WebSocket
after sign-out. Publish the HTTP server before updating WebSocket instances
so newly issued tickets include session generation and expiry. Restart older
WebSocket instances to close connections opened under the previous protocol.

A hosted rollout also needs a live
check of the configured OAuth callback, email verification and reset,
image upload and retrieval, and access and reconnect from a second room
client. Verify mobile drawing and dialogs using touch input. The local
environment blocked Docker, Chromium, and the production Next build, so
this release candidate has no completed live-stack result yet.

## Verified with real images (2026-10-14)

Built from a clean tree with `docker compose build` (dummy secrets for
interpolation only) and run against disposable PostgreSQL 16
(`postgres:16-alpine`, migrations via `prisma migrate deploy`):

| Check                                                              | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dripl-http-server` boots, `NODE_ENV=production`                   | `/live` 200, DB-backed `/health` 200                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `dripl-ws-server` boots                                            | `/health` 200                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `dripl-dripl-app` (`next start`) serves pages                      | `/` 200, `/login` 200, share-miss renders the error page (BFF reached http-server)                                                                                                                                                                                                                                                                                                                                                                                        |
| Browser QA vs the production stack (`E2E_BASE_URL`, real Chromium) | `smoke` 4/4, `google-oauth` 14/14, `performance` @1,000 passing (load 29,637 / zoom-out 16,250 / pan 16,701 ink — load and zoom-out identical to the dev build, evidencing deterministic rendering across builds). OAuth initiation needs `GOOGLE_CLIENT_ID/SECRET` in the app container (fail-closed to `/login?error=oauth_not_configured` without them). The perf spec targets prod through `?perf=1` (measurement-only instrumentation stays off for default traffic) |
| Anonymous surface                                                  | `/csrf-token` issues, `/api/files` 401, bad register body 403 (CSRF first), share-miss 404, `X-RateLimit-Remaining` present, malformed JSON 500 (pinned contract)                                                                                                                                                                                                                                                                                                         |
| Seeded verified user: login → create → get → ws-ticket             | All 200, including the uniform `{data}` envelope live in the bundle                                                                                                                                                                                                                                                                                                                                                                                                       |
| WS upgrade with valid ticket + allowed origin                      | `101 Switching Protocols` (proves cross-container ticket validation via `INTERNAL_SECRET`)                                                                                                                                                                                                                                                                                                                                                                                |
| WS with bad ticket / missing origin / foreign origin               | Refused (401/403, `ws_origin_rejected`)                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Register without SMTP configured                                   | 500 with `register_error` log naming `SMTP_USER` (deploy must provide mail credentials)                                                                                                                                                                                                                                                                                                                                                                                   |
| `SIGTERM` to ws-server                                             | Exit 0 after draining saves; now logs `ws_server_shutdown` (was silent before)                                                                                                                                                                                                                                                                                                                                                                                            |
| `PORT` env (Render convention)                                     | Honored by both servers (`PORT` first, then `HTTP_PORT`/`WS_PORT`)                                                                                                                                                                                                                                                                                                                                                                                                        |
| `render.yaml` health checks                                        | Point at `/live` (no I/O), not `/health` (DB-backed 503) — a DB blip must not restart processes                                                                                                                                                                                                                                                                                                                                                                           |
| Root `pnpm db:migrate`                                             | Now runs via `@dripl/db` so Prisma finds its config (previously failed config discovery from root). CI deploys with `migrate deploy`; `migrate dev` remains dev-only                                                                                                                                                                                                                                                                                                      |

## Image storage: durability and recovery

In production the HTTP server now refuses to start with local filesystem
image storage unless `ALLOW_FILESYSTEM_IMAGE_STORAGE=true`. Set
`IMAGE_S3_*` (or `IMAGE_FIREBASE_*`) on Render instead, or the deploy fails
loudly at boot rather than losing uploads on the next spin-down.

Recovering images that predate object storage:

1. Do not let the instance restart or spin down. On Render Free there is no
   shell, but a running instance still serves every stored image at
   `GET /api/images/<id>`, and the ids are the `Image.id` rows in Postgres and
   the image URLs saved in canvas content. Download them while it is up.
2. If the files exist somewhere you can reach (a local Docker `image_data`
   volume, a self-hosted disk), migrate them directly:
   `pnpm exec tsx scripts/migrate-images-to-object-store.ts --source <dir>`
   is a dry run; add `--apply` to copy. Each copy is verified by reading it
   back, and the script never deletes the source.
3. Configure the object store first, then deploy. If the new production
   instance fails the storage check, Render keeps the old instance serving;
   images on that old instance survive only until it is replaced.

An image whose instance has already restarted, redeployed or spun down is
gone; no code in this repository can recover it.

After deploying, `GET /metrics` on the HTTP server reports `imageStorage` as
`s3`, `firebase`, `filesystem` or `misconfigured`, which is the quickest way to
confirm the production store without exposing bucket details.

## Provider requirements

Redis (`UPSTASH_*`) enables shared rate limiting, tickets, and room ownership.
Without it, server processes fall back to process-local state. Before using
multiple instances, verify that reconnects reach the room owner, and exercise
the behavior during Redis failure and ownership handover.

Store the Google OAuth client ID and secret on Render’s `dripl-http-server`.
Deploy the HTTP API before the frontend so the new client ID endpoint is
available. Set the frontend’s `HTTP_SERVER_URL` to that API and allowlist the
frontend origin on the HTTP API. In the Google console, register the exact
`${NEXT_PUBLIC_APP_URL}/api/auth/google/callback` for the Render client. A valid id/secret pair is not sufficient — the token endpoint can
report `invalid_grant` for an unregistered callback. `pnpm check:google-oauth`
probes the authorize endpoint and fails on `redirect_uri_mismatch`. At audit
time the localhost callback was registered and
`https://dripl.vercel.app/api/auth/google/callback` was not.

## Not established (do not claim)

- Remote/managed PostgreSQL and real Redis: only disposable local containers
  and unit fakes have run. The two-instance lease proof covers ownership, not
  a hosted topology.
- TLS termination, secret rotation, and backup/restore: no evidence.
- Real SMTP delivery: register was proven to fail loudly without credentials,
  never to deliver with them.
- Browser interaction beyond the e2e suite above: no second-client run, no
  touch input, no mobile, no high-DPI screens.
- Load/latency numbers: the benchmarks in `performance-benchmark.md` are
  synthetic and dev-build browser captures, not production claims.
