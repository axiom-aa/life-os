# Workflows

Twenty workflows run in a self-hosted n8n (2.x, Postgres-backed). Eighteen are Life OS; two keep the server honest.
All Notion calls are raw HTTP with an explicit `Notion-Version` header; all model calls are HTTP requests to the
Anthropic Messages API with JSON-schema structured output (no agent nodes).

## Capture and understanding

Source: [`p3/`](../p3) (Code nodes as `.js` files; `node p3/build.mjs` rebuilds importable workflows).

| Workflow | What it does | Nodes |
|---|---|---|
| `01_conversation_sync` | Receives an AI chat from the bookmarklet, skips duplicates by content hash, has the LLM extract goals, tasks, decisions and ideas, validates them in code and saves each to Notion | Webhook (header auth), Code, Crypto, Notion, If, Respond to Webhook, HTTP Request, Loop Over Items, Execute Workflow, Wait, Stop and Error |
| `sub_reconcile_item` | Decides per item: create, update, merge, Inbox or approval queue. Code sets authority; the model only judges similarity | Execute Workflow Trigger, Code, If, HTTP Request, Edit Fields |
| `import_chat` | Imports goals, projects, tasks and decisions from another AI chat; reconciles each, plans new goals, retries timed-out writes | Execute Workflow Trigger, Code, HTTP Request, Execute Workflow, If, Wait |

## Planning

| Workflow | What it does | Nodes |
|---|---|---|
| `sub_decompose_goal` | Turns a goal into 3–7 weighted milestones and first tasks; code computes dates and feasibility; queues the plan for approval | Execute Workflow Trigger, Manual Trigger, Code, HTTP Request, If, Edit Fields |
| `04_goal_decomposer` | Manual entry point to plan one goal | Manual Trigger, Code, Execute Workflow, If, No Operation, Stop and Error |
| `04b_apply_plan` | Every 15 min applies one decided plan: creates, links, reads back, records history. Re-runs never duplicate | Schedule Trigger, Manual Trigger, Code, HTTP Request, If, Switch, Execute Workflow, Postgres, Stop and Error |
| `api_goal_plan` | Runs the planner when "Plan this goal" is tapped in the app | Execute Workflow Trigger, Execute Workflow, Code |

## App backend

| Workflow | What it does | Nodes |
|---|---|---|
| `api-read` | Every read-only view of the app, shaped to the API contract; unknown sensitivity fails closed | Webhook (header auth), Code, HTTP Request (paginated), Postgres, If, Respond to Webhook |
| `api-command` | Every write from the app, with compare-and-set and read-back | Webhook (header auth), Code, HTTP Request, If, Execute Workflow, Postgres, Respond to Webhook |

## Progress tracking

| Workflow | What it does | Nodes |
|---|---|---|
| `sub_record_event` | Appends history events to Postgres (append-only; retries can't duplicate) | Execute Workflow Trigger, Code, If, Postgres, Edit Fields |
| `sub_bank_milestone` | Freezes a finished milestone's estimated hours, reads back, records the event | Execute Workflow Trigger, Code, HTTP Request, If, Execute Workflow, Edit Fields |
| `sub_scope_command` | Milestone and outcome commands: check, write, read back, log; replays a repeated request | Execute Workflow Trigger, Code, Postgres, Switch, Execute Workflow, HTTP Request, If, Edit Fields |
| `nightly_progress_snapshot` | 02:20 snapshot of every goal, diff against last night, flag changes with no recorded reason, bank finished milestones | Schedule Trigger, Manual Trigger, Execute Workflow Trigger, Code, HTTP Request, If, Wait, Postgres, Execute Workflow, Stop and Error |

## Daily loop and messaging

| Workflow | What it does | Nodes |
|---|---|---|
| `05_daily_briefing` | 06:30: capacity, priority scores in code, LLM top 3 with every reason checked, stores the briefing, schedules the top 3, sends it | Schedule Trigger, Manual Trigger, Code, HTTP Request, If, Postgres, Execute Workflow, Stop and Error, No Operation |
| `sub_send_message` | The only sender: outbox first, then dedupe, quiet time and the 3-a-day budget; email and push | Execute Workflow Trigger, Code, Postgres, If, Send Email (SMTP), HTTP Request |
| `05b_release_outbox` | Every 15 min sends held messages whose time has come | Schedule Trigger, Postgres, If, Execute Workflow, No Operation |
| `06_end_of_day_review` | 20:30: stores the day's planned tasks for review and sends one push. No AI | Schedule Trigger, Manual Trigger, Code, HTTP Request, Postgres, If, Execute Workflow, Stop and Error, No Operation |
| `sub_close_review` | Before each briefing: closes earlier days, classifies misses, raises Defer Counts, writes the review, escalates at 5 deferrals | Execute Workflow Trigger, Code, Postgres, If, HTTP Request |
| `07_weekly_review` *(built, awaiting deploy)* | Sunday 19:00: ten-question weekly review; numbers in code, sentences by the model | Source in `p6b/` |

## Server reliability

| Workflow | What it does | Nodes |
|---|---|---|
| `Heartbeat` | Pings healthchecks.io so a silent n8n is noticed | Schedule Trigger, HTTP Request |
| `Server error alerts` | Error workflow for every other workflow; posts failures to a Telegram alert bot | Error Trigger, Telegram |

## House rules every workflow follows

- `user_id` in every subworkflow call; a Context node holds constants; no names or personal data in prompts.
- Every subworkflow ends in a fixed-shape output, so callers never guess.
- Reads that must succeed: *Stop on error + Retry On Fail*. Per-item writes that must not stop a run: an explicit
  retry pass (n8n's Retry On Fail does nothing on a node set to *Continue on error*).
- Put the cause in the first line of a thrown error (n8n shows only the first line).
- Never use `0` for "unknown" where 0 is real; test missing values with `=== null`.
- Scheduled workflows ping healthchecks.io (`/fail` on a problem) and report to the error workflow.
- Successful production runs that touch personal data aren't saved.
