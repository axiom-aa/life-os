#!/bin/sh
# Builds paste-ready Code nodes: shared lib + node body.
set -e
rm -rf nodes && mkdir -p nodes/sub_decompose_goal nodes/04b_apply_plan
for f in src/decompose/*.js; do cat src/lib.js "$f" > "nodes/sub_decompose_goal/$(basename "$f")"; done
for f in src/apply/*.js; do cat src/lib.js "$f" > "nodes/04b_apply_plan/$(basename "$f")"; done
# Schema nodes are shared by both workflows
cp nodes/sub_decompose_goal/02_schema_items.js nodes/04b_apply_plan/02_schema_items.js
cp nodes/sub_decompose_goal/03_resolve_schema.js nodes/04b_apply_plan/03_resolve_schema.js
for f in nodes/*/*.js; do node --check "$f" 2>/dev/null || node -e "new Function('\$input','\$', require('fs').readFileSync('$f','utf8'))" ; done
echo built; ls nodes/*
