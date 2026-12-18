# Architecture

## Components

| Component | Runs on | Role |
|---|---|---|
| Notion | SaaS | System of record: 18 relational databases (goals, milestones, projects, tasks, decisions, commitments, inbox, decision queue, reviews, capacity, rewards, …). Formulas and rollups compute progress; n8n never recomputes it |
| n8n 2.x | Home server (Docker), Postgres-backed | All business logic, authority rules and Notion access. 20 workflows |
| PostgreSQL `lifeos` | Same Docker host | History (`planning_events`, `progress_snapshots`), `briefings`, `outbox`/`deliveries`, `review_items`, `weekly_reviews`, `push_subscriptions` |
| `lifeos-gateway` | Container, Node standard library | Serves the PWA, authenticates by Tailscale identity, forwards reads/commands to n8n, sends Web Push |
| PWA "Future Self" | Phone and PC browsers | Today, goals, tasks, decisions, inbox, notifications, reviews; every write command |
| Claude API | Anthropic | Extraction, reconciliation (similarity only), goal decomposition, daily and weekly review sentences |

## Request paths

```mermaid
sequenceDiagram
  participant P as PWA (phone)
  participant G as lifeos-gateway
  participant N as n8n api-command
  participant DB as Notion
  P->>G: POST /api/v1/commands (Idempotency-Key, expected values)
  G->>G: Tailscale identity = owner? same-origin? rate limit? key seen?
  G->>N: webhook + shared secret (no browser headers)
  N->>DB: read record, compare expected (409 if changed)
  N->>DB: write
  N->>DB: read back
  N-->>G: result { status, verifiedWhat }
  G-->>P: result (stored 24 h for replay)
```

## Trust boundary

- The PWA is **tailnet-only** (Tailscale Serve). Serve adds `Tailscale-User-Login` and strips client copies, so the
  gateway accepts a request only when that header equals the owner's login. No passwords, cookies or tokens exist.
- Other containers could forge that header if they could reach the gateway, so it has **two listeners on two Docker
  networks**: a public one only Serve reaches, and an internal one (shared with n8n and Postgres) that ignores identity
  headers and requires a separate secret.
- n8n's webhooks are publicly reachable for the capture bookmarklet, so every API webhook requires a header secret only
  the gateway holds.
- Postgres roles are least-privilege: n8n may update only specific columns; the gateway can touch only
  `push_subscriptions`; history and outbox rows can be deleted only when marked as test rows (trigger-enforced).
- The VAPID private key lives only in the gateway container.

## Data rules

- **Null means unknown, never zero.** Every nullable number is `null` when unknown; 0 is a real value.
- **Fail closed on sensitivity.** A record whose Effective Sensitivity can't be read is left out and counted.
- **No recomputation outside Notion** for progress figures; the PWA converts hours to pixels and nothing more.
- **Unexplained is a state.** A change with no recorded reason is shown as such; nothing invents a reason.

## Schedules (Europe/London)

| Time | Workflow |
|---|---|
| 02:20 | `nightly_progress_snapshot` |
| 03:00–04:59 | Reserved for server backups (no Life OS jobs) |
| 06:30 | `sub_close_review`, then `05_daily_briefing` |
| every 15 min | `04b_apply_plan`, `05b_release_outbox` |
| 20:30 | `06_end_of_day_review` |
| Sunday 19:00 | `07_weekly_review` (awaiting deploy) |
