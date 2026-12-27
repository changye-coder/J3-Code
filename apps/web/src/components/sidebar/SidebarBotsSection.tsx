import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  compareSidebarBots,
  deriveSidebarBots,
  type SidebarBot,
} from "@t3tools/client-runtime/state/bot-home-work-view";
import type { EnvironmentServerConfig } from "@t3tools/client-runtime/connection";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { BotId } from "@t3tools/contracts/bot";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ContextMenuSource } from "@t3tools/contracts/ipc";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { T, useGT, useMessages } from "gt-react";
import {
  ChevronDownIcon,
  MoreHorizontalIcon,
  PanelRightOpenIcon,
  PlusIcon,
  RotateCcwIcon,
  Settings2Icon,
} from "lucide-react";
import { useRef, useState } from "react";

import { contextMenuSourceOf } from "~/contextMenuSource";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useStableCallback } from "~/hooks/useStableCallback";
import { cn } from "~/lib/utils";
import { readLocalApi } from "~/localApi";
import type { SidebarProviderEntry } from "./sidebarProviderEntries";
import { useRightPanelStore } from "~/rightPanelStore";
import { botHomeEnvironment, botHomeResetKey, useBotHomeResetStore } from "~/state/botHome";
import { useAtomCommand } from "~/state/use-atom-command";
import { textDirection } from "~/textDirection";
import { buildThreadRouteParams } from "~/threadRoutes";

import { BotAvatar } from "../BotAvatar";
import { BotsCategoryIcon } from "../BotsCategoryIcon";
import { botAvatarModel, botAvatarProviderFromEntry, resolveBotProfileBadges } from "../botDisplay";
import { BotHomeResetDialog } from "../chat/BotHomeResetDialog";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";

const BOTS_SECTION_EXPANDED_KEY = "t3code:sidebar:bots-expanded";

interface SidebarBotEntry {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string | null;
  readonly item: SidebarBot;
  readonly badgeText: string | null;
  readonly providerEntries: ReadonlyMap<string, SidebarProviderEntry>;
}

function botEntryKey(environmentId: EnvironmentId, botId: BotId): string {
  return `${environmentId}:${botId}`;
}

function SidebarBotRow(props: {
  readonly entry: SidebarBotEntry;
  readonly showEnvironmentLabel: boolean;
  readonly isActive: boolean;
  readonly isPending: boolean;
  readonly onOpen: (entry: SidebarBotEntry, options?: { readonly openWorkPanel?: boolean }) => void;
  readonly onReset: (entry: SidebarBotEntry) => void;
  readonly onEdit: (environmentId: EnvironmentId) => void;
}) {
  const gt = useGT();
  const { entry, isActive, isPending, showEnvironmentLabel } = props;
  const { environmentId, item, badgeText, providerEntries } = entry;
  const { bot, attentionCount, totalActiveWorkCount } = item;
  const canOpenHome = useAtomValue(botHomeEnvironment.openHomeThread.permissionAtom(environmentId));
  const canResetHome = useAtomValue(
    botHomeEnvironment.resetHomeThread.permissionAtom(environmentId),
  );
  const modelEntry =
    bot.modelSelection === null ? undefined : providerEntries.get(bot.modelSelection.instanceId);
  const canClickOpen = item.homeThreadId !== null || canOpenHome;
  const canOpenWorkPanel = canClickOpen;
  const canReset = canResetHome;

  const handleContextMenu = (event: React.MouseEvent) => {
    const api = readLocalApi();
    if (!api) return;
    event.preventDefault();
    const position = { x: event.clientX, y: event.clientY };
    const source: ContextMenuSource = contextMenuSourceOf(event);
    void (async () => {
      const clicked = await settlePromise(() =>
        api.contextMenu.show(
          [
            {
              id: "open-work-panel",
              label: gt`Open work panel`,
              disabled: !canOpenWorkPanel || isPending,
            },
            {
              id: "reset-conversation",
              label: gt`Reset conversation`,
              disabled: !canReset || isPending,
            },
            {
              id: "edit-profile",
              label: gt`Edit bot profile`,
              icon: "settings",
            },
          ],
          position,
          source,
        ),
      );
      if (clicked._tag === "Failure") return;
      switch (clicked.value) {
        case "open-work-panel":
          props.onOpen(entry, { openWorkPanel: true });
          return;
        case "reset-conversation":
          props.onReset(entry);
          return;
        case "edit-profile":
          props.onEdit(environmentId);
          return;
      }
    })();
  };

  return (
    <li
      data-testid={`sidebar-bot-row-${bot.id}`}
      data-bot-id={bot.id}
      data-environment-id={environmentId}
      className="group/bot-row relative list-none"
    >
      <button
        type="button"
        data-sidebar-row={`bot:${environmentId}:${bot.id}`}
        data-active={isActive ? "true" : undefined}
        aria-current={isActive ? "page" : undefined}
        disabled={isPending || !canClickOpen}
        onClick={() => props.onOpen(entry)}
        onContextMenu={handleContextMenu}
        className={cn(
          "flex h-8 w-full cursor-pointer items-center gap-2 rounded-(--control-radius) px-(--sidebar-row-content-inset) pr-8 text-left text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default disabled:opacity-60",
          isActive
            ? "bg-sidebar-row-selected font-medium text-sidebar-foreground"
            : "text-sidebar-foreground/90 hover:bg-sidebar-row-hover",
        )}
      >
        <BotAvatar
          environmentId={environmentId}
          avatar={bot.avatar}
          badgeText={badgeText ?? bot.avatar.badgeText ?? null}
          model={botAvatarModel(bot, null)}
          driverKind={modelEntry?.driverKind ?? null}
          provider={modelEntry ? botAvatarProviderFromEntry(modelEntry) : null}
          size="sm"
        />
        <span className="min-w-0 flex-1 truncate" dir={textDirection(bot.name)}>
          {bot.name}
        </span>
        {showEnvironmentLabel && entry.environmentLabel ? (
          <span className="shrink-0 truncate text-2xs text-sidebar-muted-foreground">
            {entry.environmentLabel}
          </span>
        ) : null}
        {attentionCount > 0 ? (
          <span
            data-testid={`sidebar-bot-attention-${bot.id}`}
            className="size-1.5 shrink-0 rounded-full bg-warning"
            aria-label={gt`Needs attention`}
          />
        ) : null}
        {totalActiveWorkCount > 0 ? (
          <span
            data-testid={`sidebar-bot-active-count-${bot.id}`}
            className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-2xs font-medium leading-none tabular-nums text-muted-foreground"
          >
            {totalActiveWorkCount}
          </span>
        ) : null}
      </button>
      <div className="absolute inset-y-0 right-1 flex items-center opacity-0 focus-within:opacity-100 group-hover/bot-row:opacity-100 pointer-coarse:opacity-100">
        <Menu>
          <MenuTrigger
            render={
              <Button
                variant="ghost-muted"
                size="icon-xs"
                aria-label={gt`Bot actions for ${{ name: bot.name }}`}
                onClick={(event) => event.stopPropagation()}
              />
            }
          >
            <MoreHorizontalIcon aria-hidden />
          </MenuTrigger>
          <MenuPopup align="end" side="bottom" sideOffset={4}>
            <MenuItem
              disabled={!canOpenWorkPanel || isPending}
              onClick={() => props.onOpen(entry, { openWorkPanel: true })}
            >
              <PanelRightOpenIcon aria-hidden />
              <T>Open work panel</T>
            </MenuItem>
            <MenuItem disabled={!canReset || isPending} onClick={() => props.onReset(entry)}>
              <RotateCcwIcon aria-hidden />
              <T>Reset conversation</T>
            </MenuItem>
            <MenuItem onClick={() => props.onEdit(environmentId)}>
              <Settings2Icon aria-hidden />
              <T>Edit bot profile</T>
            </MenuItem>
          </MenuPopup>
        </Menu>
      </div>
    </li>
  );
}

export function SidebarBotsSection(props: {
  readonly connectedEnvironmentIds: ReadonlyArray<EnvironmentId>;
  readonly serverConfigs: ReadonlyMap<EnvironmentId, EnvironmentServerConfig>;
  readonly environmentLabelById: ReadonlyMap<EnvironmentId, string>;
  readonly providerEntriesByEnvironment: ReadonlyMap<
    string,
    ReadonlyMap<string, SidebarProviderEntry>
  >;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly routeThreadRef: ScopedThreadRef | null;
  readonly onAfterNavigate?: (() => void) | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const [expanded, setExpanded] = useLocalStorage(BOTS_SECTION_EXPANDED_KEY, true, Schema.Boolean);
  const openHomeThread = useAtomCommand(botHomeEnvironment.openHomeThread, {
    reportFailure: false,
  });
  const resetHomeThread = useAtomCommand(botHomeEnvironment.resetHomeThread, {
    reportFailure: false,
  });
  const inFlightKeysRef = useRef<Set<string>>(new Set());
  const latestOpenRequestRef = useRef(0);
  const [openPendingKeys, setOpenPendingKeys] = useState<ReadonlySet<string>>(() => new Set());
  const resetPendingKeys = useBotHomeResetStore((state) => state.pendingKeys);
  const [resetTarget, setResetTarget] = useState<SidebarBotEntry | null>(null);

  const enabledEnvironments = props.connectedEnvironmentIds.filter(
    (environmentId) => props.serverConfigs.get(environmentId)?.settings?.botModeEnabled === true,
  );

  const setPending = (key: string, pending: boolean) => {
    setOpenPendingKeys((current) => {
      const next = new Set(current);
      if (pending) next.add(key);
      else next.delete(key);
      return next;
    });
  };

  const navigateToThread = (
    environmentId: EnvironmentId,
    threadId: ThreadId,
    openWorkPanel: boolean,
  ) => {
    const ref = scopeThreadRef(environmentId, threadId);
    if (openWorkPanel) {
      useRightPanelStore.getState().open(ref, "bot-work");
    }
    props.onAfterNavigate?.();
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(ref),
    });
  };

  const handleOpenSettings = useStableCallback((environmentId: EnvironmentId) => {
    props.onAfterNavigate?.();
    void navigate({
      to: "/settings/collaboration",
      search: { machine: environmentId },
      hash: "collaboration-bots",
    });
  });

  const handleOpen = useStableCallback(
    (entry: SidebarBotEntry, options?: { readonly openWorkPanel?: boolean }) => {
      const openWorkPanel = options?.openWorkPanel === true;
      const requestId = ++latestOpenRequestRef.current;
      if (entry.item.homeThreadId !== null) {
        navigateToThread(entry.environmentId, entry.item.homeThreadId, openWorkPanel);
        return;
      }
      const key = botEntryKey(entry.environmentId, entry.item.botId);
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
            navigateToThread(entry.environmentId, result.value.threadId, openWorkPanel);
          }
        } else if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
          const error = squashAtomCommandFailure(result);
          toastManager.add({
            type: "error",
            title: gt`Could not open Bot Home Chat`,
            description: thrownErrorMessage(error, messages) ?? gt`Try again.`,
          });
        }
      })();
    },
  );

  const executeReset = useStableCallback((entry: SidebarBotEntry) => {
    const key = botHomeResetKey(entry.environmentId, entry.item.botId);
    if (!useBotHomeResetStore.getState().tryAcquire(key)) return;
    setResetTarget(null);
    void (async () => {
      const result = await resetHomeThread({
        environmentId: entry.environmentId,
        input: {
          botId: entry.item.botId,
          ...(entry.item.homeThreadId !== null
            ? { expectedThreadId: entry.item.homeThreadId }
            : {}),
        },
      });
      useBotHomeResetStore.getState().release(key);
      if (result._tag === "Success") {
        navigateToThread(entry.environmentId, result.value.threadId, false);
        toastManager.add({
          type: "success",
          title: gt`Started a fresh conversation`,
          description: gt`Conversation history was cleared. Memory is kept.`,
        });
      } else if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add({
          type: "error",
          title: gt`Could not reset Bot conversation`,
          description: thrownErrorMessage(error, messages) ?? gt`Try again.`,
        });
      }
    })();
  });

  const handleReset = useStableCallback((entry: SidebarBotEntry) => {
    const key = botHomeResetKey(entry.environmentId, entry.item.botId);
    if (useBotHomeResetStore.getState().pendingKeys.has(key)) return;
    setResetTarget(entry);
  });

  if (enabledEnvironments.length === 0) return null;

  const entries: Array<SidebarBotEntry> = [];
  let totalAttentionCount = 0;
  let totalActiveWorkCount = 0;
  for (const environmentId of enabledEnvironments) {
    const config = props.serverConfigs.get(environmentId);
    if (!config?.settings) continue;
    const bots = deriveSidebarBots({
      botModeEnabled: true,
      bots: config.settings.collaboration.bots,
      threadShells: props.threads,
      projects: props.projects,
      environmentId,
    });
    const providerEntries =
      props.providerEntriesByEnvironment.get(environmentId) ??
      new Map<string, SidebarProviderEntry>();
    const badges = resolveBotProfileBadges(
      bots.map((item) => item.bot),
      [...providerEntries.values()],
    );
    const environmentLabel = props.environmentLabelById.get(environmentId) ?? null;
    for (const item of bots) {
      totalAttentionCount += item.attentionCount;
      totalActiveWorkCount += item.totalActiveWorkCount;
      entries.push({
        environmentId,
        environmentLabel,
        item,
        badgeText: badges.get(item.botId) ?? null,
        providerEntries,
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

  const primaryBotEnvironmentId = enabledEnvironments[0]!;
  const showEnvironmentLabel = enabledEnvironments.length > 1;

  return (
    <section
      data-testid="sidebar-bots-section"
      aria-label={gt`Bots`}
      className="mb-2 flex flex-col gap-0.5"
    >
      <div className="group/bots-header relative flex h-7 items-center">
        <button
          type="button"
          data-testid="sidebar-bots-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
          className="flex h-7 w-full cursor-pointer items-center gap-1.5 rounded-(--control-radius) px-(--sidebar-row-content-inset) text-left text-xs font-medium text-sidebar-muted-foreground outline-none transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <BotsCategoryIcon className="size-3.5" />
          <span className="min-w-0 flex-1 truncate">
            <T context="sidebar section">Bots</T>
          </span>
          {totalAttentionCount > 0 ? (
            <span
              data-testid="sidebar-bots-aggregate-attention"
              className="size-1.5 shrink-0 rounded-full bg-warning"
              aria-label={gt`Bots need attention`}
            />
          ) : null}
          <span
            className={cn(
              "flex min-w-0 shrink-0 justify-end group-hover/bots-header:min-w-5 group-focus-within/bots-header:min-w-5 pointer-coarse:min-w-5",
              totalActiveWorkCount === 0 &&
                "-ml-1.5 group-hover/bots-header:ml-0 group-focus-within/bots-header:ml-0 pointer-coarse:ml-0",
            )}
          >
            {totalActiveWorkCount > 0 ? (
              <span
                data-testid="sidebar-bots-aggregate-count"
                className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-2xs font-medium leading-none tabular-nums text-muted-foreground group-hover/bots-header:invisible group-focus-within/bots-header:invisible pointer-coarse:invisible"
              >
                {totalActiveWorkCount}
              </span>
            ) : null}
          </span>
          <ChevronDownIcon
            aria-hidden
            className={cn("size-3 shrink-0 transition-transform", !expanded && "-rotate-90")}
          />
        </button>
        <span className="absolute inset-y-0 right-6 flex items-center opacity-0 focus-within:opacity-100 group-hover/bots-header:opacity-100 pointer-coarse:opacity-100">
          <SharedTooltipTrigger
            render={
              <Button
                variant="ghost-muted"
                size="icon-xs"
                data-testid="sidebar-bots-add"
                aria-label={gt`Manage collaboration Bots`}
                onClick={() => handleOpenSettings(primaryBotEnvironmentId)}
              />
            }
            label={gt`Manage collaboration Bots`}
          >
            <PlusIcon aria-hidden />
          </SharedTooltipTrigger>
        </span>
      </div>
      {expanded ? (
        entries.length === 0 ? (
          <button
            type="button"
            data-testid="sidebar-bots-empty"
            onClick={() => handleOpenSettings(primaryBotEnvironmentId)}
            className="mx-0.5 cursor-pointer rounded-(--control-radius) px-(--sidebar-row-content-inset) py-1.5 text-left text-xs text-sidebar-muted-foreground transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <T>No formal bots yet. Create one in Settings.</T>
          </button>
        ) : (
          <ul role="list" className="flex flex-col gap-px">
            {entries.map((entry) => {
              const key = botEntryKey(entry.environmentId, entry.item.botId);
              const isActive =
                entry.item.homeThreadId !== null &&
                props.routeThreadRef?.environmentId === entry.environmentId &&
                props.routeThreadRef?.threadId === entry.item.homeThreadId;
              return (
                <SidebarBotRow
                  key={key}
                  entry={entry}
                  showEnvironmentLabel={showEnvironmentLabel}
                  isActive={isActive}
                  isPending={openPendingKeys.has(key) || resetPendingKeys.has(key)}
                  onOpen={handleOpen}
                  onReset={handleReset}
                  onEdit={handleOpenSettings}
                />
              );
            })}
          </ul>
        )
      ) : null}
      <BotHomeResetDialog
        open={resetTarget !== null}
        botName={resetTarget?.item.bot.name ?? null}
        pending={
          resetTarget !== null &&
          resetPendingKeys.has(botHomeResetKey(resetTarget.environmentId, resetTarget.item.botId))
        }
        onOpenChange={(open) => {
          if (!open) setResetTarget(null);
        }}
        onConfirm={() => {
          if (resetTarget !== null) executeReset(resetTarget);
        }}
      />
    </section>
  );
}
