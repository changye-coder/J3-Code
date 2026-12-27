import { rankModelPickerSearch } from "@t3tools/client-runtime/model-search";
import { isBotHomeChatThread } from "@t3tools/client-runtime/state/bot-home-work-view";
import type { ModelOption, ProviderGroup } from "../../lib/modelOptions";
import type { BotModelBinding } from "@t3tools/contracts/bot";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";

export {
  botEditableOptionDescriptors,
  filterBotEffortOptionSelection,
  isBotEffortOptionKey,
} from "../../lib/botOptions";

/** Home Chats keep their Bot bound, so settings cannot switch Bots or clear to No Bot. */
export function botIdentityLockedForThread(thread: {
  readonly botHomeChat?: boolean | undefined;
}): boolean {
  return isBotHomeChatThread(thread);
}

/** A locked Home Chat only allows options on its bound model, never another model. */
export function homeChatLockedModelSelection(input: {
  readonly botIdentityLocked: boolean;
  readonly selection: ModelSelection | null | undefined;
}): ModelSelection | null {
  return input.botIdentityLocked ? (input.selection ?? null) : null;
}

export function modelFavoriteKey(provider: ProviderInstanceId, model: string): string {
  return `${provider}:${model}`;
}

export function isCatalogModelVisible(model: ModelOption): boolean {
  return !model.isRetired || model.isUnavailable === true;
}

export function searchCatalogModels(
  groups: ReadonlyArray<ProviderGroup>,
  query: string,
  favoriteKeys: ReadonlySet<string>,
) {
  return rankModelPickerSearch(
    groups.flatMap((group) => group.models),
    query,
    (option) => ({
      driverKind: option.providerDriver,
      providerDisplayName: option.providerLabel,
      name: option.label,
      slug: option.selection.model,
      shortName: option.shortName ?? "",
      subProvider: option.subtitle,
      isFavorite: favoriteKeys.has(option.key),
    }),
  ).filter(isCatalogModelVisible);
}

export function favoriteCatalogModels(
  providerGroups: ReadonlyArray<ProviderGroup>,
  favoriteKeys: ReadonlySet<string>,
): ReadonlyArray<ModelOption> {
  if (favoriteKeys.size === 0) {
    return [];
  }
  return providerGroups.flatMap((group) =>
    group.models.filter(
      (model) =>
        favoriteKeys.has(model.key) &&
        isCatalogModelVisible(model) &&
        !group.subProviders?.some(
          (subProvider) =>
            subProvider.name === model.subtitle && subProvider.unavailableReason !== undefined,
        ),
    ),
  );
}

export function pendingModelAfterPress(input: {
  readonly pressed: ModelOption;
  readonly pressedIsApplied: boolean;
  readonly restoreSelection?: (selection: ModelSelection) => ModelSelection;
}): ModelOption | null {
  if (input.pressedIsApplied) {
    return null;
  }
  return input.restoreSelection
    ? { ...input.pressed, selection: input.restoreSelection(input.pressed.selection) }
    : input.pressed;
}

export function canCommitPendingModel(
  pending: ModelOption,
  groups: ReadonlyArray<ProviderGroup>,
): boolean {
  return groups.some((group) =>
    group.models.some(
      (model) => model.key === pending.key && !model.isUnavailable && !model.isHidden,
    ),
  );
}

export function providerSectionIsCollapsed(input: {
  readonly defaultExpanded: boolean;
  readonly hasExpansionOverride: boolean;
}): boolean {
  return input.defaultExpanded ? input.hasExpansionOverride : !input.hasExpansionOverride;
}

/** Filters Bot picker rows by a search query, optionally limiting to favorited Bots. */
export function filterBotPickerEntries<
  T extends { readonly name: string; readonly role: string; readonly favorited: boolean },
>(bots: ReadonlyArray<T>, query: string, favoriteOnly: boolean): ReadonlyArray<T> {
  const normalizedQuery = query.trim().toLowerCase();
  return bots.filter(
    (bot) =>
      (!favoriteOnly || bot.favorited) &&
      (normalizedQuery.length === 0 ||
        `${bot.name} ${bot.role}`.toLowerCase().includes(normalizedQuery)),
  );
}

export type BotPickerUnavailableReason = "provider_locked" | "model_unavailable";

/** Whether a Bot can be chosen in the current thread without bypassing its fixed binding. */
export function botPickerUnavailableReason(input: {
  readonly modelBinding: BotModelBinding;
  readonly modelSelection: ModelSelection | null;
  readonly lockedProviderInstanceId?: ProviderInstanceId | undefined;
  readonly providerGroups: ReadonlyArray<ProviderGroup>;
}): BotPickerUnavailableReason | null {
  if (input.modelBinding !== "fixed") return null;
  const selection = input.modelSelection;
  if (selection === null) return "model_unavailable";
  if (
    input.lockedProviderInstanceId !== undefined &&
    selection.instanceId !== input.lockedProviderInstanceId
  ) {
    return "provider_locked";
  }
  const option = input.providerGroups
    .flatMap((group) => group.models)
    .find(
      (model) =>
        model.selection.instanceId === selection.instanceId &&
        model.selection.model === selection.model,
    );
  if (!option || option.isUnavailable === true || option.isHidden === true) {
    return "model_unavailable";
  }
  return null;
}

/** Whether a queued edit may keep a fixed Bot's bound model, including a valid pooled instance. */
export function isValidFixedBotQueuedEditSelection(input: {
  readonly fixedSelection: ModelSelection;
  readonly threadSelection: ModelSelection;
  readonly draftSelection: ModelSelection;
  readonly providers: ReadonlyArray<{
    readonly instanceId: ProviderInstanceId;
    readonly driver: string;
  }>;
}): boolean {
  const preferred = input.fixedSelection;
  if (input.draftSelection.model !== preferred.model) return false;
  if (input.draftSelection.instanceId === preferred.instanceId) return true;
  if (
    input.threadSelection.instanceId !== input.draftSelection.instanceId ||
    input.threadSelection.model !== preferred.model
  ) {
    return false;
  }
  const original = input.providers.find((provider) => provider.instanceId === preferred.instanceId);
  const assigned = input.providers.find(
    (provider) => provider.instanceId === input.threadSelection.instanceId,
  );
  return original !== undefined && assigned !== undefined && assigned.driver === original.driver;
}
