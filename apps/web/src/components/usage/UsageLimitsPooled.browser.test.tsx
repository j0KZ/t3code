import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import {
  deriveProviderInstanceEntries,
  resolveProviderInstanceInitials,
} from "~/providerInstances";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { UsageLimitsPooled } from "./UsageLimitsPooled";

const now = Date.parse("2026-01-01T00:00:00.000Z");

function claude(instanceId: string, usedPercent: number, resetsAt: string): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make("claudeAgent"),
    displayName: "Claude",
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated", email: `${instanceId}@example.com` },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt: "2026-01-01T00:00:00.000Z",
      windows: [
        {
          id: "seven_day",
          kind: "weekly",
          label: "Weekly",
          usedPercent,
          resetsAt,
          windowDurationMins: 7 * 24 * 60,
        },
      ],
    },
  };
}

it.each([
  ["default account resets first", "2026-01-03T00:00:00.000Z", "2026-01-07T00:00:00.000Z"],
  ["second account resets first", "2026-01-07T00:00:00.000Z", "2026-01-03T00:00:00.000Z"],
])("popover badges match the model picker when the %s", async (_, defaultReset, secondReset) => {
  const providers = [
    claude("claudeAgent", 88, defaultReset),
    claude("claudeAgent_2", 0, secondReset),
  ];
  const entries = deriveProviderInstanceEntries(providers);
  const [defaultBadge, secondBadge] = entries.map((entry) =>
    resolveProviderInstanceInitials(entry, entries),
  );
  expect(defaultBadge).not.toBe(secondBadge);

  await using screen = await render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <UsageLimitsPooled
        now={now}
        presentations={
          new Map([
            [
              EnvironmentId.make("primary"),
              { entry: { target: { label: "Local" } }, serverConfig: { providers } },
            ],
          ])
        }
      />
    </RegistryContext.Provider>,
  );

  const first = screen.getByRole("button", { name: /Claude.*Weekly.*12% left/ });
  const second = screen.getByRole("button", { name: /Claude.*Weekly.*100% left/ });
  await first.click();
  await expect.element(first).toHaveAttribute("aria-expanded", "true");
  await expect.element(second).toHaveAttribute("aria-expanded", "false");
  await second.click();
  const popoverBadge = async (segment: RegExp, left: string) => {
    await screen.getByRole("button", { name: segment }).first().hover();
    const panel = () => page.getByRole("dialog").query()?.querySelector("[data-current]");
    await expect.poll(() => panel()?.textContent).toContain(left);
    const badge = panel()?.querySelector("[aria-hidden]:not(svg)")?.textContent;
    await userEvent.keyboard("{Escape}");
    return badge;
  };
  expect({
    default: await popoverBadge(/: 12% left/, "12%"),
    second: await popoverBadge(/: 100% left/, "100%"),
  }).toEqual({ default: defaultBadge, second: secondBadge });
  await first.click();
  await second.click();
});

it("keeps Fable out of Claude's summary until shown, across environment changes", async () => {
  const provider = claude("claudeAgent", 32, "2026-01-05T00:00:00.000Z");
  const providers = [
    {
      ...provider,
      usageLimits: {
        ...provider.usageLimits!,
        windows: [
          ...provider.usageLimits!.windows,
          { id: "seven_day_fable", kind: "weekly" as const, label: "Fable", usedPercent: 100 },
        ],
      },
    },
  ];
  const limits = (id: string) => (
    <RegistryContext.Provider value={appAtomRegistry}>
      <UsageLimitsPooled
        key={id}
        now={now}
        presentations={
          new Map([
            [
              EnvironmentId.make(id),
              { entry: { target: { label: id } }, serverConfig: { providers } },
            ],
          ])
        }
      />
    </RegistryContext.Provider>
  );
  await using screen = await render(limits("primary"));
  await screen.getByRole("button", { name: /Claude.*Weekly.*68% left/ }).click();
  await screen.getByRole("button", { name: "Show Fable" }).click();
  await screen.rerender(limits("remote"));
  await expect
    .element(screen.getByRole("button", { name: /Claude.*Fable.*0% left/ }))
    .toHaveAttribute("aria-expanded", "true");
  await screen.getByRole("button", { name: "Hide Fable" }).click();
  await expect
    .element(screen.getByRole("button", { name: /Claude.*Weekly.*68% left/ }))
    .toBeVisible();
  await expect.element(screen.getByText("Fable", { exact: true })).not.toBeInTheDocument();
  await screen.getByRole("button", { name: /Claude.*Weekly/ }).click();
  await screen.rerender(limits("primary"));
  await expect
    .element(screen.getByRole("button", { name: /Claude.*Weekly/ }))
    .toHaveAttribute("aria-expanded", "false");
});

it("pairs Antigravity periods by family and keeps unrecognized quotas visible", async () => {
  const providers: ServerProvider[] = [
    {
      ...claude("antigravity", 0, "2026-01-05T00:00:00.000Z"),
      driver: ProviderDriverKind.make("antigravity"),
      displayName: "Antigravity",
      usageLimits: {
        checkedAt: "2026-01-01T00:00:00.000Z",
        windows: [
          { id: "3p-weekly", kind: "weekly", label: "Claude and GPT weekly", usedPercent: 50 },
          { id: "gemini-5h", kind: "session", label: "Session", usedPercent: 23 },
          { id: "3p-5h", kind: "session", label: "Claude and GPT session", usedPercent: 100 },
          { id: "new", kind: "other", label: "Extra quota", usedPercent: 81 },
        ],
      },
    },
  ];
  await using screen = await render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <UsageLimitsPooled
        now={now}
        presentations={
          new Map([
            [
              EnvironmentId.make("primary"),
              { entry: { target: { label: "Local" } }, serverConfig: { providers } },
            ],
          ])
        }
      />
    </RegistryContext.Provider>,
  );
  const gemini = screen.getByRole("button", { name: /Antigravity.*Gemini.*Session.*77% left/ });
  const thirdParty = screen.getByRole("button", {
    name: /Antigravity.*Claude \+ GPT.*Session.*0% left/,
  });
  await thirdParty.click();
  await expect.element(gemini).toHaveAttribute("aria-expanded", "false");
  await expect
    .element(screen.getByRole("button", { name: /Claude and GPT session/ }))
    .toHaveTextContent("0%");
  const weekly = screen.getByRole("button", { name: /Claude and GPT weekly/ });
  await expect.element(weekly).toHaveTextContent("50%");
  await expect
    .element(screen.getByRole("button", { name: /Antigravity.*Extra quota.*19% left/ }))
    .toBeVisible();
  await weekly.hover();
  await expect.poll(() => page.getByRole("dialog").query()?.textContent).toContain("50%");
});
