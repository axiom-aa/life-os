#!/bin/sh
# Runs every test suite that needs only Node and Python (no Notion, n8n or Postgres).
# The progress suites (s4–s6) also need a local PostgreSQL 16 and `npm install pg`; see docs/testing.md.
set -eu
cd "$(dirname "$0")"
sh p5c/verification/regress.sh
(cd phase4 && sh build.sh >/dev/null && node test/run_tests.js)
(cd p2d/import_chat && node test/run.test.mjs)
node p3/build.mjs
echo "All suites passed."
