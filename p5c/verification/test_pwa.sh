#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname "$0")/../.." && pwd)
tmp=$(mktemp -d "$root/p5c/verification/pwa-tests.XXXXXX")
trap 'rm -rf "$tmp"' EXIT HUP INT TERM
cp -R "$root/pwa_src/v05/tools" "$root/pwa_src/v05/tests" "$root/pwa_src/v05/schemas" "$root/pwa_src/v05/package.json" "$tmp/"
mkdir "$tmp/src"
cp -R "$root/p5c/lifeos-pwa/src/." "$tmp/src/"
cp "$root/p5c/lifeos-pwa/sw.js" "$tmp/sw.js"
cp "$root/p5c/verification/phase5c.test.js" "$root/p5c/verification/phase6a.test.js" "$tmp/tests/"
cd "$tmp"
node --test
