// n8n Code node "Normalise" (01_conversation_sync). Runs inside n8n: $input, $(), $now and $runIndex are n8n globals.
const body = $input.first().json.body ?? $input.first().json;

// Flatten the transcript into one deterministic string for hashing
const transcript = (body.messages ?? [])
  .map(m => `${m.role}: ${m.content}`)
  .join('\n\n');

return [{
  json: {
    source:          body.source ?? 'other',
    platform: ({claude:'Claude', chatgpt:'ChatGPT', gemini:'Gemini'})[body.source] ?? 'Other',
    conversationId:  body.conversation_id ?? '',
    title:           body.title ?? 'Untitled conversation',
    url:             body.url ?? '',
    capturedAt:      body.captured_at ?? new Date().toISOString(),
    sensitivity:     body.sensitivity === 'private' ? 'Private' : 'Normal',
    messageCount:    (body.messages ?? []).length,
    transcript,
  }
}];
