#!/usr/bin/env bash
# Run on a fresh checkout of the same fork commit in the test and publish jobs.
set -euo pipefail
[[ "$TAG" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ && "$RELEASE_SHA" =~ ^[0-9a-f]{40}$ ]]
test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
git fetch --no-tags --filter=blob:none https://github.com/pingdotgg/t3code.git "refs/tags/$TAG"
test "$(git rev-parse 'FETCH_HEAD^{commit}')" = "$RELEASE_SHA"
git config user.name 'github-actions[bot]'
git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
git merge --no-ff --no-commit "$RELEASE_SHA"
test "$(git rev-parse MERGE_HEAD)" = "$RELEASE_SHA"
# Workflow changes are reviewed separately. Only merge the application automatically.
git restore --source=HEAD --staged --worktree -- .github/workflows
git diff --exit-code
