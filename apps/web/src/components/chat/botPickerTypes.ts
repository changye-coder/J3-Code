import type { BotId, CollaborationBotProfile } from "@t3tools/contracts";

export interface BotPickerConfig {
  readonly bots: ReadonlyArray<CollaborationBotProfile>;
  readonly activeBotId?: BotId | null;
  readonly onBotSelect: (botId: BotId) => void;
  /** Optional host override; the picker persists favorites through environment settings by default. */
  readonly onToggleFavoriteBot?: (botId: BotId, favorited: boolean) => void;
}
