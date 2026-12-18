// PWA 0.7.0 (Phase 6A): the evening review screen, against the demo backend.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeBackend } from '../src/fakebackend.js';
import * as V from '../src/views.js';
const today = '2026-12-15';
function setup(o = {}) {
  const b = createFakeBackend({ today, ...o });
  const session = b.session();
  const state = { session, views: { reviews: { status: 'ready', env: b.read('views/reviews').body } } };
  const ctx = { features: session.features, tz: 'Europe/London', longDate: 'Tuesday 15 December', can: c => session.features.commands.includes(c), busy: () => false, push: { state: 'off' } };
  const refresh = () => { state.views.reviews.env = b.read('views/reviews').body; };
  return { b, state, ctx, refresh, data: () => state.views.reviews.env.data };
}
test('reviews is on in 1.6 with its two commands', () => {
  const { b } = setup();
  const s = b.session();
  assert.equal(s.features.views.reviews, true);
  assert.ok(s.features.commands.includes('review.answer') && s.features.commands.includes('task.logMinutes'));
});
test('open review: four answers per open task, Done button, no answers for done tasks', () => {
  const x = setup();
  const h = V.reviewsView(x.state, x.ctx);
  assert.match(h, /Evening review/); assert.match(h, /to answer/);
  const open = x.data().tasks.filter(t => !t.completed);
  assert.ok(open.length >= 1);
  for (const lbl of ['Ran out of time', 'Something more important came up', 'Turned out bigger', 'Avoiding it']) assert.match(h, new RegExp(lbl));
  assert.equal((h.match(/data-action="review-answer"/g) || []).length, open.length * 4);
  assert.match(h, /data-action="task-complete"/);
});
test('answering marks the chosen answer pressed and counts it; changing it replaces it', () => {
  const x = setup();
  const t = x.data().tasks.find(t => t.canAnswer);
  const r = x.b.command({ command: 'review.answer', args: { date: x.data().date, taskId: t.ref.id, answer: 'bigger' } }, 'k1');
  assert.equal(r.body.status, 'recorded'); assert.equal(r.body.verifiedWhat, 'Answer saved: Turned out bigger');
  x.refresh();
  assert.equal(x.data().counts.answered, 1);
  assert.match(V.reviewsView(x.state, x.ctx), /class="chip selected"[^>]*data-answer="bigger"[^>]*aria-pressed="true"/);
  x.b.command({ command: 'review.answer', args: { date: x.data().date, taskId: t.ref.id, answer: 'avoiding' } }, 'k2'); x.refresh();
  assert.equal(x.data().tasks.find(y => y.ref.id === t.ref.id).answer, 'avoiding');
  assert.equal(x.b.command({ command: 'review.answer', args: { date: x.data().date, taskId: t.ref.id, answer: 'done' } }, 'k3').status, 400);
});
test('completing a task moves it to Done and asks for minutes when none were logged; logging them clears it', () => {
  const x = setup();
  const t = x.data().tasks.find(t => t.canAnswer);
  x.b.command({ command: 'task.complete', args: { taskId: t.ref.id, actualMinutes: null }, expected: t.expected }, 'c1'); x.refresh();
  const after = x.data().tasks.find(y => y.ref.id === t.ref.id);
  assert.equal(after.completed, true); assert.equal(after.needsMinutes, true); assert.equal(after.canAnswer, false);
  assert.match(V.reviewsView(x.state, x.ctx), /data-action="log-minutes"/);
  const r = x.b.command({ command: 'task.logMinutes', args: { taskId: t.ref.id, actualMinutes: 35 }, expected: { actualMinutes: null } }, 'm1');
  assert.equal(r.body.status, 'applied'); x.refresh();
  assert.equal(x.data().tasks.find(y => y.ref.id === t.ref.id).needsMinutes, false);
  assert.doesNotMatch(V.reviewsView(x.state, x.ctx), /data-action="log-minutes"/);
  assert.equal(x.b.command({ command: 'task.logMinutes', args: { taskId: t.ref.id, actualMinutes: 5 }, expected: { actualMinutes: null } }, 'm2').status, 409);
});
test('without the commands nothing is actionable; not-ready and closed days explain themselves; repeated deferral is called out', () => {
  const x = setup();
  assert.doesNotMatch(V.reviewsView(x.state, { ...x.ctx, can: () => false }), /data-action=/);
  x.state.views.reviews.env.data = { ...x.data(), state: 'not_ready', tasks: x.data().tasks.map(t => ({ ...t, canAnswer: false })) };
  assert.match(V.reviewsView(x.state, x.ctx), /questions open at 20:30/);
  assert.doesNotMatch(V.reviewsView(x.state, x.ctx), /review-answer/);
  x.state.views.reviews.env.data = { ...x.data(), state: 'closed' };
  assert.match(V.reviewsView(x.state, x.ctx), /closed and counted/);
  const t = { ...x.data().tasks[0], completed: false, deferCount: 3, canAnswer: true };
  x.state.views.reviews.env.data = { ...x.data(), state: 'open', tasks: [t] };
  assert.match(V.reviewsView(x.state, x.ctx), /Planned and not done 3 times before/);
});
test('hostile text is escaped in the review', () => {
  const x = setup({ scenario: 'xss' });
  const h = V.reviewsView(x.state, x.ctx);
  assert.doesNotMatch(h, /<img src=x/);
});
test('log-minutes dialog: required whole number, Save', () => {
  const x = setup();
  const t = x.data().tasks[0];
  const h = V.modalView({ type: 'log-minutes', id: t.ref.id, title: t.ref.title }, x.state, x.ctx);
  assert.match(h, /data-form="log-minutes"/); assert.match(h, /name="actualMinutes"[^>]*required/); assert.match(h, />Save</);
});

// ---- 0.8.0 (Phase 6B): the weekly review on the Review screen
test('weekly review card: lead, recommendations, ten questions, numbers; private refs marked; none → no card', () => {
  const x = setup();
  const h = V.reviewsView(x.state, x.ctx);
  assert.match(h, /Weekly review ·/); assert.match(h, /For next week/); assert.match(h, /Split the scheduling rules/);
  assert.equal((h.match(/<details class="qa">/g) || []).length, 10);
  assert.match(h, /Not enough data/);
  x.state.views.reviews.env.data = { ...x.data(), weekly: null };
  assert.doesNotMatch(V.reviewsView(x.state, x.ctx), /Weekly review ·/);
  x.state.views.reviews.env.data = { ...x.data(), weekly: { ...x.b.read('views/reviews').body.data.weekly, recommendations: [{ text: 'Look at it.', refs: [{ id: 'a', title: 'Secret', private: true }] }] } };
  assert.match(V.reviewsView(x.state, x.ctx), /Secret 🔒/);
});
test('weekly review card escapes hostile text', () => {
  const x = setup();
  x.state.views.reviews.env.data = { ...x.data(), weekly: { ...x.data().weekly, lead: '<img src=x onerror=1>', sections: [{ n: 1, question: '<b>q</b>', answer: '<script>', items: [] }] } };
  const h = V.reviewsView(x.state, x.ctx);
  assert.doesNotMatch(h, /<img src=x|<script>|<b>q/);
});
