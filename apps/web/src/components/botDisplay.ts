import type { BotAvatarConfig, BotDisplaySnapshot, CollaborationBotProfile } from "@t3tools/contracts/bot";
import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import {
  normalizeProviderAccentColor,
  resolveProviderInstanceDisplayName,
} from "@t3tools/client-runtime/state/provider-instance-display";
import { isBotAvatarServerPath, resolveBotAutoBadges } from "@t3tools/shared/botAvatars";

import type { ProviderInstanceEntry } from "../providerInstances";

export interface BotAvatarProviderFallback {
  readonly driverKind: ProviderDriverKind;
  readonly displayName: string;
  readonly accentColor?: string | null;
  readonly acpRegistryAgentId?: string | null;
  readonly acpRegistryIconUrl?: string | null;
}

export function botAvatarProviderFromEntry(
  entry: Pick<
    ProviderInstanceEntry,
    "driverKind" | "displayName" | "accentColor" | "acpRegistryAgentId" | "acpRegistryIconUrl"
  >,
): BotAvatarProviderFallback {
  return {
    driverKind: entry.driverKind,
    displayName: entry.displayName,
    ...(entry.accentColor ? { accentColor: entry.accentColor } : {}),
    ...(entry.acpRegistryAgentId ? { acpRegistryAgentId: entry.acpRegistryAgentId } : {}),
    ...(entry.acpRegistryIconUrl ? { acpRegistryIconUrl: entry.acpRegistryIconUrl } : {}),
  };
}

export function botAvatarProviderFromServerProvider(
  provider: Pick<
    ServerProvider,
    "driver" | "instanceId" | "displayName" | "accentColor" | "iconUrl"
  >,
): BotAvatarProviderFallback {
  return {
    driverKind: provider.driver,
    displayName: resolveProviderInstanceDisplayName({
      instanceId: provider.instanceId,
      driver: provider.driver,
      ...(provider.displayName === undefined ? {} : { displayName: provider.displayName }),
    }),
    ...(provider.accentColor ? { accentColor: provider.accentColor } : {}),
    ...(provider.iconUrl ? { acpRegistryIconUrl: provider.iconUrl } : {}),
  };
}

export function botAvatarConfigFromSnapshot(snapshot: BotDisplaySnapshot): BotAvatarConfig {
  return {
    mode:
      snapshot.avatarPresetId !== undefined
        ? "preset"
        : snapshot.customAvatarUrl !== undefined
          ? "custom"
          : "model",
    ...(snapshot.avatarPresetId === undefined ? {} : { presetId: snapshot.avatarPresetId }),
    ...(snapshot.customAvatarUrl === undefined
      ? {}
      : isBotAvatarServerPath(snapshot.customAvatarUrl)
        ? { customAvatarPath: snapshot.customAvatarUrl }
        : { customDataUrl: snapshot.customAvatarUrl }),
    ...(snapshot.badgeText === undefined ? {} : { badgeText: snapshot.badgeText }),
    ...(snapshot.accentColor === undefined ? {} : { accentColor: snapshot.accentColor }),
  };
}

export function resolveBotProfileBadges(
  bots: ReadonlyArray<CollaborationBotProfile>,
  entries: ReadonlyArray<Pick<ProviderInstanceEntry, "instanceId" | "driverKind">>,
): ReadonlyMap<string, string | null> {
  const driverByInstance = new Map(entries.map((entry) => [entry.instanceId, entry.driverKind]));
  return new Map(
    resolveBotAutoBadges(
      bots.map((bot) => ({
        id: bot.id,
        avatar: bot.avatar,
        model: bot.modelSelection?.model ?? null,
        driver: bot.modelSelection
          ? (driverByInstance.get(bot.modelSelection.instanceId) ?? null)
          : null,
      })),
    ).map((entry) => [entry.id, entry.badgeText] as const),
  );
}

export function botAvatarModel(
  bot: Pick<CollaborationBotProfile, "modelSelection">,
  fallbackModel: string | null | undefined,
): string | null {
  return bot.modelSelection?.model ?? fallbackModel ?? null;
}

export function normalizeBotAccentColor(value: string | null | undefined): string | null {
  return normalizeProviderAccentColor(value ?? undefined) ?? null;
}
