import { UsageProviderKind } from "@t3tools/contracts/usage";
import * as Schema from "effect/Schema";

import {
  getLocalStorageItem,
  useLocalStorage,
  writeLocalStorageValue,
} from "../../hooks/useLocalStorage";

const STORAGE_KEY = "t3code:usage-page-preferences:v1";
const UsagePagePreferencesSchema = Schema.Struct({
  metric: Schema.Literals(["cost", "tokens", "limits"]),
  windowDays: Schema.Literals([1, 7, 30, 90]),
  hiddenProviders: Schema.optional(Schema.Array(UsageProviderKind)),
});
export type UsagePagePreferences = typeof UsagePagePreferencesSchema.Type;

const DEFAULT_PREFERENCES: UsagePagePreferences = { metric: "limits", windowDays: 30 };

export function readUsagePagePreferences(): UsagePagePreferences {
  try {
    return getLocalStorageItem(STORAGE_KEY, UsagePagePreferencesSchema) ?? DEFAULT_PREFERENCES;
  } catch (error) {
    console.error("Could not read Usage page preferences.", error);
    return DEFAULT_PREFERENCES;
  }
}

export function saveUsagePagePreferences(patch: Partial<UsagePagePreferences>): void {
  writeLocalStorageValue(
    STORAGE_KEY,
    (current) => ({ ...current, ...patch }),
    DEFAULT_PREFERENCES,
    UsagePagePreferencesSchema,
    { keepRejected: true },
  );
}

// This is a display preference shared by Limits and thread details, never a provider setting.
export function useShowFable() {
  return useLocalStorage("t3code:usage:show-fable", false, Schema.Boolean);
}

export function isFableQuota(driver: string | undefined, id: string) {
  return driver === "claudeAgent" && id === "seven_day_fable";
}

export function useQuotaSectionOpen(section: string) {
  return useLocalStorage(`t3code:usage:expanded:${section}`, false, Schema.Boolean);
}
