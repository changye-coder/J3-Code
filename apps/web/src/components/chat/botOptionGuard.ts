import type { ProviderOptionSelection } from "@t3tools/contracts";

/** Matches `isBotEffort` in `apps/server/src/bots/botRouting.ts`. */
export const isBotEffortOptionKey = (key: string): boolean =>
  /^(reasoning[_-]?effort|effort|thought[_-]?level|thinking(?:[_-]?(?:level|effort|budget|tokens|mode))?)$/i.test(
    key,
  );

/** Keeps only effort options from a user pick, preserving non-effort values from the baseline. */
export function filterBotEffortOptionSelection(
  baseline: ReadonlyArray<ProviderOptionSelection> | undefined,
  candidate: ReadonlyArray<ProviderOptionSelection> | undefined,
): ReadonlyArray<ProviderOptionSelection> | undefined {
  const preservedNonEffort = (baseline ?? []).filter((option) => !isBotEffortOptionKey(option.id));
  const nextEffort = (candidate ?? []).filter((option) => isBotEffortOptionKey(option.id));
  const merged = [...preservedNonEffort, ...nextEffort];
  return merged.length > 0 ? merged : undefined;
}
