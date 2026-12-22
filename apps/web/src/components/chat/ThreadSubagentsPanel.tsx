import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  sideThreadComposer,
  sideThreadKindOf,
  type SideThreadOpenIntent,
} from "@t3tools/client-runtime/side-thread";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import {
  deriveCollaborationFeed,
  deriveCollaborationFlow,
  deriveCollaborationOverview,
  mergeCollaborationDispatches,
} from "@t3tools/client-runtime/state/subagent-collaboration-view";
import { partitionThreadSubagentsOverview } from "@t3tools/client-runtime/state/subagent-archive";
import { summarizeSubagentStatuses } from "@t3tools/client-runtime/state/subagent-display";
import {
  deriveThreadSubagentsOverview,
  isSubagentShellActive,
  partitionProjectionSubagents,
} from "@t3tools/client-runtime/state/thread-subagents";
import { threadFamilyRead } from "@t3tools/client-runtime/state/threads";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type NodeId,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as DateTime from "effect/DateTime";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { ArchiveIcon, BotIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { useArchivedSubagents, useArchivedSubagentsStore } from "~/archivedSubagentsStore";
import { useNowAfter } from "~/hooks/useDeadline";
import { openSideThread } from "~/lib/sideChatPane";
import { requestWorkspaceFocus } from "~/lib/workspaceFocus";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";
import {
  readThreadShell,
  useDescendantSubagentShells,
  useHiddenThreadKeys,
  useProjects,
  useQuietThreadProjection,
  useQuietThreadShell,
  useRemoteSubagentShells,
  useReopenedRemoteTasks,
  useServerConfigs,
} from "~/state/entities";
import { useEnvironment, useEnvironmentProviders } from "~/state/environments";
import { orchestrationEnvironment } from "~/state/orchestration";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentScope } from "~/state/session";
import { threadEnvironment, threadFamilies } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { buildThreadRouteParams } from "~/threadRoutes";

import { useOpenThreadFamily } from "../ThreadRouteView";
import { Button } from "../ui/button";
import { ScrollArea } from "../ui/scroll-area";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { TooltipProvider } from "../ui/tooltip";
import { SubagentsFeedTab } from "./SubagentsFeedTab";
import { SubagentsFlowTab } from "./SubagentsFlowTab";
import { SubagentsOverviewTab, type OverviewTabContextValue } from "./SubagentsOverviewTab";
import {
  toCollaborationProjectionInput,
  type PanelSubagentStopTarget,
  type SubagentsPanelTab,
} from "./threadSubagentsPanel.logic";

function focusOpenedPanelThread(parentRef: ScopedThreadRef, childThreadId: ThreadId) {
  const kind = sideThreadKindOf(
    readThreadShell(scopeThreadRef(parentRef.environmentId, childThreadId))?.source ?? null,
  );
  requestWorkspaceFocus(
    kind !== null && sideThreadComposer(kind) === "composer"
      ? {
          area: "panel",
          selector: `[data-side-chat-pane="${CSS.escape(childThreadId)}"] [data-workspace-area="composer"] [contenteditable="true"]`,
        }
      : { area: "panel" },
  );
}

interface RemoteTitleBatch {
  readonly environmentId: EnvironmentId;
  readonly threadIds: ReadonlyArray<ThreadId>;
}

function RemoteEnvironmentTitleBatchLoader({
  environmentId,
  threadIds,
  onTitlesChange,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadIds: ReadonlyArray<ThreadId>;
  readonly onTitlesChange: (
    environmentId: EnvironmentId,
    requestedThreadIds: ReadonlyArray<ThreadId>,
    titles: Readonly<Record<string, string>>,
  ) => void;
}) {
  const environment = useEnvironment(environmentId);
  const connected = environment?.connection.phase === "connected";
  const query = useEnvironmentQuery(
    connected && threadIds.length > 0
      ? orchestrationEnvironment.threadTitles({
          environmentId,
          input: { threadIds },
        })
      : null,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- retains resolved remote titles across batch key resizes and environment count changes
  useEffect(() => {
    if (query.data !== null) {
      onTitlesChange(environmentId, threadIds, query.data);
    }
  }, [environmentId, onTitlesChange, query.data, threadIds]);
  return null;
}

export function ThreadSubagentsPanel({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const configs = useServerConfigs();
  if (configs.get(threadRef.environmentId) === undefined) return null;
  return <EnabledThreadSubagentsPanel threadRef={threadRef} />;
}

function EnabledThreadSubagentsPanel({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const { environmentId, threadId } = threadRef;

  useOpenThreadFamily(threadRef, true);
  const familyReadState = threadFamilyRead(
    useAtomValue(threadFamilies.familyAtom(environmentId, threadId)),
  );
  const projection = useQuietThreadProjection(threadRef)?.projection ?? null;
  const dispatchHistory = useEnvironmentQuery(
    orchestrationEnvironment.subagentDispatchSummaries({ environmentId, input: { threadId } }),
  );
  const currentShell = useQuietThreadShell(threadRef);
  const collaborationProjection = toCollaborationProjectionInput({
    threadId,
    projection,
    currentShell,
  });
  const dispatches = mergeCollaborationDispatches(
    threadId,
    collaborationProjection.subagents,
    dispatchHistory.data,
  );
  const descendantShells = useDescendantSubagentShells(threadRef);
  const { eligible: trackedDispatches } = partitionProjectionSubagents({
    runs: collaborationProjection.runs,
    subagents: dispatches,
  });
  const remoteSubagentShells = useRemoteSubagentShells(threadRef, trackedDispatches);
  const providersByEnvironment = useEnvironmentProviders();
  const serverConfig = useServerConfigs().get(environmentId);
  const hiddenKeys = useHiddenThreadKeys();
  const allProjects = useProjects();
  const reopenedRemoteTasks = useReopenedRemoteTasks(threadRef, trackedDispatches);
  const openSurfaces = useRightPanelStore(
    (state) => selectThreadRightPanelState(state.byThreadKey, threadRef).surfaces,
  );
  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn);
  const stopWorkflowCommand = useAtomCommand(orchestrationEnvironment.stopWorkflow);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canOperateWorkflow = useAtomValue(
    orchestrationEnvironment.stopWorkflow.permissionAtom(environmentId),
  );
  const [stoppingId, setStoppingId] = useState<string | null>(null);
  const [expandedArchivedThreadKey, setExpandedArchivedThreadKey] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<SubagentsPanelTab>("overview");
  const archivedByItemKey = useArchivedSubagents(threadRef);
  const archiveSubagent = useArchivedSubagentsStore((state) => state.archiveSubagent);
  const restoreSubagent = useArchivedSubagentsStore((state) => state.restoreSubagent);
  const nowMs = useNowAfter(null);

  const threadScopeKey = scopedThreadKey(threadRef);
  const showArchived = expandedArchivedThreadKey === threadScopeKey;
  const currentThread = projection?.thread ?? currentShell?.source ?? null;

  const isThreadHidden = (targetId: ThreadId) =>
    hiddenKeys.has(threadKey({ environmentId, threadId: targetId }));

  const overview = deriveThreadSubagentsOverview({
    currentThreadId: threadId,
    projection: { runs: collaborationProjection.runs, subagents: dispatches },
    shells: descendantShells,
    reopenedRemoteTaskIds: reopenedRemoteTasks,
    isThreadHidden,
    resolve: m,
  });
  const shellsById = new Map(descendantShells.map((shell) => [shell.id, shell]));
  const partitioned = partitionThreadSubagentsOverview({
    overview,
    archivedByItemKey,
    shellsById,
    remoteShellsByKey: remoteSubagentShells,
  });

  const [remoteTitlesByKey, setRemoteTitlesByKey] = useState<ReadonlyMap<string, string>>(
    () => new Map(),
  );
  const handleRemoteTitlesChange = (
    targetEnvId: EnvironmentId,
    requestedThreadIds: ReadonlyArray<ThreadId>,
    titles: Readonly<Record<string, string>>,
  ) => {
    setRemoteTitlesByKey((current) => {
      let next: Map<string, string> | null = null;
      for (const remoteThreadId of requestedThreadIds) {
        const key = scopedThreadKey(scopeThreadRef(targetEnvId, remoteThreadId));
        const title = titles[remoteThreadId]?.trim() ?? "";
        if (title) {
          if (current.get(key) === title) continue;
          next ??= new Map(current);
          next.set(key, title);
        } else if (current.has(key)) {
          next ??= new Map(current);
          next.delete(key);
        }
      }
      return next ?? current;
    });
  };

  // Batch remote thread title lookups per connected remote environment instead of firing one RPC per card/item.
  const remoteThreadIdsByEnv = new Map<EnvironmentId, Set<ThreadId>>();
  for (const row of overview.rows) {
    const remoteChild = row.childThreadId === null ? row.subagent?.remoteChild : undefined;
    if (!remoteChild) continue;
    const remoteEntry = remoteSubagentShells.get(row.key);
    const remoteShell = remoteEntry
      ? "source" in remoteEntry
        ? remoteEntry.source
        : remoteEntry
      : null;
    if (remoteShell !== null) continue;
    let ids = remoteThreadIdsByEnv.get(remoteChild.environmentId);
    if (ids === undefined) {
      ids = new Set();
      remoteThreadIdsByEnv.set(remoteChild.environmentId, ids);
    }
    ids.add(remoteChild.threadId);
  }
  const remoteTitleBatches: RemoteTitleBatch[] = [...remoteThreadIdsByEnv.entries()]
    .toSorted(([left], [right]) => left.localeCompare(right))
    .map(([envId, ids]) => ({
      environmentId: envId,
      threadIds: [...ids].toSorted(),
    }));

  const projects = allProjects.filter((project) => project.environmentId === environmentId);
  const openInMain = (targetThreadId: ThreadId) => {
    if (targetThreadId === threadId) return;
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(environmentId, targetThreadId)),
    });
  };
  const handleOpenSideThread = (targetThreadId: ThreadId, intent: SideThreadOpenIntent) => {
    const target = openSideThread({
      threadRef: scopeThreadRef(environmentId, targetThreadId),
      panelRef: threadRef,
      intent,
      navigate: (ref) =>
        void navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(ref),
        }),
    });
    if (target === "panel") focusOpenedPanelThread(threadRef, targetThreadId);
  };
  const stopTarget = async (stopKey: string, target: PanelSubagentStopTarget) => {
    if (stoppingId !== null) return;
    setStoppingId(stopKey);
    const result =
      target.kind === "workflow"
        ? await stopWorkflowCommand({ environmentId, input: target.input })
        : await interruptTurn({ environmentId, input: target.input });
    setStoppingId(null);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title:
          target.kind === "workflow" ? gt`Could not stop workflow` : gt`Could not stop subagent`,
      });
    }
  };

  if (overview.rows.length === 0) {
    const loadingEmpty =
      dispatchHistory.isPending ||
      familyReadState === "pending" ||
      (familyReadState !== "failed" &&
        ((currentShell?.runningSubagentCount ?? 0) > 0 ||
          (currentShell?.pendingBackgroundTasks.some((task) => task.kind === "subagent") ??
            false)));
    return (
      <div
        data-slot="subagents-panel"
        data-testid="thread-subagents-panel"
        className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center"
      >
        {loadingEmpty ? (
          <>
            <Spinner size="sm" />
            <p className="text-xs text-muted-foreground">
              <T>Loading…</T>
            </p>
          </>
        ) : (
          <>
            <BotIcon aria-hidden className="size-6 text-muted-foreground/60" />
            <p className="text-sm font-medium">
              {familyReadState === "failed" || dispatchHistory.error !== null ? (
                <T>Could not load subagents</T>
              ) : (
                <T>No subagents yet</T>
              )}
            </p>
            {familyReadState === "failed" || dispatchHistory.error !== null ? (
              <Button
                size="xs"
                variant="outline"
                onClick={() => {
                  if (familyReadState === "failed") {
                    threadFamilies.refresh(appAtomRegistry, environmentId, threadId);
                  }
                  if (dispatchHistory.error !== null) dispatchHistory.refresh();
                }}
              >
                <T>Retry</T>
              </Button>
            ) : null}
          </>
        )}
      </div>
    );
  }

  const providers = providersByEnvironment.get(environmentId);
  const collaborationInput = {
    projection: { ...collaborationProjection, subagents: dispatches },
    coordinatorDriverKind: providers?.find(
      ({ instanceId }) => instanceId === collaborationProjection.thread.modelSelection.instanceId,
    )?.driver,
    shells: descendantShells,
    remoteShellsByKey: remoteSubagentShells,
    archivedByItemKey,
    reopenedRemoteTaskIds: reopenedRemoteTasks,
    isThreadHidden,
    bots:
      serverConfig?.settings?.botModeEnabled === true
        ? serverConfig.settings.collaboration.bots
        : undefined,
    resolve: m,
    nowMs,
    precomputedOverview: overview,
    precomputedPartitioned: partitioned,
    precomputedShellsById: shellsById,
  };
  const collabOverview =
    activeTab === "overview" ? deriveCollaborationOverview(collaborationInput) : null;
  const collabFeed = activeTab === "feed" ? deriveCollaborationFeed(collaborationInput) : null;
  const collabFlow = activeTab === "flow" ? deriveCollaborationFlow(collaborationInput) : null;
  const modelProfiles = serverConfig?.settings?.collaboration?.modelProfiles;
  const openSurfaceIds = new Set(openSurfaces.map((surface) => surface.id));

  const rowByKey =
    activeTab === "overview" ? new Map(overview.rows.map((row) => [row.key, row])) : null;
  const overviewCtx: OverviewTabContextValue | null =
    activeTab === "overview"
      ? {
          threadRef,
          currentThread,
          currentProject: projects.find((project) => project.id === currentThread?.projectId),
          projects,
          providers,
          providersByEnvironment,
          remoteTitlesByKey,
          openSurfaceIds,
          workflowMemberDescendants: partitioned.visibleWorkflowMemberDescendants,
          allWorkflowMemberDescendants: overview.workflowMemberDescendants,
          archivableRowKeys: partitioned.archivableRowKeys,
          archivedRootKeys: partitioned.archivedRootKeys,
          stoppingId,
          canOperate,
          canOperateWorkflow,
          openSideThread: handleOpenSideThread,
          openInMain,
          stopTarget: (stopKey, target) => void stopTarget(stopKey, target),
          archiveRow: (rowKey) => {
            const watermark = partitioned.rowWatermarks.get(rowKey);
            if (watermark !== undefined) {
              archiveSubagent(threadRef, rowKey, watermark);
            }
          },
          restoreRow: (rowKey) => {
            restoreSubagent(threadRef, rowKey);
          },
        }
      : null;

  const activeStartedAtBySubagentId = new Map<NodeId, string>();
  if (activeTab === "feed") {
    for (const row of overview.rows) {
      const id = row.rawSubagent?.id ?? row.subagent?.id;
      if (!id) continue;
      if (row.active && row.startedAt !== null) {
        activeStartedAtBySubagentId.set(id, DateTime.formatIso(row.startedAt));
      }
      if (row.subagent?.remoteChild !== undefined) {
        const remoteEntry = remoteSubagentShells.get(row.key);
        const remoteShell = remoteEntry
          ? "source" in remoteEntry
            ? remoteEntry.source
            : remoteEntry
          : null;
        const remoteActive =
          (remoteShell !== null && isSubagentShellActive(remoteShell)) ||
          (remoteEntry !== undefined &&
            "source" in remoteEntry &&
            remoteEntry.remoteWorking === true);
        if (remoteActive) {
          const remoteStartedAt =
            remoteShell?.activityRunStartedAt ?? remoteShell?.latestRunStartedAt ?? null;
          if (remoteStartedAt) {
            activeStartedAtBySubagentId.set(id, DateTime.formatIso(remoteStartedAt));
          }
        }
      }
    }
    for (const subagent of projection?.subagents ?? []) {
      if (
        subagent.startedAt !== null &&
        !reopenedRemoteTasks.has(subagent.id) &&
        !activeStartedAtBySubagentId.has(subagent.id)
      ) {
        activeStartedAtBySubagentId.set(subagent.id, DateTime.formatIso(subagent.startedAt));
      }
    }
  }

  return (
    <TooltipProvider>
      <div
        data-slot="subagents-panel"
        data-testid="thread-subagents-panel"
        className="flex h-full min-h-0 flex-col"
      >
        <div className="flex items-center border-b border-border/60 px-2 py-1.5">
          <ToggleGroup
            variant="segmented"
            size="segmented"
            aria-label={gt`Subagents view`}
            value={[activeTab]}
            onValueChange={(next) => {
              const candidate = next.find(
                (entry): entry is SubagentsPanelTab =>
                  entry === "overview" || entry === "feed" || entry === "flow",
              );
              if (candidate) setActiveTab(candidate);
            }}
            className="w-full"
          >
            <Toggle value="overview" className="flex-1">
              <T>Overview</T>
            </Toggle>
            <Toggle value="feed" className="flex-1">
              <T>Feed</T>
            </Toggle>
            <Toggle value="flow" className="flex-1">
              <T>Flow</T>
            </Toggle>
          </ToggleGroup>
        </div>

        {dispatchHistory.error !== null ? (
          <div className="flex items-center justify-between gap-2 border-b border-border/60 px-2.5 py-1.5 text-xs text-muted-foreground">
            <span role="status">
              <T>Could not load subagents</T>
            </span>
            <Button
              size="micro"
              variant="ghost-muted"
              onClick={dispatchHistory.refresh}
              disabled={dispatchHistory.isPending}
            >
              <T>Retry</T>
            </Button>
          </div>
        ) : null}

        <ScrollArea scrollFade className="min-h-0 flex-1">
          {remoteTitleBatches.map((batch) => (
            <RemoteEnvironmentTitleBatchLoader
              key={batch.environmentId}
              environmentId={batch.environmentId}
              threadIds={batch.threadIds}
              onTitlesChange={handleRemoteTitlesChange}
            />
          ))}
          {activeTab === "overview" &&
          collabOverview !== null &&
          rowByKey !== null &&
          overviewCtx !== null ? (
            <SubagentsOverviewTab
              overview={collabOverview}
              rowByKey={rowByKey}
              partitioned={partitioned}
              modelProfiles={modelProfiles}
              nowMs={nowMs}
              showArchived={showArchived}
              onShowArchived={() => setExpandedArchivedThreadKey(threadScopeKey)}
              familyReadState={familyReadState}
              onRetryFamily={() => threadFamilies.refresh(appAtomRegistry, environmentId, threadId)}
              ctx={overviewCtx}
            />
          ) : activeTab === "feed" && collabFeed !== null ? (
            <SubagentsFeedTab
              turns={collabFeed}
              threadRef={threadRef}
              activeStartedAtBySubagentId={activeStartedAtBySubagentId}
              providers={providers}
              providersByEnvironment={providersByEnvironment}
              remoteTitlesByKey={remoteTitlesByKey}
              onOpenSideThread={handleOpenSideThread}
            />
          ) : activeTab === "flow" && collabFlow !== null ? (
            <SubagentsFlowTab
              flow={collabFlow}
              threadRef={threadRef}
              providers={providers}
              providersByEnvironment={providersByEnvironment}
              remoteTitlesByKey={remoteTitlesByKey}
              openSurfaceIds={openSurfaceIds}
              onOpenSideThread={handleOpenSideThread}
            />
          ) : null}
        </ScrollArea>

        <footer className="flex items-center justify-between gap-2 border-t border-border/60 px-2.5 py-1.5 text-2xs text-muted-foreground">
          <span className="min-w-0 truncate tabular-nums">
            {partitioned.visibleTotalCount > 0 ? (
              <>
                {summarizeSubagentStatuses(partitioned.visibleStatuses, m)}
                {" · "}
              </>
            ) : null}
            {gt`${plural(
              { count: partitioned.visibleTotalCount },
              {
                one: part`${{ count: partitioned.visibleTotalCount }} subagent`,
                other: part`${{ count: partitioned.visibleTotalCount }} subagents`,
              },
            )}`}
          </span>
          {partitioned.archivedCount > 0 ? (
            <Button
              variant="ghost-muted"
              size="micro"
              aria-expanded={activeTab === "overview" && showArchived}
              onClick={() => {
                if (activeTab !== "overview") {
                  setActiveTab("overview");
                  setExpandedArchivedThreadKey(threadScopeKey);
                } else {
                  setExpandedArchivedThreadKey(showArchived ? null : threadScopeKey);
                }
              }}
            >
              <ArchiveIcon aria-hidden />
              {gt`${plural(
                { count: partitioned.archivedCount },
                {
                  one: part`${{ count: partitioned.archivedCount }} archived`,
                  other: part`${{ count: partitioned.archivedCount }} archived`,
                },
              )}`}
            </Button>
          ) : null}
        </footer>
      </div>
    </TooltipProvider>
  );
}
