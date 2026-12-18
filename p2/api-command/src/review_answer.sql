WITH target AS (
  SELECT id, closed_at, answer FROM review_items
  WHERE user_id = $1 AND review_date = $2::date AND task_id = $3::uuid AND is_test = $5::boolean),
u AS (
  UPDATE review_items r SET answer = $4, answered_at = now(),
    classification = CASE $4 WHEN 'more_important' THEN 'reprioritisation' WHEN 'bigger' THEN 'bad_planning' WHEN 'avoiding' THEN 'avoidance'
      WHEN 'out_of_time' THEN CASE WHEN r.day_over_capacity IS FALSE THEN 'failure' ELSE 'bad_planning' END END
  FROM target t WHERE r.id = t.id AND t.closed_at IS NULL
  RETURNING r.answer, r.classification)
SELECT EXISTS (SELECT 1 FROM target) AS found,
  EXISTS (SELECT 1 FROM target WHERE closed_at IS NOT NULL) AS closed,
  EXISTS (SELECT 1 FROM target WHERE answer = $4) AS same,
  (SELECT row_to_json(u) FROM u) AS updated;
