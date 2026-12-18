// import_chat · Prepare goals. Areas by name for the reconciler, then one call per goal (committed → GOAL,
// considering or paused → ASPIRATION, which the reconciler puts in the Inbox). No goals → one { skip } item.
const ar = $('Read areas').first().json || {};
if (!Array.isArray(ar.results)) throw new Error(`import_chat: Areas could not be read (${ar.message || ar.code || 'no results'})`);
const titleOf = p => { for (const v of Object.values(p.properties || {})) if (v && v.type === 'title') return (v.title || []).map(t => t.plain_text || '').join('').trim(); return ''; };
const areaIdByName = Object.fromEntries(ar.results.filter(p => !p.in_trash && !p.archived).map(p => [titleOf(p), p.id]).filter(([n]) => n));
if (!JOB || !Array.isArray(JOB.goals)) throw new Error('import_chat: job missing');
if (!JOB.goals.length) return [{ json: { skip: true, areaIdByName } }];
// reconcileCall reads areaIdByName from this node's first item, so every item carries it
return JOB.goals.map(g => ({ json: { ...reconcileCallLocal(g), areaIdByName } }));
function reconcileCallLocal(g) {
  const c = { user_id: IN.user_id, conversation: { pageId: CONV.pageId, title: CONV.title, date: JOB.today, private: false },
    item: { temp_id: g.key, ladder: g.ladder, title: g.title, detail: g.detail || null, why: g.why || null, area: g.area || null, parent_ref: null, parent_kind: null,
      evidence: g.evidence, speaker: 'user', explicitness: 'explicit', confidence: 1, due: null, estimated_minutes: null, energy: null, success_criteria: null,
      blocked_by: [], people: [], metric_name: g.metricName || null, metric_baseline: null, metric_target: null, metric_unit: g.metricUnit || null,
      supersedes: null, proposed_action: 'CREATE', mark_private: false, needs_review: false, parent_id: null, parent_db: null, parent_title: null, parent_note: null },
    context: { dataSources: DSI, model: { reconciler: 'claude-sonnet-5-5' }, areaIdByName, goalIndex: [], projectIndex: [], sameChatPageIds: [CONV.pageId] } };
  return c;
}
