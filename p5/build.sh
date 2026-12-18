#!/bin/sh
# Builds paste-ready Code nodes for 05_daily_briefing: shared lib + node body.
set -e
cd "$(dirname "$0")"
rm -rf nodes && mkdir -p nodes
for f in src/[0-9]*.js; do cat src/lib.js "$f" > "nodes/$(basename "$f")"; done
for f in nodes/*.js; do node -e "new Function('\$input','\$', require('fs').readFileSync('$f','utf8'))"; done
echo built; ls nodes
