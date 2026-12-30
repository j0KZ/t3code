#!/usr/bin/env bash
# Both jobs merge the same two revisions, even when upstream advances during tests.
set -euo pipefail
[[ "$UPSTREAM_SHA" =~ ^[0-9a-f]{40}$ ]]
test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
git fetch --no-tags --filter=blob:none https://github.com/pingdotgg/t3code.git "$UPSTREAM_SHA"
test "$(git rev-parse 'FETCH_HEAD^{commit}')" = "$UPSTREAM_SHA"
git config user.name 'github-actions[bot]'
git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
git merge --no-ff --no-commit "$UPSTREAM_SHA"
test "$(git rev-parse MERGE_HEAD)" = "$UPSTREAM_SHA"
# The fork owns its workflows and the scripts deciding what gets tested and published.
git restore --source=HEAD --staged --worktree -- .github/workflows \
  .github/scripts/check-fork.sh .github/scripts/merge-upstream.sh
git diff --exit-code
