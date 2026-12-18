# Incident notes

Short write-ups of real failures, what caused them and the rule each one produced.

## 2026-12-15 · First evening review failed: "permission denied for table review_items"

**What happened.** The 20:30 run of the newly published `06_end_of_day_review` failed on its first night.
**Cause.** Its upsert's `ON CONFLICT … DO UPDATE` also set `day_over_capacity`, a column the n8n database role is
deliberately not allowed to update (column-level grants). Tests had run the insert path but never the conflict path
under the production role.
**Fix.** The column now keeps its first value; the statement was tested with test rows under the real role, published
the same evening (22:09), and the day's review was run by hand: 3 rows stored, push delivered.
**Rule.** Run every write statement of a new workflow under the production role before publishing, including
`ON CONFLICT DO UPDATE` paths.

## 2026-11 to 12 · Notion slowdowns (503s, timeouts, two-minute responses)

**What happened.** Several workflows failed or reported misleading errors during Notion slow periods; one timeout was
reported as "schema does not match" because the error came through as data.
**Cause.** n8n's *Retry On Fail* does nothing on a node set to *Continue on error*: the error is returned as data, so
no retry happens.
**Fix and rule.** Two patterns only: reads that must succeed use *Stop on error + Retry On Fail* (3 × 5 s) so the run
fails loudly with the real error; per-item writes that must not stop a run use an explicit retry pass (find failed
items → wait → retry). Every new workflow's reads use one of them.

## 2026-12-16 · One of three tasks kept yesterday's date

**What happened.** The briefing's `Write Scheduled For` PATCH timed out after 60 s on one of the top 3 tasks. The
briefing was stored and sent, the run ended in error, and an alert fired as designed.
**Consequence.** The evening review lists only tasks scheduled or due that day, so the task dropped out of that night's
review.
**Fix (queued).** An explicit retry pass on failed writes, the same pattern as above.

## 2026-11-28 · Import landed decision alternatives in the wrong field

**What happened.** On a phone test of "import from another AI chat", decisions' alternatives were written into
*Chosen Option*.
**Cause.** A mapping bug: the reconciler writes an item's `detail` there, and the import passed alternatives as
`detail`.
**Fix.** Decisions go to the reconciler without `detail`; alternatives are written by the import as a follow-up.
Re-run passed the same day.
