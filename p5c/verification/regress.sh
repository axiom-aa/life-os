#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
export PYTHONUTF8=1 TMPDIR="$PWD" TEMP="$PWD" TMP="$PWD"
node --version
(cd p5 && sh build.sh && node build_slim.js && node test/run_tests.js)
(cd p5b && node test/run_tests.js)
(cd p1/api-read && node --test)
(cd p2/api-command && node --test)
(cd p5c/lifeos-gateway && node --test)
sh p5c/verification/test_pwa.sh
python3 p5b/gen_push_ops.py
python3 p5c/verification/schemas.py
node --test p5c/verification/review.test.mjs
for file in p5c/lifeos-pwa/src/*.js p5c/lifeos-pwa/sw.js p5c/verification/browser.mjs p5c/lifeos-gateway/*.js; do node --check "$file"; done
(cd p6 && sh build.sh >/dev/null && node test/run_tests.js)
(cd p6b && sh build.sh >/dev/null && node test/run_tests.js)
