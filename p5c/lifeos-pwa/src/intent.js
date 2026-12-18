/**
 * User intents (fix B7). One Idempotency-Key per intent, created when the person acts and reused on every
 * retry of that intent. While an intent is in flight a second trigger returns the same promise, so a
 * double tap sends one request even if the button could not be disabled in time.
 */
import { uuid } from './api.js';

export function createIntents(client) {
  const inFlight = new Map();   // intent id -> promise
  const keys = new Map();       // intent id -> idempotency key, kept for retries

  /**
   * @param {string} id      stable id for what the person is doing, e.g. "task.complete:<taskId>"
   * @param {object} payload { command, args, expected, reason }
   */
  function run(id, payload) {
    if (inFlight.has(id)) return inFlight.get(id);
    if (!keys.has(id)) keys.set(id, { key: uuid(), payload: JSON.stringify(payload) });
    const entry = keys.get(id);
    // A changed payload is a new intent (e.g. the person edited the minutes): new key.
    if (entry.payload !== JSON.stringify(payload)) { entry.key = uuid(); entry.payload = JSON.stringify(payload); }
    const p = client.command(payload, entry.key)
      .then(result => {
        // Finished one way or the other: the next action is a new intent.
        if (result && result.status !== 'unverified') keys.delete(id);
        return result;
      }, err => {
        if (!err?.retryable) keys.delete(id);   // retryable failures keep the key for "Try again"
        throw err;
      })
      .finally(() => inFlight.delete(id));
    inFlight.set(id, p);
    return p;
  }

  return {
    run,
    busy: id => inFlight.has(id),
    anyBusy: () => inFlight.size > 0,
    keyFor: id => keys.get(id)?.key ?? null,
    forget: id => keys.delete(id)
  };
}
