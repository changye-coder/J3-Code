import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  deriveBotWorkPanelView,
  isBotHomeChatThread,
  type BotWorkItem,
} from "@t3tools/client-runtime/state/bot-home-work-view";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import { presentThreadShell } from "@t3tools/client-runtime/state/shell";
import { resolveThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import type {
  BotId,
  BotRoleKind,
  CollaborationBotProfile,
  EnvironmentId,
  ScopedThreadRef,
  ThreadId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  AlertCircleIcon,
  BotIcon,
  ChevronDownIcon,
  PanelRightOpenIcon,
  Settings2Icon,
} from "lucide-react";
import { useState } from "react";

import { RelativeTime } from "~/components/RelativeTime";
import { useArchivedThreadSnapshots } from "~/lib/archivedThreadsState";
import { openSideThread } from "~/lib/sideChatPane";
import { cn } from "~/lib/utils";
import { isThreadPoppedOut } from "~/threadPopoutStore";
import {
  useProjects,
  useQuietThreadShell,
  useQuietThreadShells,
  useServerConfigs,
} from "~/state/entities";
import { useEnvironmentProviders } from "~/state/environments";
import { buildThreadRouteParams } from "~/threadRoutes";
import { textDirection } from "~/textDirection";
import { applyProviderInstanceSettings, deriveProviderInstanceEntries } from "~/providerInstances";

import { BotAvatar } from "../BotAvatar";
import { botAvatarModel, botAvatarProviderFromEntry, resolveBotProfileBadges } from "../botDisplay";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { ScrollArea } from "../ui/scroll-area";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import { TooltipProvider } from "../ui/tooltip";

function botRoleLabel(roleKind: BotRoleKind, gt: ReturnType<typeof useGT>): string {
  switch (roleKind) {
    case "lead":
      return gt`Lead`;
    case "worker":
      return gt`Worker`;
    case "both":
      return gt`Lead & Worker`;
  }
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
  readonly canOpenSideChat: boolean;
  readonly onOpenMain: (item: BotWorkItem) => void;
  readonly onOpenSideChat: (item: BotWorkItem) => void;
}) {
  const gt = useGT();
  const { item } = props;
  const title = item.title.trim() || gt`Untitled thread`;
  const statusLabel = workItemStatusLabel(item, gt);
  return (
    <div
      data-slot="bot-work-item"
      data-testid={`bot-work-item-${item.threadId}`}
      className="group/bot-work-item flex items-start gap-2 rounded-(--control-radius) border border-border/60 bg-background/60 p-2 transition-colors hover:bg-accent/50"
    >
      <button
        type="button"
        onClick={() => props.onOpenMain(item)}
        className="flex min-w-0 flex-1 cursor-pointer flex-col gap-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring rounded-sm"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          {item.needsAttention ? (
            <span className="size-1.5 shrink-0 rounded-full bg-warning" aria-hidden />
          ) : item.isWorking ? (
            <span className="size-1.5 shrink-0 rounded-full bg-info" aria-hidden />
          ) : null}
          <span
            className="min-w-0 flex-1 truncate text-sm font-medium text-foreground"
            dir={textDirection(title)}
          >
            {title}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-2xs text-muted-foreground">
          <Badge variant="outline" size="sm">
            {item.projectTitle}
          </Badge>
          <Badge variant={item.role === "subagent" ? "info" : "secondary"} size="sm">
            {item.role === "subagent" ? <T>Subagent</T> : <T>Main chat</T>}
          </Badge>
          <span className="truncate">{statusLabel}</span>
          <span aria-hidden>·</span>
          <RelativeTime timestamp={item.updatedAt} />
        </div>
      </button>
      {props.canOpenSideChat ? (
        <SharedTooltipTrigger
          render={
            <Button
              variant="ghost-muted"
              size="icon-micro"
              data-testid={`bot-work-side-chat-${item.threadId}`}
              aria-label={gt`Open in side chat`}
              onClick={() => props.onOpenSideChat(item)}
            />
          }
          label={gt`Open in side chat`}
        >
          <PanelRightOpenIcon aria-hidden />
        </SharedTooltipTrigger>
      ) : null}
    </div>
  );
}

function BotWorkGroup(props: {
  readonly title: string;
  readonly count: number;
  readonly tone?: "warning" | "info" | "muted";
  readonly items: ReadonlyArray<BotWorkItem>;
  readonly canOpenSideChat: boolean;
  readonly onOpenMain: (item: BotWorkItem) => void;
  readonly onOpenSideChat: (item: BotWorkItem) => void;
}) {
  if (props.items.length === 0) return null;
  return (
    <section
      data-testid={`bot-work-group-${props.tone ?? "default"}`}
      className="flex flex-col gap-1.5"
    >
      <div className="flex items-center gap-1.5 px-0.5 text-2xs font-medium text-muted-foreground">
        {props.tone === "warning" ? (
          <AlertCircleIcon aria-hidden className="size-3 shrink-0 text-warning" />
        ) : null}
        <span className="truncate">{props.title}</span>
        <span className="tabular-nums text-muted-foreground/80">{props.count}</span>
      </div>
      <div className="flex flex-col gap-1.5">
        {props.items.map((item) => (
          <BotWorkTaskRow
            key={`${item.environmentId}:${item.threadId}`}
            item={item}
            canOpenSideChat={props.canOpenSideChat}
            onOpenMain={props.onOpenMain}
            onOpenSideChat={props.onOpenSideChat}
          />
        ))}
      </div>
    </section>
  );
}

function deriveExpandedArchivedItems(input: {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
  readonly homeThreadId: ThreadId;
  readonly settledItems: ReadonlyArray<BotWorkItem>;
  readonly projectTitleById: ReadonlyMap<string, string>;
  readonly scratchProjectIds: ReadonlySet<string>;
  readonly scratchWorkspaceRoot: string | null;
  readonly snapshotEntry:
    | ReturnType<typeof useArchivedThreadSnapshots>["snapshots"][number]
    | undefined;
}): ReadonlyArray<BotWorkItem> {
  const merged = new Map<string, BotWorkItem>();
  for (const item of input.settledItems) {
    merged.set(item.threadId, item);
  }
  const projectTitles = new Map(input.projectTitleById);
  const scratchIds = new Set(input.scratchProjectIds);
  const entry = input.snapshotEntry;
  if (entry !== undefined) {
    for (const project of entry.snapshot.projects) {
      if (isScratchProject(project, input.scratchWorkspaceRoot)) scratchIds.add(project.id);
      if (!projectTitles.has(project.id)) projectTitles.set(project.id, project.title);
    }
    for (const rawThread of entry.snapshot.threads) {
      const thread = presentThreadShell(input.environmentId, rawThread);
      if (
        thread.deletedAt !== null ||
        thread.botId !== input.botId ||
        thread.id === input.homeThreadId ||
        isBotHomeChatThread(thread) ||
        scratchIds.has(thread.projectId) ||
        merged.has(thread.id)
      ) {
        continue;
      }
      const isSubagent =
        thread.delegatedFrom != null || thread.lineage.relationshipToParent === "subagent";
      merged.set(thread.id, {
        threadId: thread.id,
        environmentId: input.environmentId,
        projectId: thread.projectId,
        projectTitle: projectTitles.get(thread.projectId) ?? thread.projectId,
        title: thread.title,
        role: isSubagent ? "subagent" : "main",
        parentThreadId: isSubagent
          ? (thread.delegatedFrom?.threadId ?? thread.lineage.parentThreadId)
          : null,
        status: resolveThreadListStatus(thread),
        updatedAt: thread.updatedAt,
        createdAt: thread.createdAt,
        isArchived: true,
        isSettled: thread.settledOverride === "settled",
        needsAttention: false,
        isWorking: false,
        branch: thread.branch,
        worktreePath: thread.worktreePath,
      });
    }
  }
  return [...merged.values()].toSorted((left, right) => {
    const leftMs = Date.parse(left.updatedAt);
    const rightMs = Date.parse(right.updatedAt);
    return (Number.isFinite(rightMs) ? rightMs : 0) - (Number.isFinite(leftMs) ? leftMs : 0);
  });
}

function BotWorkExpandedArchivedList(props: {
  readonly items: ReadonlyArray<BotWorkItem>;
  readonly isLoading: boolean;
  readonly error: string | null;
  readonly canOpenSideChat: boolean;
  readonly onOpenMain: (item: BotWorkItem) => void;
  readonly onOpenSideChat: (item: BotWorkItem) => void;
}) {
  const gt = useGT();
  const { items, isLoading, error } = props;
  return (
    <div className="flex flex-col gap-1.5">
      {items.map((item) => (
        <BotWorkTaskRow
          key={`${item.environmentId}:${item.threadId}`}
          item={item}
          canOpenSideChat={props.canOpenSideChat}
          onOpenMain={props.onOpenMain}
          onOpenSideChat={props.onOpenSideChat}
        />
      ))}
      {isLoading ? (
        <div
          data-testid="bot-work-archived-loading"
          className="flex items-center gap-1.5 px-1 py-1 text-2xs text-muted-foreground"
        >
          <Spinner size="xs" />
          <span>{gt`Loading archived threads…`}</span>
        </div>
      ) : error !== null ? (
        <p className="px-1 py-1 text-2xs text-destructive">{error}</p>
      ) : items.length === 0 ? (
        <p className="px-1 py-1 text-2xs text-muted-foreground">
          <T>No settled or archived project threads yet.</T>
        </p>
      ) : null}
    </div>
  );
}

export function BotWorkPanel({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const navigate = useNavigate();
  const [settledExpanded, setSettledExpanded] = useState(false);
  const currentShell = useQuietThreadShell(threadRef);
  const serverConfig = useServerConfigs().get(threadRef.environmentId);
  const threadShells = useQuietThreadShells(false);
  const projects = useProjects();
  const providers = useEnvironmentProviders().get(threadRef.environmentId);
  const settings = serverConfig?.settings;
  const botId = currentShell?.botId ?? null;
  const botsRecord = settings?.collaboration?.bots ?? {};
  const bot: CollaborationBotProfile | null = botId === null ? null : (botsRecord[botId] ?? null);
  const entries = settings
    ? applyProviderInstanceSettings(deriveProviderInstanceEntries(providers ?? []), settings, null)
    : [];
  const modelEntry =
    bot?.modelSelection == null
      ? undefined
      : entries.find((entry) => entry.instanceId === bot.modelSelection?.instanceId);
  const badges = resolveBotProfileBadges(bot ? [bot] : [], entries);
  const canOpenSideChat = !isThreadPoppedOut(threadRef);

  const navigateToThread = (targetThreadId: ThreadId, environmentId?: EnvironmentId) => {
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(
        scopeThreadRef(environmentId ?? threadRef.environmentId, targetThreadId),
      ),
    });
  };

  const handleOpenMain = (item: BotWorkItem) => {
    navigateToThread(item.threadId, item.environmentId);
  };

  const handleOpenSideChat = (item: BotWorkItem) => {
    openSideThread({
      threadRef: scopeThreadRef(item.environmentId, item.threadId),
      panelRef: threadRef,
      intent: "panel",
      navigate: (ref) => {
        void navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(ref),
        });
      },
    });
  };

  const handleOpenSettings = () => {
    void navigate({
      to: "/settings/collaboration",
      search: { machine: threadRef.environmentId },
      hash: "collaboration-bots",
    });
  };

  const view =
    botId === null
      ? null
      : deriveBotWorkPanelView({
          botId,
          homeThreadId: threadRef.threadId,
          threadShells,
          projects,
          environmentId: threadRef.environmentId,
        });

  const totalItems =
    view === null
      ? 0
      : view.attention.length + view.working.length + view.recent.length + view.settled.length;
  const projectTitleById = new Map<string, string>();
  const scratchProjectIds = new Set<string>();
  for (const project of projects) {
    if (project.environmentId !== threadRef.environmentId) continue;
    projectTitleById.set(project.id, project.title);
    if (project.isScratch) scratchProjectIds.add(project.id);
  }
  const archivedEnvironmentIds = settledExpanded && botId !== null ? [threadRef.environmentId] : [];
  const archivedSnapshots = useArchivedThreadSnapshots(archivedEnvironmentIds);
  const expandedArchivedItems =
    settledExpanded && botId !== null && view !== null
      ? deriveExpandedArchivedItems({
          environmentId: threadRef.environmentId,
          botId,
          homeThreadId: threadRef.threadId,
          settledItems: view.settled,
          projectTitleById,
          scratchProjectIds,
          scratchWorkspaceRoot: serverConfig?.scratchWorkspaceRoot ?? null,
          snapshotEntry: archivedSnapshots.snapshots[0],
        })
      : [];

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

  return (
    <TooltipProvider>
      <div
        data-slot="bot-work-panel"
        data-testid="bot-work-panel"
        className="flex h-full min-h-0 flex-col"
      >
        <div
          data-slot="bot-work-identity"
          data-testid="bot-work-identity"
          className="flex items-start gap-2.5 border-b border-border/60 p-3"
        >
          <BotAvatar
            environmentId={threadRef.environmentId}
            avatar={bot?.avatar ?? null}
            badgeText={bot ? (badges.get(bot.id) ?? bot.avatar.badgeText ?? null) : null}
            model={bot ? botAvatarModel(bot, currentShell?.modelSelection.model) : null}
            driverKind={modelEntry?.driverKind ?? null}
            provider={modelEntry ? botAvatarProviderFromEntry(modelEntry) : null}
            size="md"
          />
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-1.5">
              <h3
                className="min-w-0 truncate text-sm font-semibold text-foreground"
                dir={textDirection(bot?.name ?? currentShell?.title ?? "")}
              >
                {bot?.name ?? currentShell?.title ?? gt`Deleted Bot`}
              </h3>
              {bot === null ? (
                <Badge variant="warning" size="sm">
                  <T>Deleted</T>
                </Badge>
              ) : !bot.enabled ? (
                <Badge variant="outline" size="sm">
                  <T>Disabled</T>
                </Badge>
              ) : null}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-2xs text-muted-foreground">
              {bot ? <span>{botRoleLabel(bot.roleKind, gt)}</span> : null}
              {bot && modelSummary ? <span aria-hidden>·</span> : null}
              {modelSummary ? <span className="truncate">{modelSummary}</span> : null}
            </div>
          </div>
          <Button
            variant="outline"
            size="xs"
            data-testid="bot-work-edit-button"
            onClick={handleOpenSettings}
          >
            <Settings2Icon aria-hidden />
            <T>Edit / Memory</T>
          </Button>
        </div>

        <ScrollArea scrollFade className="min-h-0 flex-1">
          {view === null ? (
            <div
              data-testid="bot-work-empty"
              className="flex flex-col items-center justify-center gap-2 p-6 text-center"
            >
              <BotIcon aria-hidden className="size-6 text-muted-foreground/60" />
              <p className="text-sm font-medium text-foreground">
                <T>No project tasks yet</T>
              </p>
              <p className="max-w-xs text-xs leading-relaxed text-muted-foreground">
                <T>
                  Pick this Bot in any project thread or discuss new plans here to see cross-project
                  work.
                </T>
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-4 p-3">
              {totalItems === 0 && !(settledExpanded && expandedArchivedItems.length > 0) ? (
                <div
                  data-testid="bot-work-empty"
                  className="flex flex-col items-center justify-center gap-2 p-4 text-center"
                >
                  <BotIcon aria-hidden className="size-6 text-muted-foreground/60" />
                  <p className="text-sm font-medium text-foreground">
                    <T>No project tasks yet</T>
                  </p>
                  <p className="max-w-xs text-xs leading-relaxed text-muted-foreground">
                    <T>
                      Pick this Bot in any project thread or discuss new plans here to see
                      cross-project work.
                    </T>
                  </p>
                </div>
              ) : null}
              <BotWorkGroup
                title={gt`Needs Attention`}
                count={view.attention.length}
                tone="warning"
                items={view.attention}
                canOpenSideChat={canOpenSideChat}
                onOpenMain={handleOpenMain}
                onOpenSideChat={handleOpenSideChat}
              />
              <BotWorkGroup
                title={gt`Working`}
                count={view.working.length}
                tone="info"
                items={view.working}
                canOpenSideChat={canOpenSideChat}
                onOpenMain={handleOpenMain}
                onOpenSideChat={handleOpenSideChat}
              />
              <BotWorkGroup
                title={gt`Recent Project Threads`}
                count={view.recent.length}
                tone="muted"
                items={view.recent}
                canOpenSideChat={canOpenSideChat}
                onOpenMain={handleOpenMain}
                onOpenSideChat={handleOpenSideChat}
              />
              {botId !== null ? (
                <section data-testid="bot-work-group-settled" className="flex flex-col gap-1.5">
                  <button
                    type="button"
                    data-testid="bot-work-settled-toggle"
                    aria-expanded={settledExpanded}
                    onClick={() => setSettledExpanded((value) => !value)}
                    className="flex w-full cursor-pointer items-center gap-1.5 rounded-sm px-0.5 py-1 text-left text-2xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    <ChevronDownIcon
                      aria-hidden
                      className={cn(
                        "size-3 shrink-0 transition-transform",
                        !settledExpanded && "-rotate-90",
                      )}
                    />
                    <span>
                      <T>Settled / Archived</T>
                    </span>
                    {view.settled.length > 0 ? (
                      <span className="tabular-nums text-muted-foreground/80">
                        {view.settled.length}
                      </span>
                    ) : null}
                  </button>
                  {settledExpanded ? (
                    <BotWorkExpandedArchivedList
                      items={expandedArchivedItems}
                      isLoading={archivedSnapshots.isLoading}
                      error={archivedSnapshots.error}
                      canOpenSideChat={canOpenSideChat}
                      onOpenMain={handleOpenMain}
                      onOpenSideChat={handleOpenSideChat}
                    />
                  ) : null}
                </section>
              ) : null}
            </div>
          )}
        </ScrollArea>
      </div>
    </TooltipProvider>
  );
}
