# Life OS

**A self-hosted planning system that turns what I commit to in AI chats into a realistic daily plan.**

**Live demo:** [axiom-aa.github.io/life-os](https://axiom-aa.github.io/life-os/) — the app runs in your browser with synthetic data · **Tests:** `sh test.sh`

**Stack:** JavaScript (Node gateway, PWA, n8n workflows) · Python (generation and review tooling) · SQL / PostgreSQL (history, briefings, outbox) · Bash/Shell (build and test scripts) · Docker on a Debian home server · n8n · Notion API · Tailscale

> AI chats are where intentions are generated. Life OS is where they get arbitrated against the finite capacity of an actual life.

I use Claude and ChatGPT to think through goals, plans and decisions, and those conversations used to evaporate. Life OS captures them, reconciles them against everything I've already committed to, plans the work against my real weekly capacity, and runs a daily loop: a **06:30 briefing** with the three things worth doing today and why, and a **20:30 review** that asks why the rest didn't happen and learns from the answer.

Parts of it have been in daily use since November 2026, and the full daily loop since mid-December. The core is live; later phases are designed and gated on real-use evidence (see [Status](#status-and-roadmap)).

| Today (06:30 briefing) | Evening and weekly review | Goals |
|---|---|---|
| ![Today](docs/screenshots/mobile-today.png) | ![Review](docs/screenshots/mobile-reviews.png) | ![Goals](docs/screenshots/mobile-goals.png) |

---

## What it does

1. **Capture.** A bookmarklet sends any AI conversation to a webhook. An LLM extracts goals, tasks, decisions, commitments and ideas into a strict JSON schema; code validates every item before anything is written.
2. **Reconcile.** Each item is matched against existing records (create, update, merge, send to Inbox, or queue for approval). The model only judges similarity; **code decides what is allowed to change**.
3. **Plan.** A goal becomes 3–7 weighted milestones and first tasks. The model estimates hours; **code computes dates and feasibility** from my capacity profile. The plan waits for my approval, then is applied, read back and verified.
4. **Brief.** Every morning the system works out today's capacity, scores every live task in code, asks the model for a top 3 with reasons, and **checks every reason against the numbers** (a task can only be "blocked" if it is blocked). Two invalid answers → it falls back to the score order, so a briefing always arrives.
5. **Review.** At 20:30 it lists what was planned and not done; I answer why (ran out of time, something more important, bigger than expected, avoiding it). Each miss is classified by rule, Defer Counts rise, and a task deferred 5 times escalates to a decision.
6. **Track progress honestly.** Five separate measures (observed outcome, weighted milestones, estimated scope, planned work, actual effort), a nightly snapshot, and an append-only history. A change made with no recorded reason is shown as exactly that: *"Changed directly in Notion; no reason recorded."*

## Architecture

```mermaid
flowchart LR
  subgraph Sources
    AI[AI chats<br/>Claude · ChatGPT] -->|bookmarklet| WH
  end
  subgraph Server["Home server (Debian + Docker)"]
    WH[n8n webhook] --> EX[Extract + validate<br/>LLM, JSON schema]
    EX --> RC[Reconcile<br/>code sets authority]
    RC --> N[(Notion<br/>18 databases)]
    PL[Plan / apply<br/>decomposer] <--> N
    BR[06:30 briefing<br/>score in code, LLM top 3] --> N
    RV[20:30 review / 06:30 close] --> N
    BR & RV --> OB[sub_send_message<br/>outbox-first, 3/day budget]
    N <--> PG[(Postgres lifeos<br/>history · briefings · outbox)]
    OB --> PG
    GW[lifeos-gateway<br/>Node, Tailscale identity] -->|reads / commands| API[n8n api-read / api-command]
    API <--> N
    OB -->|/internal/deliver| GW
  end
  OB -->|email| Mail[Gmail]
  GW -->|Web Push| Phone[PWA on phone / PC]
  Phone -->|tailnet only| GW
```

More: [docs/architecture.md](docs/architecture.md) · every workflow and its nodes: [docs/workflows.md](docs/workflows.md)

## Engineering highlights

- **LLMs propose, code decides.** Structured output with JSON Schema; enums built from the live data (the briefing's task keys are an enum of the candidate pool, so the model cannot name a task that isn't there); validators that reject false reasons; deterministic fallbacks. Authority levels are set per action type in code, never by the model.
- **Write → read back → confirm.** Every write to Notion is read back before it is reported as done. A timeout doesn't prove nothing was written, so the read-back decides between `applied`, `unverified` and `failed`.
- **Idempotent and replay-safe.** Plan application re-runs without duplicates (every record carries a plan reference); commands carry a UUIDv4 idempotency key that doubles as the history event's request id; Postgres unique indexes make retries harmless.
- **Privacy by destination.** Records carry an *Effective Sensitivity*; anything unknown fails closed. Private items appear in the app but never in email; push notifications are one of five fixed phrases, checked in n8n and again by the gateway (422 otherwise).
- **Security without a login system.** The PWA is tailnet-only; the gateway trusts Tailscale identity headers and is split across two Docker networks so no other container can forge them. Least-privilege Postgres roles with column-level grants; history tables are append-only by trigger.
- **Message budget.** At most three unsolicited messages a day. Every message is stored in an outbox first, then claimed atomically, de-duplicated, held for quiet time or the next slot, and delivered by email and Web Push (RFC 8291 encryption, VAPID).
- **Operated like a service.** Versioned API contract (now v1.7), JSON Schemas for every response, ~250 automated tests, healthchecks and error alerting on every scheduled workflow, nightly encrypted backups with a tested restore, and written incident notes ([docs/incidents.md](docs/incidents.md)).

## Tech stack

**n8n** (self-hosted, 20 workflows) · **JavaScript / Node.js** (n8n Code nodes, gateway on the standard library only, PWA + service worker) · **PostgreSQL** (SQL, PL/pgSQL triggers) · **Notion API** (relational schema, formulas, rollups) · **Anthropic Claude API** (structured outputs) · **Docker Compose** · **Tailscale** · **Web Push / VAPID** · **Bash** · **Python** · healthchecks.io

## How it was built

I designed the system and directed AI coding agents (Claude, and Codex when Claude was at its usage limit) to write much of the implementation. My part: the product and architecture decisions, the specifications and API contract, reviewing every change (for example, requiring six fixes to Codex's push sender before it shipped), testing against live data, and deploying and operating it. The design docs and decision log are what kept agent-written code consistent across ten build phases.

## Status and roadmap

| Phase | What | State |
|---|---|---|
| 1 | Notion schema: 18 databases, 12 life Areas, allocation and sensitivity model | ✅ Live |
| 2–3 | Capture pipe, LLM extractor and reconciler | ✅ Live |
| 4 | Goal decomposer and verified apply step | ✅ Live |
| Progress | Banking, observed outcomes, nightly snapshot, append-only history | ✅ Live |
| PWA P0–P3 | Gateway, read views, every write command, import from other AI chats, push | ✅ Live |
| 5 | 06:30 daily briefing, outbox, email + push delivery | ✅ Live (acceptance week running) |
| 6A | 20:30 evening review, morning close, escalation | ✅ Live |
| 6B | Sunday weekly review (ten questions, drift report) | 🧪 Built and tested; awaiting deploy |
| 6C | Reward triggers (frequency, streak, consistency) | 📐 Designed |
| 7 | Apply step for review decisions, costed rewards | 📐 Designed |
| 9 | "Future Self": a conversational interface over the same engine | 📐 Designed; gated on the daily loop surviving real use |

## Repository map

Folders follow the build phases. The live n8n workflows are the source of truth for what runs; this repo holds the editable source of every Code node, the gateway, the PWA and their tests.

| Folder | What |
|---|---|
| [`p5c/lifeos-gateway/`](p5c/lifeos-gateway) | Gateway 0.4.1: Node standard library, Tailscale identity, rate limits, idempotency, Web Push |
| [`p5c/lifeos-pwa/`](p5c/lifeos-pwa) | The PWA ("Future Self" 0.8.0). Demo mode by default |
| [`p5c/schemas/v1/`](p5c/schemas/v1) | JSON Schemas for every API response and command |
| [`p5/`](p5) | `05_daily_briefing`: capacity, scoring, model request, validator, write path |
| [`p5b/`](p5b) | `sub_send_message` and `05b_release_outbox`: outbox, budget, push adapter |
| [`p6/`](p6) · [`p6b/`](p6b) | Evening review + morning close · weekly review |
| [`phase4/`](phase4) | Goal decomposer and plan apply step |
| [`p3/`](p3) | Capture and understanding: `01_conversation_sync` (LLM extraction, validation) and `sub_reconcile_item` (matching and authority rules). Each Code node is a `.js` file in `src/` |
| [`p1/api-read/`](p1/api-read) · [`p2/api-command/`](p2/api-command) | The app's read and command APIs |
| [`p2d/import_chat/`](p2d/import_chat) | Import goals and plans from another AI chat |
| [`s4/`](s4) · [`s5/`](s5) · [`s6/`](s6) | Progress tracking: banking and commands, nightly snapshot, apply-step history |
| [`p5c/verification/`](p5c/verification) | Regression runner, schema generation, review harness |
| [`docs/`](docs) | Architecture, workflows, decisions, incidents |

## Running the tests

```sh
sh test.sh   # Node 22+ and Python 3; no network, credentials or real data needed
```

~250 tests ([details](docs/testing.md)): briefing 29, sender 10, api-read 19, api-command 46, gateway 28, PWA 56, PWA review 11, evening review 11, weekly review 9, decomposer 30, import 6. The progress suites (another ~115 tests) also need a local PostgreSQL.

Try the app locally: `cd p5c/lifeos-pwa && python3 -m http.server` and open http://localhost:8000 (demo mode, synthetic data).

---

*All data in this repository is synthetic. Credentials are referenced by name only; IDs have been replaced.*
