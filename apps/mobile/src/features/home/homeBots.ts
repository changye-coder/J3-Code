import {
  compareSidebarBots,
  deriveSidebarBots,
  isBotHomeChatThread,
  type SidebarBot,
} from "@t3tools/client-runtime/state/bot-home-work-view";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerConfig } from "@t3tools/contracts/server";
import { resolveBotAutoBadges } from "@t3tools/shared/botAvatars";

import type { MobileBotAvatarProvider } from "../../components/BotAvatar";

export interface HomeBotEnvironment {
  readonly environmentId: EnvironmentId;
  readonly connectionState?: string | undefined;
}

export interface HomeBotEntry {
  readonly environmentId: EnvironmentId;
  readonly item: SidebarBot;
  readonly badgeText: string | null;
  readonly model: string | null;
  readonly driver: string | null;
  readonly provider: MobileBotAvatarProvider | null;
}

/** Home Chat threads live in the Bots section, never in project or recent lists. */
export function regularHomeThreads(
  threads: ReadonlyArray<EnvironmentThreadShell>,
): ReadonlyArray<EnvironmentThreadShell> {
  return threads.filter((thread) => !isBotHomeChatThread(thread));
}

/** Connected environments with Labs Bot mode enabled, honoring the Home environment filter. */
export function homeBotEnvironmentIds(
  environments: ReadonlyArray<HomeBotEnvironment>,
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

/** Formal Bots for the selected environments, with their Home Chat and cross-project counts. */
export function deriveHomeBotEntries(input: {
  readonly environmentIds: ReadonlyArray<EnvironmentId>;
  readonly serverConfigs: ReadonlyMap<EnvironmentId, ServerConfig>;
  readonly threadShells: ReadonlyArray<EnvironmentThreadShell>;
  readonly projects: ReadonlyArray<EnvironmentProject>;
}): ReadonlyArray<HomeBotEntry> {
  const entries: HomeBotEntry[] = [];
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
    const providerFor = (bot: SidebarBot): MobileBotAvatarProvider | null => {
      const selection = bot.bot.modelSelection;
      if (selection === null) return null;
      const provider = providersById.get(String(selection.instanceId));
      if (provider !== undefined) {
        return {
          driver: provider.driver,
          iconUrl: provider.iconUrl,
          displayName: provider.displayName,
          accentColor: provider.accentColor,
        };
      }
      const driver = config.settings.providerInstances[selection.instanceId]?.driver;
      return driver === undefined ? null : { driver };
    };
    const driverFor = (bot: SidebarBot) => providerFor(bot)?.driver ?? null;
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
      const provider = providerFor(item);
      entries.push({
        environmentId,
        item,
        badgeText: badges.get(String(item.botId)) ?? null,
        model: item.bot.modelSelection?.model ?? null,
        driver: provider?.driver ?? null,
        provider,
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

/** Whether Bot rows need their environment label because entries span environments. */
export function homeBotEntriesSpanMultipleEnvironments(
  entries: ReadonlyArray<Pick<HomeBotEntry, "environmentId">>,
): boolean {
  let first: EnvironmentId | null = null;
  for (const entry of entries) {
    if (first === null) first = entry.environmentId;
    else if (first !== entry.environmentId) return true;
  }
  return false;
}
