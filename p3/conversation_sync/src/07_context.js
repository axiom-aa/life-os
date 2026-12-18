// n8n Code node "Context" (01_conversation_sync). Runs inside n8n: $input, $(), $now and $runIndex are n8n globals.
// Context. Constants for this workflow in one place (pilot review, Stage 0 habit 2).
// Later this reads from a database instead; nothing downstream has to change.
// dataSources are Notion DATA SOURCE ids (API 2025-09-03+), not the database ids in page URLs.

return [{
  json: {
    user_id: 'owner',
    display_name: 'Austin',
    timezone: 'Europe/London',
    model: { reconciler: 'claude-sonnet-5-5' },
    dataSources: {
      areas: '94d4a325-d0d7-4c5f-b57c-fa8c881e6dcd',
      goals: 'e9cce342-1db9-47e9-9c78-ce683dbee867',
      projects: '003df1d5-0b95-4942-895e-d1e29ff8834b',
      tasks: '677c42f7-3830-4a41-ab50-db4cd9d4496f',
      milestones: 'a857ad40-8a6a-48da-9c80-55402a9e5114',
      commitments: '15a4c97b-e023-47ff-b8ee-f6e1cb4c330c',
      decisions: '6591d564-f876-49b7-b994-bc28840e96d9',
      people: '9722d68f-82b1-4e1d-99e1-15cdd1477d20',
      inbox: '0764216a-e243-4b57-9344-4665f6f3433d',
      decisionQueue: '8cc5c6da-17b9-4c8c-918c-04963f44a4c1',
      conversations: 'd607cb38-86b4-4efc-b667-55aada2396e7',
    },
  },
}];
