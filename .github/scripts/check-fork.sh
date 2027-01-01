#!/usr/bin/env bash
# Runs everything, or one independent part so CI can run them side by side.
set -euo pipefail
part=${1:-all}
[[ "$part" =~ ^(all|static|web|other)$ ]]
tests=(
  apps/web/src/components/ChatView.browser.test.tsx
  apps/web/src/components/ChatView.logic.browser.test.ts
  apps/web/src/components/ChatView.logic.test.ts
  apps/web/src/components/ChatView.previewAttach.browser.test.tsx
  apps/web/src/components/chat/BackgroundWorkDetails.browser.test.tsx
  apps/web/src/components/chat/ThreadDetailsPanel.browser.test.tsx
  apps/web/src/components/chat/ThreadDetailsUsage.logic.test.ts
  apps/web/src/components/usage/UsageLimitsPooled.browser.test.tsx
  apps/web/src/lib/assistantTextSelection.test.ts
  apps/server/src/resourceTelemetry/HostResources.test.ts
  apps/server/src/mcp/toolkits/environment/handlers.test.ts
  apps/server/src/provider/AgentContextBudget.test.ts
  apps/mobile/src/state/use-composer-drafts.test.ts
  packages/client-runtime/src/state/threadWorkflows.test.ts
  packages/client-runtime/src/usageSources.test.ts
  packages/client-runtime/src/newProvider.test.ts
  packages/client-runtime/src/providersMatrix.test.ts
  packages/shared/src/assistantCitations.test.ts
  packages/shared/src/usageLimits.test.ts
  # Development snapshots can change provider behavior and database migrations before a release.
  apps/server/src/mcp/OrchestratorMcpService.test.ts
  apps/server/src/mcp/toolkits/project/handlers.test.ts
  apps/server/src/orchestration-v2/Adapters/AcpRegistryAdapter.test.ts
  apps/server/src/orchestration-v2/Adapters/AntigravityAdapter.test.ts
  apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.test.ts
  apps/server/src/orchestration-v2/ProjectionRecovery.test.ts
  apps/server/src/orchestration-v2/ThreadManagementService.test.ts
  apps/server/src/orchestration-v2/runtimeLayer.test.ts
  apps/server/src/provider/AntigravityProvider.test.ts
  apps/server/src/provider/acp/AntigravitySessionShell.test.ts
  apps/server/src/provider/acp/AntigravityTurnOutcome.test.ts
  apps/server/src/provider/antigravityAuthSupport.test.ts
  apps/server/src/textGeneration/AntigravityTextGeneration.test.ts
  apps/web/src/components/chat/MessagesTimeline.logic.test.ts
  packages/client-runtime/src/state/orchestrationV2Projection.test.ts
  packages/client-runtime/src/work-log/threadFeed.test.ts
  packages/provider-acp/src/server/SharedAcpProcess.test.ts
  packages/provider-core/src/server/lazyAdapter.test.ts
  apps/server/src/persistence/Migrations.test.ts
)
sources=(
  apps/mobile-nitro/src/features/thread/{ThreadScreen,Timeline}.tsx
  apps/mobile-nitro/src/state/threads.ts
  apps/mobile/src/features/threads/{ThreadDetailScreen,ThreadFeed}.tsx
  apps/web/src/components/ChatView.tsx
  apps/web/src/components/chat/{TimelineAssistantRows,ThreadActivityBanners,ThreadDetailsMachineLoad}.tsx
  apps/web/src/components/chat/timelineRowContext.ts
  apps/web/src/components/chat/ThreadDetailsUsage{.tsx,.logic.ts}
  apps/web/src/components/usage/UsageLimitsPooled.tsx
  apps/web/src/lib/assistantTextSelection.ts
  apps/server/src/resourceTelemetry/{HostResources,HostTemperatures}.ts
  apps/server/src/mcp/toolkits/environment/{handlers,tools}.ts
  packages/client-runtime/src/state/threadWorkflows.ts
  packages/contracts/src/resourceTelemetry.ts
  packages/shared/src/assistantCitations.ts
)
# Vitest filters can silently match fewer files after an upstream rename.
for file in "${sources[@]}" "${tests[@]}"; do
  test -f "$file" || { echo "Missing regression target $file" >&2; exit 1; }
done
if [[ "$part" == all || "$part" == static ]]; then
  # Files whose imports the sync merged by itself get the same type check.
  mapfile -t resolved < <(printf '%s' "${RESOLVED_FILES:-}" | sed '/^$/d')
  node --test .github/scripts/resolve-import-conflicts.test.mjs
  vp exec effect-tsgo vp check "${sources[@]}" "${tests[@]}" "${resolved[@]}"
  vp run i18n:check apps/web apps/mobile
fi
selected=()
for file in "${tests[@]}"; do
  case "$part:$file" in
    all:* | web:apps/web/*) selected+=("$file") ;;
    web:* | static:* | other:apps/web/*) ;;
    other:*) selected+=("$file") ;;
  esac
done
if [[ ${#selected[@]} -gt 0 ]]; then
  vp test run --maxWorkers=1 "${selected[@]}"
fi
