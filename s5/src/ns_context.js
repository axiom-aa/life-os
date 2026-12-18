// nightly_progress_snapshot · Context (Progress Spec §7.2 node 2).
// Schedule: {} → production run over every non-terminal goal. Test input / test driver: { test: true, runDate?, pageSize?, fault? }
const inp = $input.first().json || {};
const test = inp.test === true;
const runDate = (test && isDate(inp.runDate)) ? inp.runDate : londonToday();
const ZZ_GOAL = '3336aff9-0d30-4908-86b6-1e50c15c7427';
// A test run may name extra ZZ goals whose milestones it should read (S6 tests)
const UUIDS = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;
const testGoals = [ZZ_GOAL].concat(test && Array.isArray(inp.goalIds) ? inp.goalIds.filter(x => UUIDS.test(x)) : []);
const pageSize = test && Number.isInteger(inp.pageSize) && inp.pageSize > 0 ? Math.min(inp.pageSize, 100) : 100;
const goalsDs = (test && inp.fault === 'bad_source') ? '00000000-0000-4000-8000-000000000000' : DS.goals;
return [{ json: {
  user_id: 'owner', schemaVersion: 1, runDate, test, ping: !test,
  testGoalIds: testGoals, testTitlePrefix: 'ZZ TEST',
  goalsUrl: `https://api.notion.com/v1/data_sources/${goalsDs}/query`,
  milestonesUrl: `https://api.notion.com/v1/data_sources/${DS.milestones}/query`,
  // A test run reads only ZZ records; production reads everything and filters in code
  goalsBody: test ? { page_size: pageSize, filter: { property: 'Goal', title: { starts_with: 'ZZ TEST' } } } : { page_size: pageSize },
  milestonesBody: test ? { page_size: pageSize, filter: testGoals.length === 1 ? { property: 'Goal', relation: { contains: ZZ_GOAL } }
    : { or: testGoals.map(id => ({ property: 'Goal', relation: { contains: id } })) } } : { page_size: pageSize },
  readAt: new Date().toISOString()
} }];
