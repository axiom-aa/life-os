#!/bin/sh
# Builds paste-ready Code nodes (shared lib, tree-shaken) for 06_end_of_day_review (src/) and sub_close_review (close/).
set -e
cd "$(dirname "$0")"
rm -rf nodes && node build_slim.js && node gen_wf.js
