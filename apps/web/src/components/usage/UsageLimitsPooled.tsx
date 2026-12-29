import {
  CHATGPT_USAGE_URL,
  collectHttpQuotaSources,
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
  type LimitAccount,
  type LimitPool,
  type LimitPoolMember,
  type LimitPoolWindow,
  paceRemainingPercent,
  remainingPercent,
  usageLimitDisplayPercent,
  type ResetCreditChoice,
} from "@t3tools/shared/usageLimits";
import * as Hash from "effect/Hash";
import { T, Var, msg, useGT, useMessages, plural, part } from "gt-react";
import type { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { normalizeProviderAccentColor } from "@t3tools/client-runtime/state/provider-instance-display";
import {
  AlertTriangleIcon,
  ChevronDownIcon,
  ExternalLinkIcon,
  EyeIcon,
  EyeOffIcon,
  InfoIcon,
  TicketIcon,
} from "lucide-react";
import {
  createContext,
  type ReactNode,
  type RefObject,
  use,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { ensureLocalApi } from "../../localApi";
import { useClientSettings, usePrimarySettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import {
  deriveProviderInstanceEntries,
  resolveProviderInstanceInitials,
  sortProviderInstanceEntries,
} from "../../providerInstances";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { providerClients } from "../settings/providerDriverMeta";
import { RedactedSensitiveText } from "../settings/RedactedSensitiveText";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { OpenAI } from "../Icons";
import { Alert, AlertTitle } from "../ui/alert";
import { Popover, PopoverCreateHandle, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { useQuotaSectionOpen, useShowFable, isFableQuota } from "./usagePagePreferences";
import { PaceIcon, ResetCreditDialog, barColor, usePaceMark, useResetCredit } from "./UsageLimits";
import {
  collectExternalUsageLinks,
  collectLimitNotices,
  cursorUsageWindowDetails,
  formatDuration,
  formatResetsIn,
  resetCreditChoices,
} from "@t3tools/shared/usageLimitsCopy";

export function accountInitials(email: string): string {
  const [local = "", domain = ""] = email.split("@");
  return `${local[0] ?? ""}${domain[0] ?? ""}`.toUpperCase() || "?";
}

function accountHue(email: string): number {
  let hash = 0;
  for (let index = 0; index < email.length; index += 1) {
    hash = (hash * 31 + email.charCodeAt(index)) | 0;
  }
  return Math.abs(hash) % 360;
}

export function AccountChip({ email }: { readonly email: string }) {
  const hue = accountHue(email);
  const gt = useGT();
  return (
    <span
      role="img"
      aria-label={gt`Account ${{ initials: accountInitials(email) }}`}
      className="inline-flex size-4 shrink-0 items-center justify-center rounded-full text-3xs leading-none font-semibold"
      style={{ backgroundColor: `oklch(0.85 0.08 ${hue})`, color: `oklch(0.35 0.1 ${hue})` }}
    >
      {accountInitials(email)}
    </span>
  );
}

type LimitPresentations = Parameters<typeof collectLimitAccounts>[0];

/** The model picker's initials for the instance that names this account. */
function pickerInitials(account: LimitAccount, presentations: LimitPresentations) {
  if (!account.namedBy) return undefined;
  const { environmentId, instanceId } = account.namedBy;
  const entries = sortProviderInstanceEntries(
    deriveProviderInstanceEntries(presentations.get(environmentId)?.serverConfig?.providers ?? []),
  );
  const entry = entries.find((candidate) => candidate.instanceId === instanceId);
  return entry && resolveProviderInstanceInitials(entry, entries);
}

function AccountAvatar({
  account,
  badgeText,
  className,
}: {
  readonly account: LimitAccount;
  readonly badgeText: string | undefined;
  readonly className?: string;
}) {
  if (account.redeem) {
    return (
      <ProviderInstanceIcon
        driverKind={account.driver}
        displayName={
          account.displayName ??
          providerClients.get(account.driver)?.label ??
          String(account.driver)
        }
        accentColor={account.accentColor}
        showBadge={Boolean(account.displayName)}
        badgeText={badgeText}
        indicatorBackground="var(--popover)"
        className={cn("size-5", className)}
        iconClassName="size-4 text-foreground/80"
      />
    );
  }
  return account.email ? <AccountChip email={account.email} /> : null;
}

function AccountName({
  account,
  className,
}: {
  readonly account: LimitAccount;
  readonly className?: string;
}) {
  if (account.displayName) return <span className={className}>{account.displayName}</span>;
  if (account.email) {
    return (
      <span className={cn("inline-flex min-w-0 items-center", className)}>
        <AccountChip email={account.email} />
      </span>
    );
  }
  return (
    <span className={className}>
      {providerClients.get(account.driver)?.label ?? String(account.driver)}
    </span>
  );
}

function Row({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-foreground tabular-nums">{children}</dd>
    </div>
  );
}

function SegmentPopover({
  account,
  badgeText,
  window,
  reset,
  now,
  redeem,
  onRedeem,
}: {
  readonly account: LimitAccount;
  readonly badgeText: string | undefined;
  readonly window: LimitPoolMember["window"];
  readonly reset: LimitPoolWindow["resets"][number] | undefined;
  readonly now: number;
  readonly redeem: ReturnType<typeof useResetCredit> | null;
  readonly onRedeem: (choice: ResetCreditChoice) => void;
}) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const gt = useGT();
  const m = useMessages();
  const remaining = remainingPercent(window);
  const displayed = usageLimitDisplayPercent(remaining, showUsed);
  const timeLeft = paceRemainingPercent(window, now);
  const resetsIn = formatResetsIn(window, now, m, "in");
  const where =
    account.environments.length > 0
      ? account.environments.map((environment) => environment.label).join(", ")
      : account.sourceLabel;
  const choices =
    redeem && account.redeem && account.limits.resetCredits?.availableCount
      ? resetCreditChoices(account.limits.resetCredits, account.redeem.input, now, true, m)
      : [];
  return (
    <div className="flex w-72 max-w-[calc(100vw-3rem)] flex-col gap-2.5 text-xs">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="flex items-center gap-2 text-sm font-medium text-foreground">
          <AccountAvatar account={account} badgeText={badgeText} />
          <span dir="auto" className="truncate">
            {account.displayName ?? providerClients.get(account.driver)?.label ?? account.driver}
          </span>
        </span>
        {account.email ? (
          <RedactedSensitiveText
            value={account.email}
            ariaLabel={gt`Toggle account email visibility`}
            revealTooltip={gt`Click to reveal email`}
            hideTooltip={gt`Click to hide email`}
            className="w-fit"
          />
        ) : null}
      </div>
      <dl className="flex flex-col gap-1 border-t border-border/60 pt-2.5">
        {account.plan ? (
          <Row label={gt({ context: "subscription plan" })`Plan`}>{account.plan}</Row>
        ) : null}
        {where ? (
          <Row
            label={
              account.environments.length > 0
                ? gt`Signed in`
                : gt({ context: "signed in through a source" })`Via`
            }
          >
            {where}
          </Row>
        ) : null}
      </dl>
      <dl className="flex flex-col gap-1 border-t border-border/60 pt-2.5">
        <Row
          label={
            showUsed
              ? gt({ context: "consumed usage" })`Used`
              : gt({ context: "remaining usage" })`Left`
          }
        >
          {displayed}%
        </Row>
        {window.resetsAt ? (
          <Row label={gt({ context: "when the usage window resets" })`Resets`}>
            {formatUpcomingTimestamp(window.resetsAt, timestampFormat, now, undefined, m)}
            {resetsIn ? ` · ${resetsIn}` : ""}
          </Row>
        ) : null}
        {timeLeft !== null ? (
          <Row label={gt`Even pace`}>
            {showUsed
              ? gt`${{ elapsed: usageLimitDisplayPercent(timeLeft, true) }}% used by now`
              : gt`${{ timeLeft }}% left by now`}
          </Row>
        ) : null}
        {reset && reset.restoresPercent > 0 ? (
          <Row label={gt({ context: "a reset credit restores part of the pool" })`Restores`}>
            {gt`+${{ percent: reset.restoresPercent }}% of pool`}
          </Row>
        ) : null}
      </dl>
      {choices.length > 0 && redeem ? (
        <div className="flex flex-col gap-1.5 border-t border-border/60 pt-2.5 text-muted-foreground">
          {choices.map((choice) => (
            <span key={choice.key} className="flex items-center gap-3">
              <span className="tabular-nums">{choice.summary}</span>
              {choice.availableCount > 0 ? (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={redeem.busyKey !== null || !redeem.canManageProviders}
                  className="ms-auto"
                  onClick={() => onRedeem(choice)}
                >
                  {redeem.busyKey === choice.key ? gt`Using…` : choice.actionLabel}
                </Button>
              ) : null}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Every segment on the page shares one popover, so hovering or clicking another
 * segment moves it instead of opening a second one. The payload is the segment
 * it currently describes.
 */
type SegmentPayload = Omit<Parameters<typeof SegmentPopover>[0], "now" | "onRedeem" | "badgeText">;
const SegmentPopoverContext = createContext<ReturnType<
  typeof PopoverCreateHandle<SegmentPayload>
> | null>(null);

function ActiveSegmentPopover({
  handle,
  actions,
  payload,
  pools,
  presentations,
  now,
}: {
  readonly handle: ReturnType<typeof PopoverCreateHandle<SegmentPayload>>;
  readonly actions: RefObject<PopoverPrimitive.Root.Actions | null>;
  readonly payload: SegmentPayload;
  readonly pools: readonly LimitPool[];
  readonly presentations: LimitPresentations;
  readonly now: number;
}) {
  const available = pools.some((pool) =>
    displayLimitWindows(pool).some((window) =>
      window.members.some(
        (member) =>
          member.account.key === payload.account.key &&
          member.window.id === payload.window.id &&
          member.window.kind === payload.window.kind &&
          Boolean(member.account.redeem) === Boolean(payload.redeem),
      ),
    ),
  );
  // The trigger is gone, so the popup has nothing to anchor to: an exit transition would
  // slide it to the viewport origin. Unmount it outright, which also clears Base UI's
  // active-trigger bookkeeping so the segment can open again when it comes back.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes the popover handle and unmounts the Base UI popup before paint when its trigger is gone
  useLayoutEffect(() => {
    if (available) return;
    handle.close();
    actions.current?.unmount();
  }, [available, handle, actions]);
  return (
    <PopoverPopup side="top" sideOffset={6}>
      <SegmentPopover
        {...payload}
        badgeText={pickerInitials(payload.account, presentations)}
        now={now}
        onRedeem={(choice) => {
          handle.close();
          payload.redeem?.confirm(choice);
        }}
      />
    </PopoverPopup>
  );
}

/**
 * The confirm is a sibling of the popover, not a child: dialogs stack under
 * popovers, and the popover closes as the confirm opens.
 */
function PoolSegment({
  account,
  ...props
}: {
  readonly account: LimitAccount;
  readonly window: LimitPoolMember["window"];
  readonly reset: LimitPoolWindow["resets"][number] | undefined;
  readonly refillPercent: number;
  readonly color: string;
  readonly now: number;
  readonly index: number;
  readonly showAccountName: boolean;
  readonly compact?: boolean;
}) {
  return account.redeem ? (
    <RedeemableSegment account={account} redeemAt={account.redeem} {...props} />
  ) : (
    <SegmentTriggers account={account} redeem={null} {...props} />
  );
}

function RedeemableSegment({
  redeemAt,
  ...props
}: Omit<Parameters<typeof SegmentTriggers>[0], "redeem"> & {
  readonly redeemAt: NonNullable<LimitAccount["redeem"]>;
}) {
  const redeem = useResetCredit(redeemAt.environmentId);
  const gt = useGT();
  return (
    <>
      <SegmentTriggers redeem={redeem} {...props} />
      <ResetCreditDialog
        open={redeem.confirming}
        onOpenChange={redeem.setConfirming}
        choice={redeem.choice}
        onConfirm={() => void redeem.redeem()}
        disabled={!redeem.canManageProviders}
      />
      {/* The popover closed before the confirm, so progress and the outcome need a home outside it. */}
      {redeem.busyKey !== null || redeem.status ? (
        <span role="status" className="col-span-full text-xs text-muted-foreground">
          <AccountName account={props.account} className="font-medium text-foreground" />{" "}
          {redeem.busyKey !== null ? gt`Using reset credit…` : redeem.status}
        </span>
      ) : null}
    </>
  );
}

function SegmentTriggers({
  account,
  window,
  reset,
  redeem,
  refillPercent,
  color,
  now,
  index,
  showAccountName,
  compact,
}: SegmentPayload & {
  readonly refillPercent: number;
  readonly color: string;
  readonly now: number;
  readonly index: number;
  readonly showAccountName: boolean;
  readonly compact?: boolean;
}) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const popover = use(SegmentPopoverContext) ?? undefined;
  const payload: SegmentPayload = { account, window, reset, redeem };
  const remaining = remainingPercent(window);
  const displayed = usageLimitDisplayPercent(remaining, showUsed);
  const timeLeft = paceRemainingPercent(window, now);
  const pacePercent = timeLeft === null ? null : usageLimitDisplayPercent(timeLeft, showUsed);
  const [segmentRef, paceMark] = usePaceMark(pacePercent);
  const fullHeightMarker = !showAccountName && pacePercent !== null;
  const m = useMessages();
  const resetsIn = formatResetsIn(window, now, m);
  const refillIn = formatResetsIn(window, now, m, "refill");
  const credits = account.limits.resetCredits?.availableCount ?? 0;
  const gt = useGT();
  const name =
    account.displayName ?? (account.email ? accountInitials(account.email) : account.driver);
  const segmentLabel = [
    showUsed
      ? gt`${{ name }}: ${{ used: displayed }}% used`
      : gt`${{ name }}: ${{ remaining }}% left`,
    resetsIn,
    timeLeft === null ? null : gt`${{ timeLeft }}% of the window left`,
    credits
      ? gt`${plural(
          { count: credits },
          {
            one: part`${{ count: credits }} reset credit banked`,
            other: part`${{ count: credits }} reset credits banked`,
          },
        )}`
      : null,
  ]
    .filter(Boolean)
    .join(", ");
  if (compact) {
    return (
      <PopoverTrigger
        handle={popover}
        payload={payload}
        openOnHover
        render={
          <button
            type="button"
            aria-label={`${window.label}, ${segmentLabel}`}
            className="flex min-h-7 w-full items-center gap-x-1 rounded px-0.5 text-xs @sm/limits:gap-2 @sm/limits:px-1.5 tabular-nums hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          />
        }
      >
        <span
          className={cn(
            "shrink-0 text-end font-medium @sm/limits:w-9",
            remaining <= 10 && "text-error-foreground",
          )}
        >
          {displayed}%
        </span>
        <span aria-hidden className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
          <span
            className="block h-full rounded-full"
            style={{ width: `${displayed}%`, backgroundColor: color }}
          />
        </span>
        {credits ? (
          <span className="inline-flex items-center gap-1">
            <TicketIcon className="size-3" aria-hidden />
            {credits}
          </span>
        ) : null}
        <span className="ms-auto text-2xs text-muted-foreground @sm/limits:w-20 @sm/limits:text-end">
          {refillIn}
        </span>
      </PopoverTrigger>
    );
  }
  const showRefillHatch = remaining < 100 && Boolean(reset) && refillPercent > 0;
  const hatchWidth = Math.min(100 - remaining, refillPercent);
  // A bare 45° gradient repeats every 5√2px, so some stripes rasterize thinner; a whole-pixel tile doesn't.
  const hatchPattern = {
    backgroundImage: `repeating-linear-gradient(135deg, transparent 0 1px, ${color} 1px 2px, transparent 2px 50%)`,
    backgroundSize: "7px 7px",
  };
  return (
    <>
      <PopoverTrigger
        handle={popover}
        payload={payload}
        openOnHover
        render={
          <button
            ref={segmentRef}
            type="button"
            style={{ gridColumn: index, gridRow: 1 }}
            aria-label={segmentLabel}
            className="relative h-5 min-w-0 cursor-pointer rounded-md bg-muted text-start outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background data-[popup-open]:ring-1 data-[popup-open]:ring-inset data-[popup-open]:ring-border @lg/pool:h-6"
          />
        }
      >
        <div aria-hidden className="absolute inset-0 overflow-hidden rounded-md">
          <div
            aria-hidden
            className="absolute inset-y-0 left-0 overflow-hidden rounded-md"
            style={{ width: `${displayed}%` }}
          >
            <div className="absolute inset-0 opacity-35" style={{ backgroundColor: color }} />
            {showUsed && showRefillHatch && displayed > 0 ? (
              <div
                aria-hidden
                className="absolute inset-y-0 right-0 opacity-20"
                style={{
                  width: `${(hatchWidth / displayed) * 100}%`,
                  ...hatchPattern,
                }}
              />
            ) : null}
          </div>
          {!showUsed && showRefillHatch ? (
            <div
              aria-hidden
              className="absolute inset-y-0 right-0 opacity-20"
              style={{
                width: `${hatchWidth}%`,
                ...hatchPattern,
              }}
            />
          ) : null}
          {paceMark ? (
            <span
              className="absolute inset-y-0 flex w-1.5 -translate-x-1/2 flex-col justify-between"
              style={paceMark.tick}
            >
              {/* Keep the middle clear when the bar carries an account name or a segment number. */}
              <span
                className={cn(
                  "flex h-1 justify-center rounded-b-xs bg-background pb-px @lg/pool:h-1.5 @lg/pool:py-px",
                  fullHeightMarker && "@lg/pool:h-full @lg/pool:rounded-none @lg/pool:py-0.5",
                )}
              >
                <span className="w-0.5 rounded-full bg-foreground" />
              </span>
              <span
                className={cn(
                  "flex h-1 justify-center rounded-t-xs bg-background pt-px @lg/pool:h-1.5 @lg/pool:py-px",
                  fullHeightMarker && "@lg/pool:hidden",
                )}
              >
                <span className="w-0.5 rounded-full bg-foreground" />
              </span>
            </span>
          ) : null}
        </div>
        <span
          aria-hidden
          className="absolute inset-0 flex items-center justify-center overflow-hidden rounded-md text-3xs leading-none font-semibold text-foreground/80 tabular-nums @lg/pool:hidden"
        >
          {index}
        </span>
        <div className="relative hidden h-full min-w-0 items-center gap-1.5 overflow-hidden rounded-md px-2 text-xs @lg/pool:flex">
          {showAccountName ? (
            <AccountName
              account={account}
              className="min-w-0 truncate font-medium text-foreground"
            />
          ) : null}
          {/* A single-account bar repeats the headline percentage. */}
          {showAccountName ? (
            <span className="shrink-0 font-semibold text-foreground tabular-nums">
              {usageLimitDisplayPercent(remaining, showUsed)}%
            </span>
          ) : null}
          {resetsIn || credits ? (
            <span
              className={cn(
                "flex min-w-0 items-center gap-1.5 overflow-hidden rounded-sm bg-background/85 px-1.5 py-0.5 text-2xs whitespace-nowrap text-foreground tabular-nums",
                // The marker uses physical left even in RTL. Keep the badge in the opposite half.
                fullHeightMarker
                  ? ["max-w-[calc(50%-0.5rem)]", pacePercent > 50 ? "mr-auto" : "ml-auto"]
                  : "ms-auto",
              )}
            >
              {refillIn ?? ""}
              {credits ? (
                <>
                  {resetsIn ? (
                    <span aria-hidden className="text-muted-foreground">
                      ·
                    </span>
                  ) : null}
                  <span aria-hidden className="inline-flex items-center gap-0.5 font-semibold">
                    <TicketIcon className="size-3" aria-hidden />
                    {credits}
                  </span>
                </>
              ) : null}
            </span>
          ) : null}
        </div>
      </PopoverTrigger>
      <LegendRow payload={payload} color={color} now={now} index={index} />
    </>
  );
}

function LegendRow({
  payload,
  color,
  now,
  index,
}: {
  readonly payload: SegmentPayload;
  readonly color: string;
  readonly now: number;
  readonly index: number;
}) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const popover = use(SegmentPopoverContext) ?? undefined;
  const { account, window } = payload;
  const remaining = remainingPercent(window);
  const m = useMessages();
  const resetsIn = formatResetsIn(window, now, m, "refill");
  const credits = account.limits.resetCredits?.availableCount ?? 0;
  const gt = useGT();
  return (
    <PopoverTrigger
      handle={popover}
      payload={payload}
      style={{ gridColumn: "1 / -1", gridRow: index + 1 }}
      render={<Button variant="ghost" size="compact" />}
      className="min-w-0 @lg/pool:hidden"
    >
      <span className="relative inline-flex size-4 shrink-0 items-center justify-center rounded-sm text-3xs leading-none font-semibold text-foreground/80 tabular-nums">
        <span
          aria-hidden
          className="absolute inset-0 rounded-sm opacity-35"
          style={{ backgroundColor: color }}
        />
        <span className="sr-only">{`${gt`Segment`} `}</span>
        <span className="relative">{index}</span>
      </span>
      <AccountName account={account} className="min-w-0 truncate font-medium text-foreground" />
      <span className="shrink-0 font-semibold text-foreground tabular-nums">
        {usageLimitDisplayPercent(remaining, showUsed)}%
      </span>
      <span className="ms-auto flex shrink-0 items-center gap-1.5 text-2xs text-muted-foreground tabular-nums">
        {resetsIn ?? ""}
        {credits ? (
          <>
            {resetsIn ? <span aria-hidden>·</span> : null}
            <span
              aria-hidden
              className="inline-flex items-center gap-0.5 font-semibold text-foreground"
            >
              <TicketIcon className="size-3" aria-hidden />
              {credits}
            </span>
            <span className="sr-only">
              {gt`${plural(
                { count: credits },
                {
                  one: part`${{ count: credits }} reset credit banked`,
                  other: part`${{ count: credits }} reset credits banked`,
                },
              )}`}
            </span>
          </>
        ) : null}
      </span>
    </PopoverTrigger>
  );
}

function PoolBar({
  pool,
  color,
  now,
  compact = false,
}: {
  readonly pool: LimitPoolWindow;
  readonly color: string;
  readonly now: number;
  readonly compact?: boolean;
}) {
  const restores = new Map(pool.resets.map((reset) => [reset.member.account.key, reset]));
  const gt = useGT();
  return (
    <div className="@container/pool min-w-0">
      <div
        className="grid gap-x-1 gap-y-1"
        style={{ gridTemplateColumns: `repeat(${pool.columns.length}, minmax(0, 1fr))` }}
      >
        {pool.columns.map((member, position) =>
          member.window ? (
            <PoolSegment
              key={member.account.key}
              account={member.account}
              window={member.window}
              reset={restores.get(member.account.key)}
              refillPercent={member.refillPercent}
              color={normalizeProviderAccentColor(member.account.accentColor) ?? color}
              now={now}
              index={position + 1}
              compact={compact && pool.columns.length === 1}
              showAccountName={pool.columns.length > 1}
            />
          ) : pool.kind === "monthly" && member.account.limits.zeroSpendCap ? (
            <div
              key={member.account.key}
              style={{ gridColumn: position + 1, gridRow: 1 }}
              className="flex h-5 min-w-0 items-center justify-center gap-1.5 overflow-hidden rounded-md border border-dashed border-border text-3xs whitespace-nowrap text-muted-foreground @lg/pool:h-6 @lg/pool:justify-start @lg/pool:px-2 @lg/pool:text-xs"
            >
              <AccountName
                account={member.account}
                className="hidden min-w-0 truncate @lg/pool:inline-flex"
              />
              {gt`$0 cap`}
            </div>
          ) : null,
        )}
      </div>
    </div>
  );
}

function PoolWindowCard({
  pool,
  color,
  now,
  label,
  description,
}: {
  readonly pool: LimitPoolWindow;
  readonly color: string;
  readonly now: number;
  readonly label?: string | null | undefined;
  readonly description?: string | undefined;
}) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const m = useMessages();
  const nextRefill = pool.resets.find((reset) => reset.at > now && reset.restoresPercent > 0);
  return (
    <div className="grid items-center gap-x-3 gap-y-1 px-3 py-1.5 @lg/limits:grid-cols-[12rem_minmax(0,1fr)]">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
        {label !== null ? (
          <span className="text-xs font-medium text-foreground">{label ?? pool.label}</span>
        ) : null}
        <span className="flex items-baseline gap-2">
          <span className="text-sm font-semibold text-foreground tabular-nums">
            {usageLimitDisplayPercent(pool.remainingPercent, showUsed)}%
          </span>
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <span>
              {showUsed ? (
                <T context="consumed usage percentage">used</T>
              ) : (
                <T context="remaining usage percentage">left</T>
              )}
            </span>
            {pool.pace ? <PaceIcon pace={pool.pace} /> : null}
          </span>
        </span>
        {nextRefill && pool.columns.length > 1 ? (
          <span className="text-xs text-muted-foreground tabular-nums">
            <T context="usage limit refill">
              <span className="font-medium text-foreground">
                ↻ +<Var>{nextRefill.restoresPercent}</Var>%
              </span>{" "}
              in <Var>{formatDuration(nextRefill.at - now, m)}</Var>
            </T>
          </span>
        ) : null}
      </div>
      <PoolBar pool={pool} color={color} now={now} />
      {description ? (
        <p className="text-xs text-muted-foreground md:col-span-2">{description}</p>
      ) : null}
    </div>
  );
}

type ExternalUsageLink = ReturnType<typeof collectExternalUsageLinks>[number];

function ExternalUsageMessage({ link }: { readonly link: ExternalUsageLink }) {
  return link.url === CHATGPT_USAGE_URL ? (
    <T>
      T3 Code cannot show limits for ChatGPT connections. View your usage in ChatGPT, or use a Codex
      CLI subscription login to see limits here.
    </T>
  ) : (
    (link.message ?? null)
  );
}

function ManageUsageButton({ link }: { readonly link: ExternalUsageLink }) {
  const gt = useGT();
  return (
    <Button
      variant="ghost-muted"
      size="xs"
      onClick={() => void ensureLocalApi().shell.openExternal(link.url)}
    >
      {gt`Manage usage`}
      <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
    </Button>
  );
}

/** A provider that already has limit bars keeps its external usage note behind an info button. */
function ExternalUsageInfo({ link }: { readonly link: ExternalUsageLink }) {
  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        render={<Button size="icon-micro" variant="ghost-muted" aria-label={link.label} />}
      >
        <InfoIcon className="size-3.5" />
      </PopoverTrigger>
      <PopoverPopup
        side="bottom"
        align="start"
        width="md"
        padding="compact"
        aria-label={link.label}
      >
        <div className="flex flex-col items-start gap-1.5 text-xs">
          <p className="text-foreground">
            <ExternalUsageMessage link={link} />
          </p>
          <p className="break-words text-muted-foreground">{link.accounts.join(", ")}</p>
          <span className="-ms-2">
            <ManageUsageButton link={link} />
          </span>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

type QuotaSummary = {
  label: string;
  remaining: number;
  reset: number | undefined;
};

function QuotaSection({
  section,
  subtitle,
  label,
  icon,
  count,
  summaries,
  color,
  now,
  actions,
  children,
}: {
  section: string;
  subtitle?: string | undefined;
  label: string;
  icon?: ReactNode;
  count: number;
  summaries: readonly QuotaSummary[];
  color: string;
  now: number;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const m = useMessages();
  const gt = useGT();
  const [open, setOpen] = useQuotaSectionOpen(section);
  // Averages across unrelated windows would hide exhausted model-specific limits.
  const tightest = summaries.reduce<QuotaSummary | undefined>(
    (best, item) => (!best || item.remaining < best.remaining ? item : best),
    undefined,
  );
  const percent = tightest && usageLimitDisplayPercent(tightest.remaining, showUsed);
  return (
    <section className="@container/limits border-b border-border/50 [zoom:1.25] @md/quotas:[zoom:1.5] @2xl/quotas:[zoom:1.75] @4xl/quotas:[zoom:2]">
      <Collapsible open={open} onOpenChange={setOpen}>
        <div className="flex items-center gap-1 pe-2">
          <h2 className="min-w-0 flex-1">
            <CollapsibleTrigger className="group/limit flex min-h-10 w-full items-center gap-1 rounded-md px-1 py-1 text-start @xs/limits:gap-2 @xs/limits:px-2 hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
              {icon}
              <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
                <span className="block min-w-0 text-sm font-medium wrap-anywhere">{label}</span>
                {subtitle ? (
                  <span className="basis-full text-xs text-muted-foreground">{subtitle}</span>
                ) : null}
                {count > 1 ? (
                  <span className="block truncate text-xs text-muted-foreground">
                    {m(
                      msg`${plural({ count }, { one: part`${{ count }} account`, other: part`${{ count }} accounts` })}`,
                    )}
                  </span>
                ) : null}
              </span>
              {tightest && percent !== undefined ? (
                <span className="flex min-w-0 max-w-[53%] @max-xs/limits:max-w-[46%] flex-wrap items-center justify-end gap-x-3 gap-y-0.5 text-xs tabular-nums @xl/limits:w-2/3 @xl/limits:max-w-none @xl/limits:flex-nowrap">
                  <span className="min-w-0 text-end wrap-anywhere text-muted-foreground @max-xl/limits:basis-full @xl/limits:max-w-[42%]">
                    {tightest.label}
                  </span>
                  <span
                    aria-hidden
                    className="hidden h-1 flex-1 overflow-hidden rounded-full bg-muted @xl/limits:block"
                  >
                    <span
                      className="block h-full rounded-full"
                      style={{ width: `${percent}%`, backgroundColor: color }}
                    />
                  </span>
                  <span
                    className={cn(
                      "shrink-0 font-medium @xl/limits:w-24 @xl/limits:text-end",
                      tightest.remaining <= 10 && "text-error-foreground",
                    )}
                  >
                    {showUsed
                      ? gt`${{ used: percent }}% used`
                      : gt`${{ remaining: percent }}% left`}
                  </span>
                  <span className="text-end text-muted-foreground @xl/limits:w-20">
                    {tightest.reset !== undefined && tightest.reset > now
                      ? `↻ ${formatDuration(tightest.reset - now, m)}`
                      : null}
                  </span>
                </span>
              ) : null}
              <ChevronDownIcon
                aria-hidden
                className="size-4 shrink-0 -rotate-90 text-muted-foreground group-aria-expanded/limit:rotate-0 rtl:group-aria-[expanded=false]/limit:rotate-90"
              />
            </CollapsibleTrigger>
          </h2>
          {actions}
        </div>
        <CollapsiblePanel animate={false}>
          <div className="mb-1.5 rounded-md bg-muted/20">{children}</div>
        </CollapsiblePanel>
      </Collapsible>
    </section>
  );
}

// Session and weekly limits replenish independently. Only pair buckets with known IDs.
function antigravityFamily(window: LimitPoolWindow) {
  if (
    (window.kind === "session" && window.id === "gemini-5h") ||
    (window.kind === "weekly" && window.id === "gemini-weekly")
  )
    return "gemini" as const;
  if (
    (window.kind === "session" && window.id === "3p-5h") ||
    (window.kind === "weekly" && window.id === "3p-weekly")
  )
    return "3p" as const;
  return null;
}

type QuotaRow = {
  readonly section: string;
  readonly label: string;
  readonly pool: LimitPool;
  readonly family?: "gemini" | "3p" | null;
};

function quotaRows(presentations: LimitPresentations, now: number): QuotaRow[] {
  const rows: QuotaRow[] = [];
  // Deduplicate a login reported by multiple hosts before separating Claude subscriptions.
  const accounts = collectLimitAccounts(presentations);
  for (const [driver, members] of Map.groupBy(accounts, (account) => account.driver)) {
    const label = providerClients.get(driver)?.label ?? String(driver);
    const section = `provider:${driver}`;
    if (driver === "claudeAgent") {
      for (const account of members) {
        const name = account.displayName ?? label;
        const duplicate = members.some(
          (other) => other !== account && (other.displayName ?? label) === name,
        );
        const badge = duplicate
          ? (pickerInitials(account, presentations) ??
            (account.email ? accountInitials(account.email) : account.sourceLabel))
          : null;
        const email = account.email?.toLowerCase();
        const identity =
          email &&
          !members.some((other) => other !== account && other.email?.toLowerCase() === email)
            ? email
            : account.key;
        const [pool] = collectLimitPools([account], now);
        if (pool)
          rows.push({
            section: `${section}:${Hash.string(identity)}`,
            label: badge ? [name, badge].join(" · ") : name,
            pool,
          });
      }
      continue;
    }
    const [pool] = collectLimitPools(members, now);
    if (!pool) continue;
    if (driver === "antigravity") {
      for (const [family, windows] of Map.groupBy(pool.windows, antigravityFamily)) {
        rows.push({
          section: `${section}:${family ?? "other"}`,
          label,
          family,
          pool: { ...pool, windows },
        });
      }
      continue;
    }
    rows.push({ section, label, pool });
  }
  return rows;
}

function PoolSection({
  row: { pool, section, label, family },
  now,
  links,
}: {
  readonly row: QuotaRow;
  readonly now: number;
  readonly links: readonly ExternalUsageLink[];
}) {
  const color = barColor(pool.driver);
  const gt = useGT();
  const [showFable, setShowFable] = useShowFable();
  const all = displayLimitWindows(pool);
  const hasFable = all.some((window) => isFableQuota(pool.driver, window.id));
  const windows =
    showFable || !hasFable ? all : all.filter((window) => !isFableQuota(pool.driver, window.id));
  function windowLabel(window: LimitPoolWindow) {
    if (family) return window.kind === "session" ? gt`Session` : gt`Weekly`;
    if (window.label === "Weekly") return gt`Weekly`;
    if (window.label === "Session") return gt`Session`;
    return window.label;
  }
  const m = useMessages();
  return (
    <QuotaSection
      section={section}
      label={label}
      subtitle={family ? (family === "gemini" ? gt`Gemini` : gt`Claude + GPT`) : undefined}
      icon={
        <ProviderInstanceIcon
          driverKind={pool.driver}
          displayName={label}
          indicatorBackground="var(--background)"
          className="size-5"
          iconClassName="size-4 text-foreground/80"
        />
      }
      count={pool.accounts.length}
      now={now}
      color={color}
      summaries={windows.map((window) => ({
        label: windowLabel(window),
        remaining: window.remainingPercent,
        reset: window.resets.find(
          (reset) => reset.at > now && (window.columns.length === 1 || reset.restoresPercent > 0),
        )?.at,
      }))}
      actions={links.map((link) => (
        <ExternalUsageInfo key={`${link.driver}:${link.url}`} link={link} />
      ))}
    >
      {windows.map((window) => {
        if (family || pool.driver === "claudeAgent") {
          return (
            <div
              key={window.id}
              className="grid grid-cols-[minmax(0,1fr)_3fr] items-center gap-x-2 px-3 py-1 text-xs"
            >
              <span className="flex flex-wrap items-center gap-1 text-muted-foreground wrap-anywhere">
                {windowLabel(window)}
                {window.pace ? <PaceIcon pace={window.pace} /> : null}
              </span>
              <PoolBar pool={window} color={color} now={now} compact />
            </div>
          );
        }
        const details =
          pool.driver === "cursor" ? cursorUsageWindowDetails(window.id, pool, m) : undefined;
        return (
          <PoolWindowCard
            key={`${window.kind}:${window.id}`}
            pool={window}
            color={color}
            now={now}
            label={details ? details.label : windowLabel(window)}
            description={details?.description}
          />
        );
      })}
      {hasFable ? (
        <Button
          size="xs"
          variant="ghost-muted"
          className="ms-1 mb-1"
          onClick={() => setShowFable(!showFable)}
        >
          {showFable ? <EyeOffIcon aria-hidden /> : <EyeIcon aria-hidden />}
          {showFable ? gt`Hide Fable` : gt`Show Fable`}
        </Button>
      ) : null}
    </QuotaSection>
  );
}

export function UsageLimitsPooled({
  presentations,
  now,
}: {
  readonly presentations: LimitPresentations;
  readonly now: number;
}) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const gt = useGT();
  const m = useMessages();
  const [segmentPopover] = useState(() => PopoverCreateHandle<SegmentPayload>());
  const segmentPopoverActions = useRef<PopoverPrimitive.Root.Actions | null>(null);
  const rows = quotaRows(presentations, now);
  const pools = rows.map((row) => row.pool);
  const quotaSources = collectHttpQuotaSources(presentations);
  const notices = collectLimitNotices(presentations, m);
  const externalLinks = collectExternalUsageLinks(presentations, m);
  const unplacedLinks = externalLinks.filter(
    (link) => !pools.some((pool) => pool.driver === link.driver),
  );
  return (
    <div className="@container/quotas mx-auto flex w-full flex-col">
      {pools.length === 0 &&
      notices.length === 0 &&
      externalLinks.length === 0 &&
      quotaSources.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <T>No provider on the selected environments reports subscription limits.</T>
        </p>
      ) : null}
      <SegmentPopoverContext value={segmentPopover}>
        {rows.map((row, index) => (
          <PoolSection
            key={row.section}
            row={row}
            now={now}
            links={
              pools[index - 1]?.driver === row.pool.driver
                ? []
                : externalLinks.filter((link) => link.driver === row.pool.driver)
            }
          />
        ))}
      </SegmentPopoverContext>
      <Popover handle={segmentPopover} actionsRef={segmentPopoverActions}>
        {({ payload }) =>
          payload ? (
            <ActiveSegmentPopover
              handle={segmentPopover}
              actions={segmentPopoverActions}
              payload={payload}
              pools={pools}
              presentations={presentations}
              now={now}
            />
          ) : null
        }
      </Popover>
      {quotaSources.map((source) => (
        <QuotaSection
          key={source.key}
          // The identity can be a full endpoint. Keep URLs out of preference keys.
          section={`http:${Hash.string(source.key)}`}
          label={source.label}
          color="var(--primary)"
          count={source.quotaAccounts?.length ?? 0}
          now={now}
          summaries={
            source.quotaAccounts?.flatMap((account) =>
              account.windows.map((window) => ({
                label:
                  source.quotaAccounts?.length === 1
                    ? window.label
                    : `${account.label} · ${window.label}`,
                remaining: remainingPercent(window),
                reset: window.resetsAt ? Date.parse(window.resetsAt) : undefined,
              })),
            ) ?? []
          }
        >
          {source.quotaAccounts?.map((account) => (
            <div key={account.id} className="space-y-1 px-3 py-2">
              <h3 className="text-sm font-medium">{account.label}</h3>
              {account.windows.map((window) => {
                const remaining = remainingPercent(window);
                const reset = formatResetsIn(window, now, m);
                return (
                  <div
                    key={window.id}
                    className="flex justify-between gap-3 text-xs text-muted-foreground"
                  >
                    <span>{window.label}</span>
                    <span>
                      {showUsed
                        ? gt`${{ used: usageLimitDisplayPercent(remaining, true) }}% used`
                        : gt`${{ remaining }}% left`}
                      {reset ? ` · ${reset}` : ""}
                    </span>
                  </div>
                );
              })}
            </div>
          ))}
        </QuotaSection>
      ))}
      {unplacedLinks.map((link) => (
        <section
          key={`${link.driver}:${link.url}`}
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4"
        >
          <div className="flex min-w-0 flex-1 items-center gap-3">
            {link.url === CHATGPT_USAGE_URL ? (
              <OpenAI className="size-5 shrink-0" aria-hidden="true" />
            ) : null}
            <div className="min-w-0 space-y-1">
              <h2 className="text-sm font-medium">{link.label}</h2>
              <p className="text-xs break-words text-muted-foreground">
                {link.accounts.join(", ")}
              </p>
              <p className="max-w-xl text-xs text-muted-foreground empty:hidden">
                <ExternalUsageMessage link={link} />
              </p>
            </div>
          </div>
          <ManageUsageButton link={link} />
        </section>
      ))}
      <LimitNotices notices={notices} />
    </div>
  );
}

function LimitNotices({ notices }: { readonly notices: readonly string[] }) {
  if (notices.length === 0) return null;
  return (
    <Alert variant="warning" controlAlignment="first-line">
      <AlertTriangleIcon />
      {notices.map((notice) => (
        <AlertTitle key={notice} className="break-words">
          {notice}
        </AlertTitle>
      ))}
    </Alert>
  );
}
