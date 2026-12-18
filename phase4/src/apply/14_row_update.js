// Node: Row update — Code. Decide action (reject / invalid), After revise and
// Verify & report all arrive here; this gives the two HTTP nodes after it one shape.
// → "Update row" (HTTP PATCH https://api.notion.com/v1/pages/{{ $json.row_id }},
//    body {{ JSON.stringify($json.patch_body) }})
// → "Append row note" (Append node shape, page {{ $('Row update').first().json.row_id }},
//    content {{ $('Row update').first().json.markdown }}) → Done (healthchecks ping).
const u = $input.first().json.row_update;
if (!u || !u.row_id || !u.patch_body) fail('Row update: no row_update on the input');
return [{ json: u }];
