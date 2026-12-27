import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  deriveBotWorkPanelView,
  type BotWorkItem,
} from "@t3tools/client-runtime/state/bot-home-work-view";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { BotRoleKind, CollaborationBotProfile } from "@t3tools/contracts/bot";
import { resolveBotAutoBadges } from "@t3tools/shared/botAvatars";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BotAvatar } from "../../components/BotAvatar";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { RelativeTime } from "../../components/RelativeTime";
import { cn } from "../../lib/cn";
import { useArchivedThreadSnapshots } from "../archive/useArchivedThreadSnapshots";
import {
  useEnvironmentServerConfig,
  useProjects,
  useThreadShell,
  useThreadShells,
} from "../../state/entities";
import { openSettings } from "../settings/settings-navigation";
import { mergeBotWorkSettledItems } from "./botWorkArchive";

type BotWorkTarget = { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };

function roleKindLabel(roleKind: BotRoleKind, gt: ReturnType<typeof useGT>): string {
  if (roleKind === "lead") return gt`Lead`;
  if (roleKind === "worker") return gt`Worker`;
  return gt`Lead & Worker`;
}

function workItemStatusLabel(item: BotWorkItem, gt: ReturnType<typeof useGT>): string {
  if (item.needsAttention) return gt`Needs attention`;
  if (item.isWorking) return gt`Working`;
  if (item.isArchived) return gt`Archived`;
  if (item.isSettled) return gt`Settled`;
  return gt`Idle`;
}

function BotWorkTaskRow(props: {
  readonly item: BotWorkItem;
  readonly onOpen: (item: BotWorkItem) => void;
}) {
  const gt = useGT();
  const { item } = props;
  const title = item.title.trim() || gt`Untitled thread`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, item.projectTitle].join(", ")}
      className="flex-row items-start gap-2 rounded-xl border border-border-subtle bg-grouped-card p-3 active:opacity-70"
      onPress={() => props.onOpen(item)}
    >
      <View className="min-w-0 flex-1 gap-1.5">
        <View className="min-w-0 flex-row items-center gap-1.5">
          {item.needsAttention ? (
            <View className="size-1.5 shrink-0 rounded-full bg-warning" />
          ) : item.isWorking ? (
            <View className="size-1.5 shrink-0 rounded-full bg-primary" />
          ) : null}
          <Text className="min-w-0 flex-1 font-t3-medium text-sm text-foreground" numberOfLines={1}>
            {title}
          </Text>
        </View>
        <View className="flex-row flex-wrap items-center gap-1.5">
          <View className="rounded-md bg-subtle px-1.5 py-0.5">
            <Text className="text-2xs text-foreground-muted" numberOfLines={1}>
              {item.projectTitle}
            </Text>
          </View>
          <View
            className={cn(
              "rounded-md px-1.5 py-0.5",
              item.role === "subagent" ? "bg-secondary" : "bg-subtle",
            )}
          >
            <Text className="text-2xs text-foreground-muted" numberOfLines={1}>
              {item.role === "subagent" ? gt`Subagent` : gt`Main chat`}
            </Text>
          </View>
          <Text className="text-2xs text-foreground-muted" numberOfLines={1}>
            {workItemStatusLabel(item, gt)}
          </Text>
          <Text className="text-2xs text-foreground-muted">·</Text>
          <RelativeTime timestamp={item.updatedAt} />
        </View>
      </View>
      <SymbolView
        name="chevron.right"
        size={12}
        tintColorClassName="accent-icon-subtle"
        type="monochrome"
      />
    </Pressable>
  );
}

function BotWorkGroup(props: {
  readonly title: string;
  readonly count: number;
  readonly items: ReadonlyArray<BotWorkItem>;
  readonly tone?: "warning" | "info" | "muted";
  readonly onOpen: (item: BotWorkItem) => void;
}) {
  if (props.items.length === 0) return null;
  return (
    <View className="gap-2">
      <View className="flex-row items-center gap-1.5 px-1">
        {props.tone === "warning" ? (
          <View className="size-1.5 rounded-full bg-warning" />
        ) : props.tone === "info" ? (
          <View className="size-1.5 rounded-full bg-primary" />
        ) : null}
        <Text className="font-t3-medium text-xs text-foreground-muted">{props.title}</Text>
        <Text className="text-xs tabular-nums text-foreground-muted">{props.count}</Text>
      </View>
      <View className="gap-2">
        {props.items.map((item) => (
          <BotWorkTaskRow
            key={`${item.environmentId}:${item.threadId}`}
            item={item}
            onOpen={props.onOpen}
          />
        ))}
      </View>
    </View>
  );
}

export function BotWorkSheet({ route }: StaticScreenProps<BotWorkTarget>) {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const target = route.params;
  const shell = useThreadShell({ environmentId: target.environmentId, threadId: target.threadId });
  const threadShells = useThreadShells();
  const projects = useProjects();
  const config = useEnvironmentServerConfig(target.environmentId);
  const botModeEnabled = config?.settings.botModeEnabled === true;
  const botId = shell?.botId ?? null;
  const bot: CollaborationBotProfile | null =
    botId !== null ? (config?.settings.collaboration.bots[botId] ?? null) : null;
  const modelEntry =
    bot?.modelSelection === null || bot?.modelSelection === undefined
      ? undefined
      : config?.providers.find(
          (provider) => provider.instanceId === bot.modelSelection?.instanceId,
        );
  const driver =
    modelEntry?.driver ??
    (bot?.modelSelection === null || bot?.modelSelection === undefined
      ? null
      : (config?.settings.providerInstances[bot.modelSelection.instanceId]?.driver ?? null));
  const allBots = Object.values(config?.settings.collaboration.bots ?? {});
  const badgeText = bot
    ? (resolveBotAutoBadges(
        allBots.map((entry) => {
          const selection = entry.modelSelection;
          const entryDriver =
            selection === null
              ? null
              : (config?.providers.find((provider) => provider.instanceId === selection.instanceId)
                  ?.driver ??
                config?.settings.providerInstances[selection.instanceId]?.driver ??
                null);
          return {
            id: entry.id,
            avatar: entry.avatar,
            model: selection?.model ?? null,
            driver: entryDriver,
          };
        }),
      ).find((entry) => entry.id === bot.id)?.badgeText ?? null)
    : null;
  const view =
    botId === null
      ? null
      : deriveBotWorkPanelView({
          botId,
          homeThreadId: target.threadId,
          threadShells,
          projects,
          environmentId: target.environmentId,
        });
  const [settledExpanded, setSettledExpanded] = useState(false);
  const archivedEnvironmentIds = useMemo(
    () => (settledExpanded && botId !== null ? [target.environmentId] : []),
    [botId, settledExpanded, target.environmentId],
  );
  const {
    snapshots: archivedSnapshots,
    isLoading: archivedLoading,
    error: archivedError,
    refresh: refreshArchived,
  } = useArchivedThreadSnapshots(archivedEnvironmentIds);
  const archivedThreads = useMemo(
    () =>
      archivedSnapshots.flatMap((entry) =>
        entry.environmentId === target.environmentId ? entry.snapshot.threads : [],
      ),
    [archivedSnapshots, target.environmentId],
  );
  const archivedProjects = useMemo(
    () =>
      archivedSnapshots.flatMap((entry) =>
        entry.environmentId === target.environmentId ? entry.snapshot.projects : [],
      ),
    [archivedSnapshots, target.environmentId],
  );
  const expandedSettledItems = useMemo(
    () =>
      settledExpanded && botId !== null
        ? mergeBotWorkSettledItems({
            botId,
            environmentId: target.environmentId,
            homeThreadId: target.threadId,
            threadShells,
            archivedThreads,
            archivedProjects,
            scratchWorkspaceRoot: config?.scratchWorkspaceRoot ?? null,
            projects,
          })
        : [],
    [
      archivedProjects,
      archivedThreads,
      botId,
      config?.scratchWorkspaceRoot,
      projects,
      settledExpanded,
      target.environmentId,
      target.threadId,
      threadShells,
    ],
  );
  const totalItems =
    view === null
      ? 0
      : view.attention.length + view.working.length + view.recent.length + view.settled.length;
  const modelSummary =
    bot === null
      ? null
      : bot.modelBinding === "auto"
        ? gt`Auto-dispatch`
        : bot.modelSelection
          ? modelEntry
            ? `${modelEntry.displayName} · ${bot.modelSelection.model}`
            : bot.modelSelection.model
          : gt`Default model`;
  const botName = bot?.name ?? shell?.title?.trim() ?? gt`Deleted Bot`;
  const openThread = (item: BotWorkItem) => {
    void Haptics.selectionAsync();
    navigation.dispatch(
      StackActions.replace("Thread", {
        environmentId: item.environmentId,
        threadId: item.threadId,
      }),
    );
  };
  const openBotSettings = () => {
    openSettings(navigation, "SettingsCollaboration", { environmentId: target.environmentId });
  };

  if (!botModeEnabled) {
    return (
      <View collapsable={false} className="flex-1 bg-sheet">
        <SheetHeader title={gt`Bot Work`} onClose={() => navigation.goBack()} />
        <ScreenContent>
          <View className="flex-1 items-center justify-center gap-4 px-6">
            <Text className="text-center text-sm leading-relaxed text-foreground-muted">
              {gt`Bot Work is unavailable while Bot mode is off.`}
            </Text>
            <Button
              size="compact"
              tone="secondary"
              label={gt`Close`}
              onPress={() => navigation.goBack()}
            />
          </View>
        </ScreenContent>
      </View>
    );
  }

  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      <SheetHeader title={gt`Bot Work`} onClose={() => navigation.goBack()} />
      <ScreenContent>
        <ScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerClassName="gap-5 px-5 pb-6 pt-2"
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 8 }}
        >
          <View className="flex-row items-center gap-3">
            <BotAvatar
              environmentId={target.environmentId}
              avatar={bot?.avatar ?? null}
              badgeText={badgeText ?? bot?.avatar.badgeText ?? null}
              model={bot?.modelSelection?.model ?? shell?.modelSelection.model ?? null}
              driver={driver}
              provider={
                modelEntry
                  ? {
                      driver: modelEntry.driver,
                      iconUrl: modelEntry.iconUrl,
                      displayName: modelEntry.displayName,
                      accentColor: modelEntry.accentColor,
                    }
                  : null
              }
              size={36}
            />
            <View className="min-w-0 flex-1 gap-0.5">
              <View className="min-w-0 flex-row items-center gap-1.5">
                <Text
                  className="min-w-0 shrink font-t3-semibold text-base text-foreground"
                  numberOfLines={1}
                >
                  {botName}
                </Text>
                {shell !== null && bot === null && botId !== null ? (
                  <View className="rounded-md bg-warning px-1.5 py-0.5">
                    <Text className="text-2xs text-warning-foreground">{gt`Deleted`}</Text>
                  </View>
                ) : bot !== null && !bot.enabled ? (
                  <View className="rounded-md bg-subtle px-1.5 py-0.5">
                    <Text className="text-2xs text-foreground-muted">{gt`Disabled`}</Text>
                  </View>
                ) : null}
              </View>
              <View className="flex-row flex-wrap items-center gap-1.5">
                {bot ? (
                  <Text className="text-xs text-foreground-muted">
                    {roleKindLabel(bot.roleKind, gt)}
                  </Text>
                ) : null}
                {bot && modelSummary ? (
                  <Text className="text-xs text-foreground-muted">·</Text>
                ) : null}
                {modelSummary ? (
                  <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                    {modelSummary}
                  </Text>
                ) : null}
              </View>
            </View>
            <Button
              size="compact"
              tone="secondary"
              label={gt`Edit / Memory`}
              onPress={openBotSettings}
            />
          </View>

          {view === null ||
          (totalItems === 0 && !(settledExpanded && expandedSettledItems.length > 0)) ? (
            <View className="items-center gap-2 px-4 py-10">
              <SymbolView
                name="person.2"
                size={24}
                tintColorClassName="accent-icon-subtle"
                type="monochrome"
              />
              <Text className="font-t3-medium text-sm text-foreground">
                {gt`No project tasks yet`}
              </Text>
              <Text className="max-w-xs text-center text-xs leading-relaxed text-foreground-muted">
                {gt`Pick this Bot in any project thread or discuss new plans here to see cross-project work.`}
              </Text>
            </View>
          ) : (
            <View className="gap-5">
              <BotWorkGroup
                title={gt`Needs Attention`}
                count={view.attention.length}
                tone="warning"
                items={view.attention}
                onOpen={openThread}
              />
              <BotWorkGroup
                title={gt`Working`}
                count={view.working.length}
                tone="info"
                items={view.working}
                onOpen={openThread}
              />
              <BotWorkGroup
                title={gt`Recent Project Threads`}
                count={view.recent.length}
                tone="muted"
                items={view.recent}
                onOpen={openThread}
              />
            </View>
          )}
          {view !== null && botId !== null ? (
            <BotWorkSettledSection
              expanded={settledExpanded}
              onToggle={() => setSettledExpanded((value) => !value)}
              localSettledCount={view.settled.length}
              items={expandedSettledItems}
              isLoading={archivedLoading}
              error={archivedError}
              onRefresh={refreshArchived}
              onOpen={openThread}
            />
          ) : null}
        </ScrollView>
      </ScreenContent>
    </View>
  );
}

function BotWorkSettledSection(props: {
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly localSettledCount: number;
  readonly items: ReadonlyArray<BotWorkItem>;
  readonly isLoading: boolean;
  readonly error: string | null;
  readonly onRefresh: () => void;
  readonly onOpen: (item: BotWorkItem) => void;
}) {
  const gt = useGT();
  return (
    <View className="gap-2">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: props.expanded }}
        className="flex-row items-center gap-1.5 rounded-lg px-1 py-1 active:opacity-60"
        onPress={props.onToggle}
      >
        <SymbolView
          name={props.expanded ? "chevron.down" : "chevron.right"}
          size={12}
          tintColorClassName="accent-icon-subtle"
          type="monochrome"
        />
        <Text className="font-t3-medium text-xs text-foreground-muted">
          {gt`Settled / Archived`}
        </Text>
        {props.localSettledCount > 0 ? (
          <Text className="text-xs tabular-nums text-foreground-muted">
            {props.localSettledCount}
          </Text>
        ) : null}
      </Pressable>
      {props.expanded ? (
        <View className="gap-2">
          {props.items.map((item) => (
            <BotWorkTaskRow
              key={`${item.environmentId}:${item.threadId}`}
              item={item}
              onOpen={props.onOpen}
            />
          ))}
          {props.isLoading ? (
            <View className="items-center py-3">
              <AppActivityIndicator colorClassName="accent-icon-muted" />
            </View>
          ) : props.error !== null ? (
            <View className="gap-2 px-1 py-1">
              <Text className="text-xs text-foreground-muted">
                {gt`Could not load archived threads.`}
              </Text>
              <Button size="compact" tone="text" label={gt`Try again`} onPress={props.onRefresh} />
            </View>
          ) : props.items.length === 0 ? (
            <Text className="px-1 py-2 text-xs text-foreground-muted">
              {gt`No settled or archived project threads.`}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
