UPDATE outbox SET read_at = coalesce(read_at, now())
WHERE id = $1::uuid AND user_id = $2 AND NOT is_test
  AND status NOT IN ('cancelled','suppressed_dedupe')
  AND created_at > now() - interval '30 days'
RETURNING id, read_at;
