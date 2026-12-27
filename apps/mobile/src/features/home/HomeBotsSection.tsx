import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerConfig } from "@t3tools/contracts/server";
import { useGT, useMessages } from "gt-react-native";
import { useMemo, useRef, useState } from "react";
import { Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { BotAvatar } from "../../components/BotAvatar";
import { BotsCategoryIcon } from "../../components/BotsCategoryIcon";
import * as Dialog from "../../components/ui/Dialog";
import { cn } from "../../lib/cn";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { botHomeEnvironment } from "../../state/botHome";
import { readEnvironmentScope } from "../../state/session";
import { useSavedEnvironmentLabels } from "../../state/use-remote-environment-registry";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  deriveHomeBotEntries,
  homeBotEntriesSpanMultipleEnvironments,
  type HomeBotEntry,
} from "./homeBots";

export function HomeBotsSection(props: {
  readonly environmentIds: ReadonlyArray<EnvironmentId>;
  readonly serverConfigs: ReadonlyMap<EnvironmentId, ServerConfig>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly selectedThreadKey: string | null;
  readonly onOpenThread: (target: {
    readonly environmentId: string;
    readonly threadId: string;
  }) => void;
  readonly onOpenCollaborationSettings: (environmentId: EnvironmentId) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const environmentLabelsById = useSavedEnvironmentLabels();
  const [expanded, setExpanded] = useState(true);
  const entries = useMemo(
    () =>
      deriveHomeBotEntries({
        environmentIds: props.environmentIds,
        serverConfigs: props.serverConfigs,
        threadShells: props.threads,
        projects: props.projects,
      }),
    [props.environmentIds, props.serverConfigs, props.threads, props.projects],
  );
  const openHomeThread = useAtomCommand(botHomeEnvironment.openHomeThread, {
    reportFailure: false,
  });
  const inFlightKeysRef = useRef<Set<string>>(new Set());
  const latestOpenRequestRef = useRef(0);
  const [pendingKeys, setPendingKeys] = useState<ReadonlySet<string>>(() => new Set());

  const setPending = (key: string, pending: boolean) => {
    setPendingKeys((current) => {
      const next = new Set(current);
      if (pending) next.add(key);
      else next.delete(key);
      return next;
    });
  };

  const openBot = (entry: HomeBotEntry) => {
    const requestId = ++latestOpenRequestRef.current;
    if (entry.item.homeThreadId !== null) {
      props.onOpenThread({
        environmentId: String(entry.environmentId),
        threadId: String(entry.item.homeThreadId),
      });
      return;
    }
    if (!readEnvironmentScope(entry.environmentId, AuthOrchestrationOperateScope)) return;
    const key = `${entry.environmentId}:${entry.item.botId}`;
    if (inFlightKeysRef.current.has(key)) return;
    inFlightKeysRef.current.add(key);
    setPending(key, true);
    void (async () => {
      const result = await openHomeThread({
        environmentId: entry.environmentId,
        input: { botId: entry.item.botId },
      });
      inFlightKeysRef.current.delete(key);
      setPending(key, false);
      if (result._tag === "Success") {
        if (latestOpenRequestRef.current === requestId) {
          props.onOpenThread({
            environmentId: String(entry.environmentId),
            threadId: String(result.value.threadId),
          });
        }
      } else if (!isAtomCommandInterrupted(result)) {
        Dialog.alert(
          gt`Could not open Bot Home Chat`,
          errorDisplayMessage(squashAtomCommandFailure(result), m) ?? gt`Try again.`,
        );
      }
    })();
  };

  const totalAttentionCount = entries.reduce(
    (total, entry) => total + entry.item.attentionCount,
    0,
  );
  const totalActiveWorkCount = entries.reduce(
    (total, entry) => total + entry.item.totalActiveWorkCount,
    0,
  );
  const settingsEnvironmentId = props.environmentIds[0];
  const showEnvironmentLabels = homeBotEntriesSpanMultipleEnvironments(entries);

  return (
    <View className="pb-1">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Bots`}
        accessibilityState={{ expanded }}
        className="min-h-[40px] flex-row items-center gap-2 px-4 pt-1 active:opacity-60"
        onPress={() => setExpanded((value) => !value)}
      >
        <BotsCategoryIcon size={16} />
        <Text className="min-w-0 flex-1 font-t3-medium text-sm text-foreground-muted">
          {gt({ context: "sidebar section" })`Bots`}
        </Text>
        {totalAttentionCount > 0 ? (
          <View
            accessibilityLabel={gt`Bots need attention`}
            className="size-1.5 shrink-0 rounded-full bg-warning"
          />
        ) : null}
        {totalActiveWorkCount > 0 ? (
          <View className="shrink-0 rounded-full bg-subtle px-1.5 py-0.5">
            <Text className="text-2xs font-t3-medium tabular-nums text-foreground-muted">
              {totalActiveWorkCount}
            </Text>
          </View>
        ) : null}
        <SymbolView
          name={expanded ? "chevron.up" : "chevron.down"}
          size={12}
          tintColorClassName="accent-icon-subtle"
          type="monochrome"
        />
      </Pressable>
      {expanded ? (
        entries.length === 0 ? (
          <Pressable
            accessibilityRole="button"
            className="px-4 py-2 active:opacity-60"
            onPress={() => {
              if (settingsEnvironmentId !== undefined) {
                props.onOpenCollaborationSettings(settingsEnvironmentId);
              }
            }}
          >
            <Text className="text-xs text-foreground-muted">
              {gt`No formal bots yet. Create one in Settings → Collaboration.`}
            </Text>
          </Pressable>
        ) : (
          entries.map((entry) => {
            const key = `${entry.environmentId}:${entry.item.botId}`;
            const isActive =
              entry.item.homeThreadId !== null &&
              scopedThreadKey(entry.environmentId, entry.item.homeThreadId) ===
                props.selectedThreadKey;
            return (
              <HomeBotRow
                key={key}
                entry={entry}
                environmentLabel={
                  showEnvironmentLabels
                    ? (environmentLabelsById.get(entry.environmentId) ?? null)
                    : null
                }
                isActive={isActive}
                pending={pendingKeys.has(key)}
                onOpen={openBot}
              />
            );
          })
        )
      ) : null}
    </View>
  );
}

function HomeBotRow(props: {
  readonly entry: HomeBotEntry;
  readonly environmentLabel: string | null;
  readonly isActive: boolean;
  readonly pending: boolean;
  readonly onOpen: (entry: HomeBotEntry) => void;
}) {
  const gt = useGT();
  const { entry, pending } = props;
  const canOpenHome = useAtomValue(
    botHomeEnvironment.openHomeThread.permissionAtom(entry.environmentId),
  );
  const canOpen = entry.item.homeThreadId !== null || canOpenHome;
  const disabled = pending || !canOpen;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[
        entry.item.bot.name,
        entry.item.bot.role,
        entry.item.attentionCount > 0 ? gt`Needs attention` : null,
      ]
        .filter(Boolean)
        .join(", ")}
      accessibilityState={{ disabled, selected: props.isActive }}
      disabled={disabled}
      className={cn(
        "min-h-[48px] flex-row items-center gap-3 rounded-xl px-4 active:bg-subtle",
        props.isActive && "bg-grouped-card",
        !canOpen && "opacity-60",
      )}
      onPress={() => props.onOpen(entry)}
    >
      <BotAvatar
        environmentId={entry.environmentId}
        avatar={entry.item.bot.avatar}
        badgeText={props.entry.badgeText ?? entry.item.bot.avatar.badgeText ?? null}
        model={entry.model}
        driver={entry.driver}
        provider={entry.provider}
        size={26}
      />
      <Text
        className={cn(
          "min-w-0 flex-1 text-base text-foreground",
          props.isActive ? "font-t3-semibold" : "font-t3-medium",
        )}
        numberOfLines={1}
      >
        {entry.item.bot.name}
      </Text>
      {props.environmentLabel !== null ? (
        <Text className="shrink text-2xs text-foreground-muted" numberOfLines={1}>
          {props.environmentLabel}
        </Text>
      ) : null}
      {entry.item.attentionCount > 0 ? (
        <View
          accessibilityLabel={gt`Needs attention`}
          className="size-1.5 shrink-0 rounded-full bg-warning"
        />
      ) : null}
      {entry.item.totalActiveWorkCount > 0 ? (
        <View className="shrink-0 rounded-full bg-subtle px-1.5 py-0.5">
          <Text className="text-2xs font-t3-medium tabular-nums text-foreground-muted">
            {entry.item.totalActiveWorkCount}
          </Text>
        </View>
      ) : null}
      {pending ? <AppActivityIndicator colorClassName="accent-icon-muted" /> : null}
    </Pressable>
  );
}
