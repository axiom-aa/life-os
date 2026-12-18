#!/bin/sh
# Builds paste-ready Code nodes for 07_weekly_review (shared lib, tree-shaken) and writes wf.js.
set -e
cd "$(dirname "$0")"
rm -rf nodes && mkdir nodes && node build_slim.js && node gen_wf.js
