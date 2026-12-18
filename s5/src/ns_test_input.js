// nightly_progress_snapshot · Test input (Manual trigger only). Restricts the run to ZZ TEST goals.
// The test driver calls the workflow through "When called (test)" with its own values instead.
return [{ json: { test: true, runDate: null, pageSize: 2, fault: null } }];
