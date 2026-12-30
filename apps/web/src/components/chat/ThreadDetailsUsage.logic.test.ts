import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type {
  ServerProviderUsageLimits,
  UsageLimitSourceSnapshot,
} from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import { UsageLimitSourceId } from "@t3tools/contracts/usageLimitSourceId";
import { describe, expect, it } from "vite-plus/test";

import {
  remoteOllamaGroups,
  poolSources,
  resolveThreadDetailsLimits,
  threadUsageGroups,
} from "./ThreadDetailsUsage.logic";

const now = Date.parse("2026-10-30T12:00:00.000Z");
const checkedAt = "2026-10-30T11:59:00.000Z";
const claude = ProviderDriverKind.make("claudeAgent");
const codex = ProviderDriverKind.make("codex");
const instanceId = ProviderInstanceId.make("claudeAgent");

function limitsAt(usedPercent: number): ServerProviderUsageLimits {
  return {
    checkedAt,
    windows: [
      {
        id: "five_hour",
        kind: "session",
        label: "Session",
        usedPercent,
        windowDurationMins: 300,
        resetsAt: "2026-10-30T13:17:00.000Z",
      },
    ],
  };
}

const unsupported: ServerProviderUsageLimits = {
  checkedAt,
  windows: [],
  unavailable: { reason: "unsupported" },
};

function claudeInstance(usageLimits: ServerProviderUsageLimits): ServerProvider {
  return {
    instanceId,
    driver: claude,
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: {
      status: "authenticated",
      type: "customEndpoint",
      label: "Custom API endpoint",
      endpoint: "http://127.0.0.1:8317",
    },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits,
  };
}

interface HubAccountInput {
  readonly id: string;
  readonly driver?: ProviderDriverKind;
  readonly models?: readonly string[];
  readonly limits: ServerProviderUsageLimits;
}

function hub(
  label: string,
  accounts: readonly HubAccountInput[],
  origin = "http://127.0.0.1:8317",
): UsageLimitSourceSnapshot {
  return {
    id: UsageLimitSourceId.make(label),
    kind: "cliproxy",
    label,
    origin,
    checkedAt,
    accounts: accounts.map((account) => ({
      id: account.id,
      driver: account.driver ?? claude,
      ...(account.models ? { models: account.models } : {}),
      usageLimits: account.limits,
    })),
  };
}

function shown(
  own: ServerProviderUsageLimits,
  sources: readonly UsageLimitSourceSnapshot[],
  model: string | null,
) {
  const resolved = resolveThreadDetailsLimits(
    instanceId,
    model,
    [claudeInstance(own)],
    sources,
    now,
  );
  if (resolved?.kind !== "pool") return resolved;
  return {
    kind: resolved.kind,
    rows: resolved.windows.map((window) => ({
      label: window.label,
      left: window.remainingPercent,
      accounts: window.members.length,
      from: poolSources(window),
    })),
  };
}

describe("resolveThreadDetailsLimits", () => {
  it("pools only the accounts the hub routes the model to, even of another driver", () => {
    const sources = [
      hub("Hub", [
        { id: "a.json", models: ["claude-opus-5-5"], limits: limitsAt(10) },
        { id: "c.json", driver: codex, models: ["gpt-5.6-sol"], limits: limitsAt(30) },
      ]),
    ];
    expect(shown(unsupported, sources, "gpt-5.6-sol[1m]")).toEqual({
      kind: "pool",
      rows: [{ label: "Session", left: 70, accounts: 1, from: { hubs: ["Hub"], signedIn: false } }],
    });
  });
});

it("keeps enabled logins and standalone HTTP quotas on the card across model switches", () => {
  const second = ProviderInstanceId.make("claude_2");
  const disabled = ProviderInstanceId.make("disabled");
  const providers = [
    claudeInstance(limitsAt(12)),
    { ...claudeInstance(limitsAt(89)), instanceId: second },
    { ...claudeInstance(limitsAt(91)), instanceId: disabled, enabled: false },
  ];
  const source: UsageLimitSourceSnapshot = {
    id: UsageLimitSourceId.make("local"),
    kind: "http",
    label: "Local",
    checkedAt,
    accounts: [],
    quotaAccounts: [
      { id: "a", label: "Cloud", windows: limitsAt(31).windows },
      { id: "b", label: "Cloud", windows: limitsAt(72).windows },
      { id: "c", label: "Disabled", windows: limitsAt(93).windows, providerInstanceId: disabled },
    ],
  };
  const groups = threadUsageGroups(second, providers, [source], null);
  expect(groups.map((group) => group.windows[0]?.usedPercent)).toEqual([89, 12, 31, 72]);
  expect(new Set(groups.map((group) => group.key)).size).toBe(4);
  expect(
    threadUsageGroups(instanceId, providers, [source], null).map(
      (group) => group.windows[0]?.usedPercent,
    ),
  ).toEqual([12, 89, 31, 72]);
});

it("reads Ollama from its connected monitoring host without borrowing the current provider", () => {
  const local = EnvironmentId.make("wsl");
  const server = EnvironmentId.make("server");
  const source: UsageLimitSourceSnapshot = {
    id: UsageLimitSourceId.make("http-127.0.0.1-11439"),
    kind: "http",
    label: "Ollama quota",
    checkedAt,
    accounts: [],
    quotaAccounts: [{ id: "ollama-cloud", label: "Ollama Cloud", windows: limitsAt(14).windows }],
  };
  const host = (phase: string, sources: readonly UsageLimitSourceSnapshot[]) => ({
    entry: { target: { label: "Server" } },
    connection: { phase },
    serverConfig: { providers: [], usageLimitSources: sources },
  });
  const unrelated = {
    ...source,
    label: "Different quota",
    quotaAccounts: [{ id: "a", label: "Cloud", windows: limitsAt(41).windows }],
  };
  const shown = remoteOllamaGroups(
    local,
    new Map([
      [local, host("connected", [source])],
      [server, host("connected", [source, unrelated])],
      [EnvironmentId.make("mac"), host("offline", [source])],
      [EnvironmentId.make("win"), host("connected", [{ ...source, error: "stale" }])],
    ]),
  );
  expect(shown).toMatchObject([
    { label: "Ollama Cloud", accountLabel: "Server", ollama: true, windows: [{ usedPercent: 14 }] },
  ]);
});
