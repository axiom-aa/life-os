// import_chat · Prepare others. Projects (under their goal once it exists), decisions, commitments and ideas.
const done = resultsOf('Prepare goals', 'Reconcile goals');
const calls = JOB.others.map(x => reconcileCall(x, parentFor(x, done)));
return calls.length ? calls.map(c => ({ json: c })) : [{ json: { skip: true } }];
