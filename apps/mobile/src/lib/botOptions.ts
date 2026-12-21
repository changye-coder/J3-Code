import type { ProviderOptionSelection } from "@t3tools/contracts";

/** Matches `isBotEffort` in `apps/server/src/bots/botRouting.ts`. */
export const isBotEffortOptionKey = (key: string): boolean =>
  /^(reasoning[_-]?effort|effort|thought[_-]?level|thinking(?:[_-]?(?:level|effort|budget|tokens|mode))?)$/i.test(
    key,
  );

/** Bot-bound models may only expose effort options; the server rejects or ignores other picks. */
export function botEditableOptionDescriptors<T extends { readonly id: string }>(
  descriptors: ReadonlyArray<T>,
  input: { readonly botBound: boolean },
): ReadonlyArray<T> {
  return input.botBound
    ? descriptors.filter((descriptor) => isBotEffortOptionKey(descriptor.id))
    : descriptors;
}

/** Keeps a Bot's baseline non-effort options while applying only effort picks. */
export function filterBotEffortOptionSelection(
  baseline: ReadonlyArray<ProviderOptionSelection> | null | undefined,
  candidate: ReadonlyArray<ProviderOptionSelection> | null | undefined,
): ReadonlyArray<ProviderOptionSelection> | undefined {
  const preservedNonEffort = (baseline ?? []).filter((option) => !isBotEffortOptionKey(option.id));
  const nextEffort = (candidate ?? []).filter((option) => isBotEffortOptionKey(option.id));
  const merged = [...preservedNonEffort, ...nextEffort];
  return merged.length > 0 ? merged : undefined;
}
