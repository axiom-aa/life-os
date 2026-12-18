# Key decisions

A selection from the project's decision log. Each was made deliberately and is not re-opened without new evidence.

| # | Decision | Why |
|---|---|---|
| 1 | **The model never decides authority, dates or arithmetic.** It extracts, judges similarity, estimates hours and writes sentences; code sets authority levels, computes capacity, dates, scores and feasibility | Models are good at judgement and bad at being consistently right about numbers and permissions |
| 2 | **Agreement is not authorisation.** Saying "yes" in a chat never changes a due date or commitment; an explicit instruction with a value authorises that one change | Prevents an assistant's suggestion becoming a recorded commitment |
| 3 | **Only the user can commit.** Assistant-suggested goals and tasks are held back and listed, never recorded | Avoids filling the system with things I never said I'd do |
| 4 | **Confirm only after verifying:** write, read back, then report | A timeout or partial write must never be reported as success |
| 5 | **Every model reason that states a fact is checked** (blocked, no capacity, needs peak hours, repeated deferral); two invalid answers → deterministic fallback | A briefing must always arrive and never contain a false claim |
| 6 | **One sender, outbox first, three unsolicited messages a day** | Notification fatigue kills personal systems; one choke point makes the budget enforceable |
| 7 | **Push text is one of a few fixed phrases**, enforced twice | Lock screens are public; no record text ever leaves through push |
| 8 | **Notion is scaffolding, the PWA is the product.** Telegram was dropped for an installable PWA | One interface, one approval engine, one message budget |
| 9 | **Progress is five separate measures, never merged**, with observed outcome first | A single percentage hides whether anything actually changed |
| 10 | **Banking:** a milestone's estimated hours are frozen when it completes; corrections are explicit events with reasons | Re-planning lengthens the road; it must never shrink what's done |
| 11 | **History is append-only**, and unexplained changes are recorded as unexplained | Trustworthy history beats tidy history |
| 12 | **Gate phases on real-use evidence.** The conversational interface waits until the daily loop survives a real week | The biggest risk is data entry, not features |
| 13 | **Portability:** no `$env`, no unverified community nodes, no local-disk or shell nodes in n8n | The whole system must move to another host by restore |
