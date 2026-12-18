# Testing

`sh test.sh` runs everything that needs only Node 22+ and Python 3. Code nodes are tested by running the same source
n8n runs against in-memory fakes of Notion (that reject unknown properties, wrong types and oversized text) and of the
gateway; every API answer is validated against the JSON Schemas in `p5c/schemas/v1/`.

| Suite | Where | Tests |
|---|---|---|
| Daily briefing | `p5/test` | 29 |
| Sender / outbox | `p5b/test` | 10 |
| api-read | `p1/api-read/test` | 19 |
| api-command | `p2/api-command/test` | 46 |
| Gateway (incl. RFC 8291 and RFC 7677 test vectors) | `p5c/lifeos-gateway/test` | 28 |
| PWA (mock gateway applying the contract's transport rules) | `p5c/verification` + `pwa_src/v05/tests` | 56 |
| PWA review checks | `p5c/verification/review.test.mjs` | 11 |
| Evening review and close | `p6/test` | 11 |
| Weekly review | `p6b/test` | 9 |
| Goal decomposer and apply step | `phase4/test` | 30 |
| Import from another AI chat | `p2d/import_chat/test` | 6 |

**Progress suites** (`s4/test`, `s5/test`, `s6/test`; about 115 tests) run against a real PostgreSQL 16 loaded with
`s4/test/schema.sql`: `cd s4/test && npm install`, start Postgres, then `node run_tests.js` in each folder.

Live testing in n8n follows one pattern: throwaway `zz_*` driver workflows, records titled `ZZ Test …`, Postgres rows
marked `is_test` (the only rows the database lets anyone delete), and a clean-up check that non-test row counts are
unchanged before and after.
