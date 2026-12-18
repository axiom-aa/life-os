// import_chat · Prepare tasks. Last, so a task can sit under a project made in this import.
const done = [...resultsOf('Prepare goals', 'Reconcile goals'), ...resultsOf('Prepare others', 'Reconcile others')];
const calls = JOB.tasks.map(x => reconcileCall(x, parentFor(x, done)));
return calls.length ? calls.map(c => ({ json: c })) : [{ json: { skip: true } }];
