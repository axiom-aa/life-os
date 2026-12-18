# lifeos-gateway 0.4.1 (reads, commands and Web Push)

Drop-in replacement for the Home Server placeholder. Node 24 standard library only; no `npm install`.
Started by compose as `node server.js` with this folder mounted read-only at `/app`. Three files: `server.js`, `pg.js` (a small Postgres client), `webpush.js` (RFC 8291 encryption and VAPID).

## Listeners

| Listener | Address (env) | Port | Serves |
|---|---|---|---|
| Public | `PUBLIC_ADDR` (10.250.10.2, `lifeos_public`) | 8787 | `/healthz` (open), the PWA from `STATIC_DIR`, `/api/v1/*` |
| Internal | `INTERNAL_ADDR` (10.250.20.2, `lifeos_internal`) | 8788 | `/internal/ping` and `/internal/deliver`, both with `X-Lifeos-Internal-Key` |

Public rules (contract v1.1.1 §2):
- Everything except `/healthz` needs `Tailscale-User-Login` equal to `LIFEOS_OWNER_LOGIN`. If it's missing the response is 401 `not_on_tailnet`; if it's someone else, 403 `not_owner`.
- `/internal*` and `/whoami` always return 404. There is no identity echo, so `ECHO_ENABLED` is ignored.
- `/api/v1/*` checks both `Sec-Fetch-Site` and `Origin` whenever supplied and requires `X-LifeOS-Client: pwa/x.y.z`. Clients older than 0.2.0 get 403 `client_outdated`.
- GET only. Reads are limited to 120 a minute.
- Allowed parameters: status, area, project, milestone, scheduledFor, limit, cursor, from, to.
- `POST /api/v1/commands` (contract §11):
  - JSON only (415 otherwise), up to 64 KB (413; 16 KB before 0.3.0), 30 a minute.
  - `Idempotency-Key` must be a UUIDv4. The same key with the same payload replays the stored result once, with `replayed: true`; a different payload gets 409 `idempotency_mismatch`. Keys are held in memory for 24 h, as the contract says, and two simultaneous sends with one key run n8n once.
  - Forwarded to `POST $N8N_BASE_URL/webhook/api-command` with the same secret; the body adds `idempotencyKey`, `requestId`, `user` and `clientVersion`.
  - Only a command result (200/202/409/422; from 0.3.0 the status may also be `preview`, contract 1.4) or a contract error passes through. Anything else, or a timeout (25 s), gives a retryable 503 and stores nothing, so the same key can retry. n8n's commands are idempotent.
  - Which commands exist is decided by n8n (`features.commands` in `/session`, and 422 `command_unavailable` otherwise), not by the gateway.
- Reads go to n8n as `POST $N8N_BASE_URL/webhook/api-read` with `X-LifeOS-Gateway-Secret: $GATEWAY_TO_N8N_SECRET`. The body is `{ resource, params, user, requestId, clientVersion, gatewayVersion }`. None of the browser's headers are passed on.
- Only contract-shaped answers from n8n pass through: an envelope (200) or a contract error (4xx with `error.code`). Anything else counts as n8n failing, for example n8n's own "webhook not registered" 404 or "wrong secret" 403 (0.1.1).
- If n8n fails, the gateway serves the last good copy (up to 24 h, held in memory only) marked `stale: true`. With no copy it returns 503 `upstream_unavailable` or `upstream_timeout`, retryable.
- Every API response is `Cache-Control: no-store`. The shell is `no-cache` with an ETag. HTML carries a strict CSP.
- Logs hold ids, routes, status codes and timings only: no titles, no bodies.

Push (0.4.0, contract 1.5, Phase 5 change request §3):
- `GET /api/v1/session` passes n8n's answer through and adds `push: { vapidPublicKey }` beside `features` (or `null` when push isn't set up). Only the public key ever leaves the container.
- `POST /api/v1/push/subscriptions` with the browser's `PushSubscription.toJSON()` (plus optional `replaces`, the old endpoint, after the browser rotates it). Owner identity, same-origin and client-header rules as every API call; 30 a minute; JSON up to 4 KB. The endpoint must be https on one of the four push services (Apple, Google FCM, Microsoft WNS, Mozilla), so the gateway can't be pointed at anything else. Stored in `push_subscriptions` with a coarse device label from the User-Agent ("iPhone · Safari"). With refreshOnly true this checks an existing active owner subscription without inserting or reactivating it. 201 new, 200 refreshed; the answer carries the row's `id`.
- `DELETE /api/v1/push/subscriptions/{id}` revokes it (sets `revoked_at`). 404 if there's no such row.
- `POST /internal/deliver` `{ outboxId, text, route }` from n8n's push adapter. `text` must be one of the fixed phrases (Your briefing is ready · N decision(s) waiting · Your evening review is ready · Life OS test message), up to 120 characters, or the answer is 422 `text_not_allowed`. `route` is today, notifications, decisions, inbox or reviews (anything else becomes today). Sends `{ title: 'Future Self', body: text, route, tag }`, encrypted, to every active subscription and answers `{ devices, sent, failed, revoked, statuses, trackingFailed? }`. A 404 or 410 from a push service revokes that subscription. n8n, not the gateway, decides whether to send and writes `deliveries`.
- Without VAPID settings or a database password, push answers 503 `push_unavailable` and everything else works as in 0.3.0. `/internal/ping` reports `push: "ready"` or the reason it isn't.

## Environment

- Required: `LIFEOS_OWNER_LOGIN`, `N8N_TO_GATEWAY_SECRET`, `PUBLIC_ADDR`, `INTERNAL_ADDR`.
- Optional: `GATEWAY_TO_N8N_SECRET`. Without it the API answers 503 and the PWA shell still loads.
- Optional: `GATEWAY_HC_PING_URL` (healthchecks.io self-ping every 5 min), `N8N_BASE_URL`, `STATIC_DIR`.
- Push (0.4.0): `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (mailto:…), and the database password as `PGPASSWORD` or `LIFEOS_GATEWAY_DB_PASSWORD`. Optional `PGHOST` (postgres), `PGPORT` (5432), `PGUSER` (lifeos_gateway), `PGDATABASE` (lifeos), `LIFEOS_USER_ID` (owner). The settings are checked at start-up and the log says `push ready: N active subscription(s)` or why not.
- Outbound HTTPS to the push services; no TLS to Postgres (it stays on `lifeos_internal`).

## Tests

`node --test` (from this folder). 28 tests against a fake n8n, a temporary static folder, a fake Postgres that speaks the wire protocol (SCRAM login, extended queries), a fake database for the push routes and a fake push service that decrypts each message and checks its VAPID signature. Encryption and SCRAM also match the RFC 8291 and RFC 7677 test vectors byte for byte. Nothing real is contacted, so G1–G5 on the server are the first real test.

## Changes

- **0.4.1 (Dec 2026):** the push allowlist adds "Your weekly review is ready" (Phase 6B); `pg.js` accepts SCRAM-SHA-256 only (cleartext and MD5 password requests are refused). Nothing else changes.
- **0.4.0 (15 Dec 2026):** Web Push (Phase 5 stage 5C): the push routes and the session's `push` above, contract 1.5.0. Reads and commands unchanged.
- **0.3.0 (27 Nov 2026):** for PWA 0.5.0 (P2d, import from another AI chat). Command bodies up to 64 KB, as contract §2 always said (was 16 KB, too small for a pasted chat answer), and `preview` accepted as a command result status (contract 1.4). Reads unchanged.
- **0.2.0 (26 Nov 2026):** the command route (P2), described above. Reads are unchanged.
- **0.1.1 (26 Nov 2026):** n8n answers that aren't contract-shaped are treated as n8n failing (stale copy or retryable 503), never passed to the app raw.
- **0.1.0 (25 Nov 2026):** first real gateway (P1 read-only).
