#!/usr/bin/env bash
# Both jobs merge the same two revisions, even when upstream advances during tests.
set -euo pipefail
[[ "$UPSTREAM_SHA" =~ ^[0-9a-f]{40}$ ]]
test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
git fetch --no-tags --filter=blob:none https://github.com/pingdotgg/t3code.git "$UPSTREAM_SHA"
test "$(git rev-parse 'FETCH_HEAD^{commit}')" = "$UPSTREAM_SHA"
git config user.name 'github-actions[bot]'
git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
git merge --no-ff --no-commit "$UPSTREAM_SHA" || test -n "$(git diff --name-only --diff-filter=U)"
test "$(git rev-parse MERGE_HEAD)" = "$UPSTREAM_SHA"
# The fork owns its workflows and the scripts deciding what gets tested and published.
git restore --source=HEAD --staged --worktree -- .github/workflows \
  .github/scripts/check-fork.sh .github/scripts/merge-upstream.sh \
  .github/scripts/resolve-import-conflicts.mjs .github/scripts/resolve-import-conflicts.test.mjs
resolved=$(node .github/scripts/resolve-import-conflicts.mjs)
if [[ -n "$resolved" ]]; then
  printf 'Merged imports from both sides in:\n%s\n' "$resolved"
  printf 'resolved<<EOF\n%s\nEOF\n' "$resolved" >> "${GITHUB_OUTPUT:-/dev/null}"
fi
conflicts=$(git diff --name-only --diff-filter=U)
if [[ -n "$conflicts" ]]; then
  count=$(wc -l <<< "$conflicts")
  echo "::error title=T3 sync stopped: $count conflicting file(s)::main did not move. Resolve by hand: $(paste -sd' ' <<< "$conflicts")"
  {
    echo "## T3 sync stopped: $count conflicting file(s)"
    echo
    echo "\`main\` did not move. Merge T3 \`$UPSTREAM_SHA\` by hand and resolve:"
    echo
    while IFS= read -r file; do
      echo "- \`$file\`"
      git log --no-merges --format='  - T3: %h %s' "$GITHUB_SHA..$UPSTREAM_SHA" -- "$file"
    done <<< "$conflicts"
  } >> "${GITHUB_STEP_SUMMARY:-/dev/stdout}"
  exit 1
fi
git diff --exit-code
