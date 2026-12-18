// Node: Build retry request — Code. One retry, with the validation errors appended.
// The conversation ends on a user turn (Opus 5.5 rejects a trailing assistant prefill).
const first = $('Build decomposer request').first().json.request;
const v = $input.first().json;
const note = 'Your previous output failed validation:\n- ' + v.errors.join('\n- ') +
  '\n\nReturn a corrected, complete JSON object that fixes every point and still follows every rule.';
const messages = v.raw_text
  ? [first.messages[0], { role: 'assistant', content: v.raw_text }, { role: 'user', content: note }]
  : [{ role: 'user', content: first.messages[0].content + '\n\n' + note }];
return [{ json: { request: Object.assign({}, first, { messages }), attempt: 2 } }];
