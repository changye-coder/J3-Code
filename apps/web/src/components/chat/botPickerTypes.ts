import type { BotId, CollaborationBotProfile } from "@t3tools/contracts/bot";

export interface BotPickerConfig {
  readonly bots: ReadonlyArray<CollaborationBotProfile>;
  readonly activeBotId?: BotId | null;
  readonly onBotSelect: (botId: BotId) => void;
  /** Optional host override; the picker persists favorites through environment settings by default. */
  readonly onToggleFavoriteBot?: (botId: BotId, favorited: boolean) => void;
  /** When true (e.g. Bot Home Chat), the Bot identity cannot be changed or cleared; effort/options remain editable. */
  readonly botLocked?: boolean | undefined;
  /** Display name fallback when the bound Bot profile was later disabled or deleted. */
  readonly lockedBotLabel?: string | null | undefined;
}
