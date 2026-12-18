
-- planning_events: append-only record of why planning inputs changed
CREATE TABLE planning_events (
  event_id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           text        NOT NULL,
  occurred_at       timestamptz NOT NULL DEFAULT now(),
  detected_on       date,                                   -- set only by the nightly diff
  kind              text        NOT NULL CHECK (kind IN (
                      'plan_applied','plan_revised','milestone_added','milestone_removed',
                      'estimate_revised','completion_changed','banked','banked_corrected',
                      'reopened','rebanked','obsolete_adjusted','outcome_observed',
                      'display_rescaled','unexplained_change','explanation_added')),
  source            text        NOT NULL CHECK (source IN (
                      'pwa','decomposer','apply_workflow','banking_step','snapshot_detected','manual_test')),
  actor             text        NOT NULL CHECK (actor IN ('owner','system')),
  goal_id           uuid,
  milestone_id      uuid,
  field             text,
  before            jsonb,
  after             jsonb,
  reason            text CHECK (reason IS NULL OR length(btrim(reason)) BETWEEN 1 AND 500),
  note              text CHECK (note IS NULL OR length(note) <= 500),   -- system facts, never a reason
  explains_event_id uuid REFERENCES planning_events(event_id),
  plan_id           text,
  decision_row_id   uuid,
  request_id        uuid,
  is_test           boolean     NOT NULL DEFAULT false,
  schema_version    smallint    NOT NULL DEFAULT 1,
  CHECK (kind <> 'unexplained_change' OR (reason IS NULL AND source = 'snapshot_detected' AND detected_on IS NOT NULL)),
  CHECK (kind <> 'explanation_added'  OR (reason IS NOT NULL AND explains_event_id IS NOT NULL)),
  CHECK (kind NOT IN ('banked_corrected','obsolete_adjusted','reopened') OR source <> 'pwa' OR reason IS NOT NULL),
  CHECK (goal_id IS NOT NULL OR milestone_id IS NOT NULL OR kind = 'explanation_added')
);
CREATE INDEX planning_events_goal_time ON planning_events (user_id, goal_id, occurred_at);
CREATE INDEX planning_events_milestone_time ON planning_events (milestone_id, occurred_at);
-- one event per command per record and kind: retries cannot duplicate
CREATE UNIQUE INDEX planning_events_request_once
  ON planning_events (request_id, kind, coalesce(milestone_id, goal_id)) WHERE request_id IS NOT NULL;
-- one unexplained_change per record, field and night
CREATE UNIQUE INDEX planning_events_unexplained_once
  ON planning_events (user_id, coalesce(milestone_id, goal_id), field, detected_on)
  WHERE kind = 'unexplained_change';

CREATE FUNCTION planning_events_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND OLD.is_test THEN RETURN OLD; END IF;   -- test rows may be removed
  RAISE EXCEPTION 'planning_events is append-only';
END $$;
CREATE TRIGGER planning_events_no_change BEFORE UPDATE OR DELETE ON planning_events
  FOR EACH ROW EXECUTE FUNCTION planning_events_append_only();

-- progress_snapshots: what Notion held and showed, once a night per goal
CREATE TABLE progress_snapshots (
  user_id        text        NOT NULL,
  goal_id        uuid        NOT NULL,
  snapshot_date  date        NOT NULL,                       -- Europe/London date
  taken_at       timestamptz NOT NULL DEFAULT now(),
  inputs         jsonb       NOT NULL,                       -- plain values (§7.2)
  notion_values  jsonb       NOT NULL,                       -- formula/rollup values as read; null where unreadable
  is_test        boolean     NOT NULL DEFAULT false,
  schema_version smallint    NOT NULL DEFAULT 1,
  PRIMARY KEY (user_id, goal_id, snapshot_date)
);

-- goal_display: the fixed track scale (Progress Model §7)
CREATE TABLE goal_display (
  user_id     text        NOT NULL,
  goal_id     uuid        NOT NULL,
  track_hours numeric(8,2) NOT NULL CHECK (track_hours > 0),
  set_on      date        NOT NULL,
  reason      text        NOT NULL CHECK (reason IN ('first_plan','first_snapshot','rescaled')),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, goal_id)
);

GRANT SELECT, INSERT ON planning_events, progress_snapshots TO lifeos_n8n;
GRANT DELETE ON planning_events, progress_snapshots TO lifeos_n8n;   -- test rows only (trigger enforces for events)
GRANT SELECT, INSERT, UPDATE ON goal_display TO lifeos_n8n;
GRANT USAGE ON SCHEMA public TO lifeos_n8n;
-- lifeos_gateway gets nothing here: history reaches the PWA through n8n's api_read.
