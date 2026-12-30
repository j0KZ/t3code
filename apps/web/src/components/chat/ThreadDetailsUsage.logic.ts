import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type {
  ServerProviderUsageLimits,
  ServerProviderUsageWindow,
  UsageLimitSourceSnapshots,
} from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import {
  collectLimitAccounts,
  collectLimitPools,
  collectProviderUsageLimits,
  displayLimitWindows,
  hubRoutes,
  instanceHubs,
  sortUsageWindows,
  type LimitPoolWindow,
  type LimitPresentations,
} from "@t3tools/shared/usageLimits";
import { limitsNotice } from "@t3tools/shared/usageLimitsCopy";

export type ThreadDetailsLimits =
  | { readonly kind: "instance"; readonly limits: ServerProviderUsageLimits }
  | { readonly kind: "pool"; readonly windows: readonly LimitPoolWindow[] };

// collectLimitAccounts keys its input by environment; the card reads one, so any id serves.
const CARD_ENVIRONMENT = EnvironmentId.make("thread-details");

export function resolveThreadDetailsLimits(
  providerInstanceId: ProviderInstanceId | null,
  model: string | null,
  providers: readonly ServerProvider[],
  sources: UsageLimitSourceSnapshots,
  now: number,
): ThreadDetailsLimits | null {
  const provider = providers.find((entry) => entry.instanceId === providerInstanceId);
  if (!provider) return null;
  const report = collectProviderUsageLimits(provider.instanceId, providers, sources, now, model);
  // Only this instance's data: the report keeps one instance per login, and any other entry may be
  // a different login or workspace, so fall back to the instance's own snapshot.
  const fallbackOwn = provider.usageLimits;
  const fallbackWindows = fallbackOwn
    ? sortUsageWindows(provider.driver, fallbackOwn.windows)
    : undefined;
  const own =
    report?.accounts.find((entry) => entry.instanceId === provider.instanceId)?.limits ??
    (fallbackOwn && fallbackWindows !== fallbackOwn.windows
      ? { ...fallbackOwn, windows: fallbackWindows! }
      : fallbackOwn);
  if (!own) return null;
  const hubs = instanceHubs(provider, sources);
  if (limitsNotice(own) === null || hubs.length === 0) return { kind: "instance", limits: own };
  // An instance sent to a hub reads no limits of its own; its hub pools the accounts it spends.
  return hubPool(provider.driver, model, providers, hubs, now) ?? { kind: "instance", limits: own };
}

interface UsageGroup {
  readonly key: string;
  readonly driver: ServerProvider["driver"] | undefined;
  readonly label: string | null;
  readonly accountLabel: string | undefined;
  readonly windows: readonly (ServerProviderUsageWindow | LimitPoolWindow)[];
  readonly active: boolean;
  readonly http: boolean;
  readonly ollama?: boolean;
}

// Read the same enabled, deduplicated accounts as Usage, scoped to this thread's host.
// The selected model affects ordering only. It must not hide other logins or HTTP sources.
export function threadUsageGroups(
  providerInstanceId: ProviderInstanceId | null,
  providers: readonly ServerProvider[],
  sources: UsageLimitSourceSnapshots,
  resolved: ThreadDetailsLimits | null,
): UsageGroup[] {
  const accounts = collectLimitAccounts(
    new Map([
      [
        CARD_ENVIRONMENT,
        {
          entry: { target: { label: "" } },
          serverConfig: { providers, usageLimitSources: sources },
        },
      ],
    ]),
  );
  const routed = resolved?.kind === "pool" ? resolved.windows : [];
  const groups: UsageGroup[] = [];
  for (const account of accounts) {
    const own = account.namedBy?.instanceId === providerInstanceId;
    const matches = routed.filter((window) =>
      window.members.some((member) => member.account.key === account.key),
    );
    // Keep single-account hub reset and pace details. Never average distinct accounts here.
    const windows =
      matches.length > 0 && matches.every((window) => window.columns.length === 1)
        ? matches
        : sortUsageWindows(account.driver, account.limits.windows);
    if (windows.length === 0) continue;
    const duplicate = accounts.some(
      (other) =>
        other !== account &&
        other.driver === account.driver &&
        other.displayName === account.displayName,
    );
    const id = account.namedBy?.instanceId;
    groups.push({
      key: JSON.stringify(["account", account.key]),
      driver: account.driver,
      label: account.displayName,
      accountLabel: duplicate ? (id ?? account.sourceLabel ?? undefined) : undefined,
      active: own || matches.length > 0,
      windows,
      http: false,
    });
  }
  groups.push(...httpGroups(providerInstanceId, providers, sources));
  return groups.sort((a, b) => Number(b.active) - Number(a.active));
}

// A single host can monitor Ollama Cloud for the whole fleet. Only read snapshots already
// published by connected environments. Local provider IDs have no meaning on another host.
export function remoteOllamaGroups(
  environmentId: EnvironmentId,
  presentations: ReadonlyMap<
    EnvironmentId,
    NonNullable<ReturnType<LimitPresentations["get"]>> & {
      readonly connection: { readonly phase: string };
    }
  >,
) {
  const groups: UsageGroup[] = [];
  for (const [id, { connection, entry, serverConfig }] of presentations) {
    if (id === environmentId || connection.phase !== "connected" || !serverConfig) continue;
    groups.push(
      ...httpGroups(null, serverConfig.providers, serverConfig.usageLimitSources ?? [], {
        id,
        label: entry.target.label,
      }),
    );
  }
  return groups;
}

function httpGroups(
  providerInstanceId: ProviderInstanceId | null,
  providers: readonly ServerProvider[],
  sources: UsageLimitSourceSnapshots,
  remote?: { id: EnvironmentId; label: string },
) {
  const groups: UsageGroup[] = [];
  for (const source of sources) {
    if (source.kind !== "http") continue;
    for (const account of source.quotaAccounts ?? []) {
      const provider = providers.find((p) => p.instanceId === account.providerInstanceId);
      if (provider?.enabled === false || account.windows.length === 0) continue;
      const ollama = /\bollama\b/i.test(
        [source.label, account.label, account.id, provider?.displayName].join(" "),
      );
      if (remote && (!ollama || source.error)) continue;
      groups.push({
        key: JSON.stringify(
          remote ? ["http", remote.id, source.id, account.id] : ["http", source.id, account.id],
        ),
        driver: provider?.driver,
        label: remote ? account.label : provider?.displayName?.trim() || source.label,
        accountLabel: remote?.label ?? account.label,
        windows: account.windows,
        active: provider?.instanceId === providerInstanceId,
        http: true,
        ollama,
      });
    }
  }
  return groups;
}

export function nextPoolReset(window: LimitPoolWindow, now: number) {
  const pooled = window.members.length > 1;
  return (
    window.resets.find((reset) => reset.at > now && (!pooled || reset.restoresPercent > 0)) ?? null
  );
}

function hubPool(
  driver: ServerProvider["driver"],
  model: string | null,
  providers: readonly ServerProvider[],
  sources: UsageLimitSourceSnapshots,
  now: number,
): ThreadDetailsLimits | null {
  const routes = hubRoutes(sources, driver, model);
  const routed = sources.map((source) => ({
    ...source,
    accounts: source.accounts.filter(routes),
  }));
  const readable = routed
    .flatMap((source) => source.accounts)
    .filter((account) => limitsNotice(account.usageLimits) === null);
  if (readable.length === 0) return null;
  // A signed-in login joins the pool only as a fresher reading of an account the hub routes to.
  const signedIn = providers.filter((provider) =>
    readable.some(
      (account) =>
        account.driver === provider.driver &&
        account.workspaceId === provider.auth.workspaceId &&
        account.email !== undefined &&
        account.email.toLowerCase() === provider.auth.email?.toLowerCase(),
    ),
  );
  const presentations = new Map([
    [
      CARD_ENVIRONMENT,
      {
        entry: { target: { label: "" } },
        serverConfig: { providers: signedIn, usageLimitSources: routed },
      },
    ],
  ]);
  const pools = collectLimitPools(collectLimitAccounts(presentations), now);
  return pools.length > 0 ? { kind: "pool", windows: pools.flatMap(displayLimitWindows) } : null;
}

export function poolSources(window: Pick<LimitPoolWindow, "members">) {
  const hubs = window.members.flatMap(({ account }) =>
    account.environments.length === 0 && account.sourceLabel ? [account.sourceLabel] : [],
  );
  const signedIn = window.members.some(({ account }) => account.environments.length > 0);
  return { hubs: [...new Set(hubs)], signedIn };
}
