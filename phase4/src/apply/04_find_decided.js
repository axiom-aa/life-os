// Node: Find decided plans — Code. One query item → "Query decided plans" (HTTP POST
// .../data_sources/{{ $json.ds }}/query, Always Output Data).
const S = $('Resolve schema').first().json.S;
return [{ json: { ds: S.dq.ds, body: {
  filter: { and: [fEq(S, 'dq', 'type', 'Plan Approval'), fEq(S, 'dq', 'status', 'Decided')] },
  sorts: [{ timestamp: 'created_time', direction: 'ascending' }],
  page_size: 10,
} } }];
