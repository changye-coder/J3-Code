import type { BotId } from "@t3tools/contracts";

export interface BotSelectableSettings {
  readonly botModeEnabled?: boolean | undefined;
  readonly collaboration?: {
    readonly bots?: Readonly<Record<string, { readonly enabled: boolean } | undefined>> | undefined;
  };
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
