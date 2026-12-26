import { normalizeSelectionOptions } from "@t3tools/shared/model";
import type { BotId } from "@t3tools/contracts/bot";
import type { ModelCapabilities } from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";

export interface BotSelectableSettings {
  readonly botModeEnabled?: boolean | undefined;
  readonly collaboration?: {
    readonly bots?:
      | Readonly<
          Record<
            string,
            | {
                readonly enabled: boolean;
                readonly modelBinding?: "auto" | "fixed" | undefined;
                readonly modelSelection?: ModelSelection | null | undefined;
              }
            | undefined
          >
        >
      | undefined;
  };
}

export interface BotSelectableModelOption {
  readonly selection: {
    readonly instanceId: ProviderInstanceId;
    readonly model: string;
  };
  readonly isUnavailable?: boolean | undefined;
  readonly isHidden?: boolean | undefined;
  readonly isRetired?: boolean | undefined;
}

/** Whether a persisted draft's Bot slug may run in this environment right now. */
export function isBotSelectableInSettings(
  settings: BotSelectableSettings | null | undefined,
  botId: string | null | undefined,
): botId is BotId {
  if (botId === null || botId === undefined || botId.length === 0) return false;
  if (settings?.botModeEnabled !== true) return false;
  const bots = settings.collaboration?.bots;
  if (bots === undefined || !Object.hasOwn(bots, botId)) return false;
  return bots[botId]?.enabled === true;
}

/** The selectable model row matching a Bot's bound provider and model, if any. */
export function selectableModelOptionForBotSelection<T extends BotSelectableModelOption>(
  modelOptions: ReadonlyArray<T>,
  selection: ModelSelection,
): T | null {
  return (
    modelOptions.find(
      (option) =>
        option.selection.instanceId === selection.instanceId &&
        option.selection.model === selection.model &&
        option.isUnavailable !== true &&
        option.isHidden !== true &&
        option.isRetired !== true,
    ) ?? null
  );
}

/** Whether a Bot may run for a new task with the current selectable model catalog. */
export function isBotSelectableForNewTask(
  settings: BotSelectableSettings | null | undefined,
  modelOptions: ReadonlyArray<BotSelectableModelOption>,
  botId: string | null | undefined,
): botId is BotId {
  if (!isBotSelectableInSettings(settings, botId)) return false;
  const bot = settings?.collaboration?.bots?.[botId];
  if (bot?.modelBinding !== "fixed") return true;
  if (!bot.modelSelection) return false;
  return selectableModelOptionForBotSelection(modelOptions, bot.modelSelection) !== null;
}

const BOT_EFFORT_OPTION_PATTERN =
  /^(reasoning[_-]?effort|effort|thought[_-]?level|thinking(?:[_-]?(?:level|effort|budget|tokens|mode))?)$/i;

/** Reconciles a fixed Bot's binding with compatible persisted draft effort/options. */
export function reconcileFixedBotModelSelection(input: {
  readonly fixedSelection: ModelSelection;
  readonly draftSelection: ModelSelection | null | undefined;
  readonly providerDriver?: string | undefined;
  readonly capabilities?: ModelCapabilities | null | undefined;
}): ModelSelection {
  const options = new Map(
    (input.fixedSelection.options ?? []).map((option) => [option.id, option] as const),
  );
  for (const option of input.draftSelection?.options ?? []) {
    if (
      BOT_EFFORT_OPTION_PATTERN.test(option.id) ||
      options.get(option.id)?.value === option.value
    ) {
      options.set(option.id, option);
    }
  }
  const selection: ModelSelection = {
    ...input.fixedSelection,
    ...(options.size === 0 ? {} : { options: [...options.values()] }),
  };
  return normalizeSelectionOptions(selection, input.providerDriver, input.capabilities);
}
