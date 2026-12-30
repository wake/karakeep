#!/bin/sh
# Re-applies the cortex commits on top of a new upstream release.
set -eu
new=${1:?usage: cortex/update.sh <upstream tag, e.g. v0.37.0>}
git fetch upstream --tags
git checkout cortex
old=$(git describe --tags --abbrev=0 --match 'v*')
git rebase --onto "$new" "$old"
echo "cortex: $old -> $new. Build and try it, then: git push --force-with-lease origin cortex"
