import {
  compareSidebarBots,
  deriveSidebarBots,
  type SidebarBot,
} from "@t3tools/client-runtime/state/bot-home-work-view";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerConfig } from "@t3tools/contracts/server";
import { resolveBotAutoBadges } from "@t3tools/shared/botAvatars";

export interface NitroHomeBotEnvironment {
  readonly environmentId: EnvironmentId;
  readonly connectionState?: string | undefined;
}

export interface NitroHomeBotEntry {
  readonly environmentId: EnvironmentId;
  readonly item: SidebarBot;
  readonly badgeText: string | null;
}

export function homeBotEnvironmentIds(
  environments: ReadonlyArray<NitroHomeBotEnvironment>,
  serverConfigs: ReadonlyMap<EnvironmentId, ServerConfig>,
  selectedEnvironmentId: EnvironmentId | null,
): ReadonlyArray<EnvironmentId> {
  return environments
    .filter(
      (environment) =>
        environment.connectionState === "connected" &&
        (selectedEnvironmentId === null || selectedEnvironmentId === environment.environmentId) &&
        serverConfigs.get(environment.environmentId)?.settings.botModeEnabled === true,
    )
    .map((environment) => environment.environmentId);
}

export function deriveHomeBotEntries(input: {
  readonly environmentIds: ReadonlyArray<EnvironmentId>;
  readonly serverConfigs: ReadonlyMap<EnvironmentId, ServerConfig>;
  readonly threadShells: ReadonlyArray<EnvironmentThreadShell>;
  readonly projects: ReadonlyArray<EnvironmentProject>;
}): ReadonlyArray<NitroHomeBotEntry> {
  const entries: NitroHomeBotEntry[] = [];
  for (const environmentId of input.environmentIds) {
    const config = input.serverConfigs.get(environmentId);
    if (config?.settings.botModeEnabled !== true) continue;
    const sidebarBots = deriveSidebarBots({
      botModeEnabled: true,
      bots: config.settings.collaboration.bots,
      threadShells: input.threadShells,
      projects: input.projects,
      environmentId,
    });
    if (sidebarBots.length === 0) continue;
    const providersById = new Map(
      config.providers.map((provider) => [String(provider.instanceId), provider]),
    );
    const driverFor = (bot: SidebarBot): string | null => {
      const selection = bot.bot.modelSelection;
      if (selection === null) return null;
      return (
        providersById.get(String(selection.instanceId))?.driver ??
        config.settings.providerInstances[selection.instanceId]?.driver ??
        null
      );
    };
    const badges = new Map(
      resolveBotAutoBadges(
        sidebarBots.map((bot) => ({
          id: bot.botId,
          avatar: bot.bot.avatar,
          model: bot.bot.modelSelection?.model ?? null,
          driver: driverFor(bot),
        })),
      ).map((entry) => [String(entry.id), entry.badgeText] as const),
    );
    for (const item of sidebarBots) {
      entries.push({
        environmentId,
        item,
        badgeText: badges.get(String(item.botId)) ?? null,
      });
    }
  }
  entries.sort(
    (left, right) =>
      compareSidebarBots(left.item, right.item) ||
      (left.environmentId < right.environmentId
        ? -1
        : left.environmentId > right.environmentId
          ? 1
          : 0),
  );
  return entries;
}

export function homeBotEntriesSpanMultipleEnvironments(
  entries: ReadonlyArray<Pick<NitroHomeBotEntry, "environmentId">>,
): boolean {
  let first: EnvironmentId | null = null;
  for (const entry of entries) {
    if (first === null) first = entry.environmentId;
    else if (first !== entry.environmentId) return true;
  }
  return false;
}
