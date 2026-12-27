import {
  gitCommandErrorDetail,
  markedTextEnglish,
  type MarkedText,
  thrownErrorMessage,
} from "@t3tools/client-runtime/errors";
import {
  parseScopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
  scopedThreadKey,
} from "@t3tools/client-runtime/environment";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { canSnooze, threadWokeAt } from "@t3tools/client-runtime/state/thread-settled";
import { threadRuntimeCanArchive } from "@t3tools/client-runtime/state/models";
import {
  AuthOrchestrationOperateScope,
  AuthSourceControlWriteScope,
  EnvironmentAuthorizationError,
  sessionGrantsScope,
} from "@t3tools/contracts/auth";
import { CommandId, EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { WorktreeReclamationCandidate } from "@t3tools/contracts/orchestrationV2";
import {
  pendingWorktreePaths,
  retainedWorktreePaths,
  worktreeDeletionList,
} from "@t3tools/client-runtime/operations";
import { resolveWorktreeCleanup } from "@t3tools/shared/projectSettings";
import * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type M, getMessages, useMessages, msg, part, plural } from "gt-react";
import { useRouter } from "@tanstack/react-router";

import { getFallbackThreadIdAfterDelete, pinOrderKeyBetween } from "../components/Sidebar.logic";
import { useComposerDraftStore } from "../composerDraftStore";
import { environmentSession, readEnvironmentScope } from "../state/session";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentServerConfigsAtom } from "../state/server";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import { orchestrationEnvironment } from "../state/orchestration";
import { projectEnvironment } from "../state/projects";
import { threadEnvironment } from "../state/threads";
import { vcsEnvironment } from "../state/vcs";
import { useNewThreadHandler } from "./useHandleNewThread";
import {
  readArchivedProject,
  readArchivedProjects,
  readArchivedThreadShell,
  readArchivedThreadShells,
  refreshArchivedThreadsForEnvironment,
} from "../lib/archivedThreadsState";
import { releaseComposerDraftUploads } from "../lib/composerDraftUploads";
import { randomUUID } from "../lib/utils";
import { announce } from "../lib/announce";
import { readNewThreadProjectRef } from "../lib/newThreadProject";
import { readLocalApi } from "../localApi";
import {
  readDelegatedUnderParent,
  readEnvironmentServerConfigLoaded,
  readEnvironmentSupportsAutoSettleOptOut,
  readEnvironmentThreadRefs,
  readProject,
  readProjects,
  readThreadShell,
  readThreadShells,
  waitForThreadShell,
} from "../state/entities";
import { useUiStateStore } from "../uiStateStore";
import { useDiffPanelStore } from "../diffPanelStore";
import { usePreviewMiniPlayerStore } from "../previewMiniPlayerStore";
import { clearThreadPreviewState } from "../previewStateStore";
import { useRightPanelStore } from "../rightPanelStore";
import { useTerminalUiStateStore } from "../terminalUiStateStore";
import { removeThreadDetailsExpanded } from "../threadDetailsExpandedStore";
import { buildThreadRouteParams, resolveThreadRouteRef } from "../threadRoutes";
import {
  automaticWorktreeDeletionMessage,
  formatWorktreePathForDisplay,
  getOrphanedWorktreePathForThread,
} from "../worktreeCleanup";
import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { useClientSettings } from "./useSettings";
import * as ThreadUndo from "@t3tools/client-runtime/state/thread-undo";
import { showThreadUndoNotice } from "./showThreadUndoNotice";
import { useAtomCommand } from "../state/use-atom-command";
import { threadTriagePermitted, useOrchestrationCommand } from "../state/use-orchestration-command";
import { useAtomQueryRunner } from "../state/use-atom-query-runner";

export class ThreadArchiveBlockedError extends Schema.TaggedError<ThreadArchiveBlockedError>()(
  "ThreadArchiveBlockedError",
  {
    environmentId: EnvironmentId,
    threadId: ThreadId,
  },
) {
  override get message(): string {
    return markedTextEnglish(this.i18nMessage);
  }

  get i18nMessage(): MarkedText {
    return [msg("Cannot archive while the provider is active.")];
  }
}

export class ThreadSettlementUnsupportedError extends Schema.TaggedError<ThreadSettlementUnsupportedError>()(
  "ThreadSettlementUnsupportedError",
  {
    environmentId: EnvironmentId,
    threadId: ThreadId,
  },
) {
  override get message(): string {
    return markedTextEnglish(this.i18nMessage);
  }

  get i18nMessage(): MarkedText {
    return [
      msg(
        "This environment's server does not support settling yet. Update the server to use Settle.",
      ),
    ];
  }
}

export class ThreadSnoozeUnsupportedError extends Schema.TaggedError<ThreadSnoozeUnsupportedError>()(
  "ThreadSnoozeUnsupportedError",
  {
    environmentId: EnvironmentId,
    threadId: ThreadId,
  },
) {
  override get message(): string {
    return markedTextEnglish(this.i18nMessage);
  }

  get i18nMessage(): MarkedText {
    return [
      msg(
        "This environment's server does not support snoozing yet. Update the server to use Snooze.",
      ),
    ];
  }
}

export class ThreadSnoozeBlockedError extends Schema.TaggedError<ThreadSnoozeBlockedError>()(
  "ThreadSnoozeBlockedError",
  {
    environmentId: EnvironmentId,
    threadId: ThreadId,
  },
) {
  override get message(): string {
    return markedTextEnglish(this.i18nMessage);
  }

  get i18nMessage(): MarkedText {
    return [
      msg("This thread is waiting on you. Respond to the pending request before snoozing it."),
    ];
  }
}

function topOfPinnedRunOrderKey(): string | undefined {
  let firstKey: string | null = null;
  for (const shell of readThreadShells()) {
    if (shell.pinnedAt == null || shell.pinOrderKey == null) continue;
    if (firstKey === null || shell.pinOrderKey < firstKey) firstKey = shell.pinOrderKey;
  }
  return pinOrderKeyBetween(null, firstKey) ?? undefined;
}

export class ThreadAutoSettleOptOutUnsupportedError extends Schema.TaggedError<ThreadAutoSettleOptOutUnsupportedError>()(
  "ThreadAutoSettleOptOutUnsupportedError",
  {
    environmentId: EnvironmentId,
    threadId: ThreadId,
  },
) {
  override get message(): string {
    return markedTextEnglish(this.i18nMessage);
  }

  get i18nMessage(): MarkedText {
    return [
      msg(
        "This environment's server does not support turning auto-settle off per thread yet. Update the server to use it.",
      ),
    ];
  }
}

export class ThreadPinningUnsupportedError extends Schema.TaggedError<ThreadPinningUnsupportedError>()(
  "ThreadPinningUnsupportedError",
  {
    environmentId: EnvironmentId,
    threadId: ThreadId,
  },
) {
  override get message(): string {
    return markedTextEnglish(this.i18nMessage);
  }

  get i18nMessage(): MarkedText {
    return [
      msg("This environment's server does not support pinning yet. Update the server to use Pin."),
    ];
  }
}

export class ThreadPinReorderUnsupportedError extends Schema.TaggedError<ThreadPinReorderUnsupportedError>()(
  "ThreadPinReorderUnsupportedError",
  {
    environmentId: EnvironmentId,
    threadId: ThreadId,
  },
) {
  override get message(): string {
    return markedTextEnglish(this.i18nMessage);
  }

  get i18nMessage(): MarkedText {
    return [
      msg(
        "This environment's server does not support reordering pinned threads yet. Update the server to reorder pins.",
      ),
    ];
  }
}

export class ThreadActiveReorderUnsupportedError extends Schema.TaggedError<ThreadActiveReorderUnsupportedError>()(
  "ThreadActiveReorderUnsupportedError",
  {
    environmentId: EnvironmentId,
    threadId: ThreadId,
  },
) {
  override get message(): string {
    return markedTextEnglish(this.i18nMessage);
  }

  get i18nMessage(): MarkedText {
    return [msg("Update this environment's server to reorder active threads.")];
  }
}

async function requestThreadUnpinConfirmation(input: {
  enabled: boolean;
  message: string;
  confirm: ((message: string) => Promise<boolean>) | null;
}) {
  const { confirm } = input;
  if (!input.enabled || confirm === null) {
    return AsyncResult.success(true);
  }

  return settlePromise(() => confirm(input.message));
}

export async function navigateAfterThreadDeletion(navigate: () => Promise<void>) {
  const m = await getMessages();
  const result = await settlePromise(navigate);
  if (result._tag === "Failure") {
    const error = squashAtomCommandFailure(result);
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: m(msg("Thread deleted, but navigation failed")),
        description: thrownErrorMessage(error, m) ?? m(msg("An error occurred.")),
      }),
    );
  }
}

function useMarkThreadUnread() {
  const m = useMessages();
  const markThreadUnreadMutation = useAtomCommand(threadEnvironment.markUnread, {
    reportFailure: false,
  });
  const markThreadUnreadLocal = useUiStateStore((state) => state.markThreadUnread);
  return (target: ScopedThreadRef) => {
    const thread = readThreadShell(target);
    if (
      readEnvironmentServerConfigLoaded(target.environmentId) &&
      (thread === null || thread.lastVisitedAt !== undefined)
    ) {
      // The server refuses a read-only client, whose row must not change and then go back.
      if (!readEnvironmentScope(target.environmentId, AuthOrchestrationOperateScope)) return;
      void markThreadUnreadMutation({
        environmentId: target.environmentId,
        input: { threadId: target.threadId },
      }).then((result) => {
        if (result._tag === "Success") return;
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: m(msg("Could not mark thread unread")),
            description:
              thrownErrorMessage(squashAtomCommandFailure(result), m) ??
              m(msg("An error occurred.")),
          }),
        );
      });
      return;
    }
    markThreadUnreadLocal(scopedThreadKey(target), thread?.latestRun?.completedAt);
  };
}

export function useMarkThreadVisited() {
  const visitThreadMutation = useAtomCommand(threadEnvironment.visit, { reportFailure: false });
  const markThreadVisited = useUiStateStore((state) => state.markThreadVisited);
  return (target: ScopedThreadRef, visitedAt: string) => {
    if (
      readEnvironmentServerConfigLoaded(target.environmentId) &&
      readThreadShell(target)?.lastVisitedAt !== undefined
    ) {
      void visitThreadMutation({
        environmentId: target.environmentId,
        input: { threadId: target.threadId, visitedAt },
      });
      return;
    }
    markThreadVisited(scopedThreadKey(target), visitedAt);
  };
}

// These Undos restore a thread's place in the list, which archiving or deleting it ends.
const LIST_PLACEMENT_UNDO_KINDS = ["settle", "snooze", "pin"];

function expireThreadUndos(target: ScopedThreadRef, kinds: readonly string[]) {
  for (const kind of kinds) ThreadUndo.invalidate(kind, scopedThreadKey(target));
}

function clearDeletedThreadPanelState(ref: ScopedThreadRef) {
  clearThreadPreviewState(ref);
  useRightPanelStore.getState().removeThread(ref);
  useDiffPanelStore.getState().removeThread(ref);
  usePreviewMiniPlayerStore.getState().removeThread(ref);
  useTerminalUiStateStore.getState().removeTerminalUiState(ref);
  useUiStateStore.getState().removeThreadVisited(scopedThreadKey(ref));
  removeThreadDetailsExpanded(ref);
}

/** A No project thread that already has its own folder, on a server that can promote it. */
export function canTurnThreadIntoProject(threadRef: ScopedThreadRef): boolean {
  const thread = readThreadShell(threadRef);
  const config = appAtomRegistry.get(environmentServerConfigsAtom).get(threadRef.environmentId);
  if (
    !thread?.worktreePath ||
    thread.lineage.sideChat ||
    config?.environment.capabilities.threadProjectFromScratch !== true
  ) {
    return false;
  }
  const project = readProject({
    environmentId: threadRef.environmentId,
    projectId: thread.projectId,
  });
  return project !== null && isScratchProject(project, config.scratchWorkspaceRoot);
}

function threadOperationFailure(target: ScopedThreadRef, m: M) {
  return readEnvironmentScope(target.environmentId, AuthOrchestrationOperateScope)
    ? null
    : AsyncResult.failure(
        Cause.fail(
          new EnvironmentAuthorizationError({
            message: m(msg("This connection cannot change threads.")),
            requiredScope: AuthOrchestrationOperateScope,
          }),
        ),
      );
}

const quickArchiveInFlightKeys = new Set<string>();

export function useThreadActions() {
  const m = useMessages();
  const archiveThreadMutation = useOrchestrationCommand(threadEnvironment.archive, {
    reportFailure: false,
  });
  const unarchiveThreadMutation = useOrchestrationCommand(threadEnvironment.unarchive, {
    reportFailure: false,
  });
  const deleteThreadMutation = useOrchestrationCommand(threadEnvironment.delete, {
    reportFailure: false,
  });
  const settleThreadMutation = useOrchestrationCommand(
    threadEnvironment.settle,
    { reportFailure: false },
    threadTriagePermitted,
  );
  const unsettleThreadMutation = useOrchestrationCommand(
    threadEnvironment.unsettle,
    { reportFailure: false },
    threadTriagePermitted,
  );
  const pinThreadMutation = useOrchestrationCommand(threadEnvironment.pin, {
    reportFailure: false,
  });
  const unpinThreadMutation = useOrchestrationCommand(threadEnvironment.unpin, {
    reportFailure: false,
  });
  const setThreadAutoSettleMutation = useOrchestrationCommand(threadEnvironment.setAutoSettle, {
    reportFailure: false,
  });
  const reorderPinnedThreadMutation = useOrchestrationCommand(threadEnvironment.reorderPin, {
    reportFailure: false,
  });
  const reorderActiveThreadMutation = useOrchestrationCommand(threadEnvironment.reorderActive, {
    reportFailure: false,
  });
  const snoozeThreadMutation = useOrchestrationCommand(
    threadEnvironment.snooze,
    { reportFailure: false },
    threadTriagePermitted,
  );
  const unsnoozeThreadMutation = useOrchestrationCommand(
    threadEnvironment.unsnooze,
    { reportFailure: false },
    threadTriagePermitted,
  );
  const markThreadUnread = useMarkThreadUnread();
  const createProjectFromThread = useAtomCommand(projectEnvironment.createFromThread, {
    reportFailure: false,
  });
  const stopThreadSession = useOrchestrationCommand(threadEnvironment.stopSession);
  const removeWorktree = useAtomCommand(vcsEnvironment.removeWorktree, { reportFailure: false });
  const refreshVcsStatus = useAtomCommand(vcsEnvironment.refreshStatus, { reportFailure: false });
  const readLocalVcsStatus = useAtomCommand(vcsEnvironment.refreshLocalStatusForPicker, {
    reportFailure: false,
  });
  const loadSessionState = useAtomQueryRunner(environmentSession.sessionStateAtom, {
    reportFailure: false,
  });
  const loadWorktreeThreadIds = useAtomQueryRunner(orchestrationEnvironment.worktreeThreadIds, {
    reportFailure: false,
    refresh: true,
  });
  const deleteWithWorktrees = useAtomCommand(threadEnvironment.deleteWithWorktrees, {
    reportFailure: false,
  });
  const loadDeletionPreview = useAtomQueryRunner(orchestrationEnvironment.threadDeletionPreview, {
    reportFailure: false,
    refresh: true,
  });
  const loadThreadFamily = useAtomQueryRunner(orchestrationEnvironment.threadFamily, {
    reportFailure: false,
    refresh: true,
  });
  const loadArchivedShellSnapshot = useAtomQueryRunner(
    orchestrationEnvironment.archivedShellSnapshot,
    {
      reportFailure: false,
      refresh: true,
    },
  );
  const sidebarThreadSortOrder = useClientSettings((settings) => settings.sidebarThreadSortOrder);
  const confirmThreadArchive = useClientSettings((settings) => settings.confirmThreadArchive);
  const confirmThreadDelete = useClientSettings((settings) => settings.confirmThreadDelete);
  const confirmThreadUnpin = useClientSettings((settings) => settings.confirmThreadUnpin);
  const clearComposerDraftForThread = useComposerDraftStore((store) => store.clearDraftThread);
  const clearProjectDraftThreadById = useComposerDraftStore(
    (store) => store.clearProjectDraftThreadById,
  );
  const markThreadVisited = useUiStateStore((state) => state.markThreadVisited);
  const router = useRouter();
  const handleNewThread = useNewThreadHandler();

  const resolveThreadTarget = (target: ScopedThreadRef) => {
    const thread = readThreadShell(target);
    if (!thread) {
      return null;
    }
    return {
      thread,
      threadRef: target,
    };
  };
  const getCurrentRouteThreadRef = () => {
    const currentRouteParams = router.state.matches[router.state.matches.length - 1]?.params ?? {};
    return resolveThreadRouteRef(currentRouteParams);
  };

  const unarchiveThread = async (target: ScopedThreadRef, opts: { navigate?: boolean } = {}) => {
    ThreadUndo.invalidate("archive", scopedThreadKey(target));
    const requestingRouteHref = router.state.location.href;
    const result = await unarchiveThreadMutation({
      environmentId: target.environmentId,
      input: { threadId: target.threadId },
    });
    if (result._tag === "Failure") {
      return result;
    }
    refreshArchivedThreadsForEnvironment(target.environmentId);
    if (opts.navigate) {
      // The reply arrives before the shell stream, and the route sends an unlisted thread home.
      await waitForThreadShell(target);
      if (router.state.location.href !== requestingRouteHref) return result;
      return settlePromise(() =>
        router.navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(target),
        }),
      );
    }
    return result;
  };

  const archiveThread = async (target: ScopedThreadRef, opts: { onArchived?: () => void } = {}) => {
    const resolved = resolveThreadTarget(target);
    if (!resolved) return AsyncResult.success(undefined);
    const { thread, threadRef } = resolved;
    if (!threadRuntimeCanArchive(thread.runtime)) {
      return AsyncResult.failure(
        Cause.fail(
          new ThreadArchiveBlockedError({
            environmentId: threadRef.environmentId,
            threadId: threadRef.threadId,
          }),
        ),
      );
    }

    const currentRouteThreadRef = getCurrentRouteThreadRef();
    const shouldNavigateToDraft =
      currentRouteThreadRef?.threadId === threadRef.threadId &&
      currentRouteThreadRef.environmentId === threadRef.environmentId;
    let navigatedDuringArchive = false;
    // The missing-thread redirect can replace this entry before the reply arrives; any other
    // history action while the archive is pending is the user's own choice, which must win.
    const stopWatchingHistory = router.history.subscribe(({ action }) => {
      if (action.type !== "REPLACE") navigatedDuringArchive = true;
    });
    const action = ThreadUndo.begin("archive", scopedThreadKey(threadRef));
    const archiveResult = await archiveThreadMutation({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId },
    }).finally(stopWatchingHistory);
    if (archiveResult._tag === "Failure") {
      action.finish();
      return archiveResult;
    }
    expireThreadUndos(threadRef, LIST_PLACEMENT_UNDO_KINDS);
    const wokeAt = threadWokeAt(thread, { now: new Date().toISOString() });
    if (wokeAt !== null) {
      markThreadVisited(scopedThreadKey(threadRef), wokeAt);
    }
    refreshArchivedThreadsForEnvironment(threadRef.environmentId);
    opts.onArchived?.();
    showThreadUndoNotice({
      action: "Archived",
      claim: action,
      undo: () => unarchiveThread(threadRef, { navigate: shouldNavigateToDraft }),
      failureTitle: msg("Failed to undo archive"),
    });

    if (shouldNavigateToDraft && !navigatedDuringArchive) {
      const navigationResult = await settlePromise(() =>
        handleNewThread(
          readNewThreadProjectRef(scopeProjectRef(thread.environmentId, thread.projectId)),
        ),
      );
      if (navigationResult._tag === "Failure") {
        return navigationResult;
      }
      return archiveResult;
    }

    return archiveResult;
  };

  const runQuickArchiveThread = async (
    thread: NonNullable<ReturnType<typeof readThreadShell>>,
    threadRef: ScopedThreadRef,
    opts: { onArchived?: () => void },
  ) => {
    if (!threadRuntimeCanArchive(thread.runtime)) {
      return archiveThread(threadRef, opts);
    }
    const localApi = readLocalApi();
    let confirmedViaWorktreeCheck = false;
    if (thread.worktreePath !== null) {
      const statusResult = await readLocalVcsStatus({
        environmentId: threadRef.environmentId,
        input: { cwd: thread.worktreePath, omitResult: false },
      });
      const checkFailed = statusResult._tag === "Failure";
      const status =
        statusResult._tag === "Success" &&
        !("omitted" in statusResult.value) &&
        statusResult.value.isRepo
          ? statusResult.value
          : null;
      const hasUncommittedChanges = status?.hasWorkingTreeChanges === true;
      const hasUnpushedCommits = (status?.aheadCount ?? 0) > 0;
      if (checkFailed || hasUncommittedChanges || hasUnpushedCommits) {
        if (!localApi) {
          return AsyncResult.success(undefined);
        }
        const warning = checkFailed
          ? m(msg("Could not check this thread's worktree for uncommitted or unpushed changes."))
          : hasUncommittedChanges && hasUnpushedCommits
            ? m(msg("This thread's worktree has uncommitted changes and unpushed commits."))
            : hasUncommittedChanges
              ? m(msg("This thread's worktree has uncommitted changes."))
              : m(msg("This thread's worktree has unpushed commits."));
        const confirmed = await settlePromise(() =>
          localApi.dialogs.confirm(
            [m(msg`Archive thread "${{ title: thread.title }}"?`), warning].join("\n"),
          ),
        );
        if (confirmed._tag === "Failure" || !confirmed.value) {
          return AsyncResult.success(undefined);
        }
        confirmedViaWorktreeCheck = true;
      }
    }
    if (!confirmedViaWorktreeCheck && confirmThreadArchive && localApi) {
      const confirmed = await settlePromise(() =>
        localApi.dialogs.confirm(m(msg`Archive thread "${{ title: thread.title }}"?`)),
      );
      if (confirmed._tag === "Failure" || !confirmed.value) {
        return AsyncResult.success(undefined);
      }
    }
    return archiveThread(threadRef, opts);
  };

  const quickArchiveThread = (target: ScopedThreadRef, opts: { onArchived?: () => void } = {}) => {
    const resolved = resolveThreadTarget(target);
    if (!resolved) return Promise.resolve(AsyncResult.success(undefined));
    const { thread, threadRef } = resolved;
    const key = scopedThreadKey(threadRef);
    if (quickArchiveInFlightKeys.has(key)) return Promise.resolve(AsyncResult.success(undefined));
    quickArchiveInFlightKeys.add(key);
    return runQuickArchiveThread(thread, threadRef, opts).finally(() => {
      quickArchiveInFlightKeys.delete(key);
    });
  };

  const previewThreadDeletion = async (target: ScopedThreadRef) => {
    if (
      !appAtomRegistry.get(environmentServerConfigsAtom).get(target.environmentId)
        ?.threadWorktreeReclamation ||
      !readEnvironmentScope(target.environmentId, AuthOrchestrationOperateScope) ||
      !readEnvironmentScope(target.environmentId, AuthSourceControlWriteScope)
    )
      return [];
    const result = await loadDeletionPreview({
      environmentId: target.environmentId,
      input: { threadId: target.threadId },
    });
    return result._tag === "Success" ? result.value.worktrees : [];
  };

  const deleteThread = async (
    target: ScopedThreadRef,
    opts: {
      deletedThreadKeys?: ReadonlySet<string>;
      worktrees?: ReadonlyArray<WorktreeReclamationCandidate>;
    } = {},
  ) => {
    const permissionFailure = threadOperationFailure(target, m);
    if (permissionFailure) return permissionFailure;
    const { environmentId, threadId } = target;
    const liveThread = readThreadShell(target);
    const archivedThread = liveThread === null ? readArchivedThreadShell(target) : null;
    const thread = liveThread ?? archivedThread;
    const readThreads = () =>
      readEnvironmentThreadRefs(environmentId).flatMap((ref) => {
        const shell = readThreadShell(ref);
        return shell === null ? [] : [shell];
      });
    const threads = readThreads();
    const archivedThreads = archivedThread !== null ? readArchivedThreadShells(environmentId) : [];
    const liveThreadIds = new Set(threads.map((entry) => entry.id));
    const knownThreads = [
      ...threads,
      ...archivedThreads.filter((entry) => !liveThreadIds.has(entry.id)),
    ];
    const config = appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId);
    const hasReclamation = config?.threadWorktreeReclamation === true;
    const deletedIds = new Set<ThreadId>();
    for (const threadKey of opts.deletedThreadKeys ?? []) {
      const ref = parseScopedThreadKey(threadKey);
      if (ref?.environmentId === environmentId) deletedIds.add(ref.threadId);
    }

    const knownFamily =
      config?.shellThreadFamilies &&
      (liveThread === null || (!hasReclamation && thread?.worktreePath))
        ? await loadThreadFamily({ environmentId, input: { threadId } })
        : null;
    const family =
      knownFamily?._tag === "Success"
        ? [...knownThreads, ...knownFamily.value.threads]
        : knownThreads;
    const prepareLegacyCleanup = async () => {
      const project = thread?.worktreePath
        ? (readProject({ environmentId, projectId: thread.projectId }) ??
          (archivedThread !== null
            ? readArchivedProject({ environmentId, projectId: thread.projectId })
            : null))
        : null;
      const localApi = readLocalApi();
      if (
        thread === null ||
        project === null ||
        !localApi ||
        isScratchProject(project, config?.scratchWorkspaceRoot) ||
        (config?.settings &&
          resolveWorktreeCleanup(config.settings, thread.projectId).worktreeOnDelete)
      ) {
        return AsyncResult.success(null);
      }

      const removedIds = new Set(deletedIds);
      const visited = new Set([threadId, ...removedIds]);
      // Mirror Orchestrator.liveDeletionCascadeIds for servers without reclamation.
      for (const parentId of visited) {
        for (const { id, lineage } of family) {
          if (
            lineage.parentThreadId === parentId &&
            (lineage.sideChat === true || lineage.relationshipToParent === "subagent")
          ) {
            visited.add(id);
            removedIds.add(id);
          }
        }
      }
      const readSurvivingLiveThreads = () =>
        readThreads().filter(({ id }) => id !== threadId && !removedIds.has(id));
      const findOrphanedWorktreePath = async (
        candidates: ReadonlyArray<Pick<typeof thread, "id" | "worktreePath">>,
      ) => {
        const liveProjects = readProjects().filter(
          (entry) => entry.environmentId === environmentId,
        );
        const archivedProjects = archivedThread !== null ? readArchivedProjects(environmentId) : [];
        const knownProjects = [...liveProjects, ...archivedProjects];
        const worktreePath = getOrphanedWorktreePathForThread(candidates, threadId, knownProjects);
        if (worktreePath === null) return null;

        // The shell can omit idle occupants. A failed lookup cannot establish ownership.
        if (config?.shellThreadFamilies === true) {
          const occupants = await loadWorktreeThreadIds({ environmentId, input: { worktreePath } });
          return occupants._tag === "Success" &&
            !occupants.value.threadIds.some((id) => id !== threadId && !removedIds.has(id))
            ? worktreePath
            : null;
        }
        // Without worktreeThreadIds, deleting an archived thread must re-check a fresh
        // archived snapshot so a concurrent archive on another client keeps its checkout.
        if (archivedThread === null) {
          return worktreePath;
        }
        const freshArchived = await loadArchivedShellSnapshot({ environmentId, input: {} });
        if (freshArchived._tag !== "Success") {
          return null;
        }
        const survivingFreshArchived = freshArchived.value.threads.filter(
          (entry) => entry.id !== threadId && !removedIds.has(entry.id),
        );
        const currentLiveProjects = readProjects().filter(
          (entry) => entry.environmentId === environmentId,
        );
        return getOrphanedWorktreePathForThread(
          [...candidates, ...readSurvivingLiveThreads(), ...survivingFreshArchived],
          threadId,
          [...knownProjects, ...currentLiveProjects, ...freshArchived.value.projects],
        );
      };

      const worktreePath = await findOrphanedWorktreePath(
        knownThreads.filter(({ id }) => id === threadId || !removedIds.has(id)),
      );
      if (worktreePath === null) return AsyncResult.success(null);

      const session = await loadSessionState(environmentId);
      if (
        session._tag !== "Success" ||
        !sessionGrantsScope(session.value, AuthSourceControlWriteScope)
      ) {
        return AsyncResult.success(null);
      }
      const permissionFailure = threadOperationFailure(target, m);
      if (permissionFailure) return permissionFailure;
      const displayPath = formatWorktreePathForDisplay(worktreePath);
      const confirmation = await settlePromise(() =>
        localApi.dialogs.confirm(
          [
            m(msg("This thread is the only one linked to this worktree:")),
            displayPath,
            "",
            m(msg("Delete the worktree too?")),
          ].join("\n"),
          { variant: "destructive" },
        ),
      );
      if (confirmation._tag === "Failure") return confirmation;
      if (!confirmation.value) return AsyncResult.success(null);

      return AsyncResult.success(async () => {
        // Another thread may have joined the worktree while the confirmation was open.
        const survivingArchivedThreads =
          archivedThread !== null
            ? readArchivedThreadShells(environmentId).filter(
                ({ id }) => id !== threadId && !removedIds.has(id),
              )
            : [];
        const stillOrphaned = await findOrphanedWorktreePath([
          { id: threadId, worktreePath },
          ...readSurvivingLiveThreads(),
          ...survivingArchivedThreads,
        ]);
        if (stillOrphaned === null) return;

        const cwd = project.workspaceRoot;
        const removal = readEnvironmentScope(environmentId, AuthSourceControlWriteScope)
          ? await removeWorktree({ environmentId, input: { cwd, path: worktreePath, force: true } })
          : AsyncResult.failure(
              Cause.fail(
                new EnvironmentAuthorizationError({
                  message: m(msg("This connection can no longer remove worktrees.")),
                  requiredScope: AuthSourceControlWriteScope,
                }),
              ),
            );
        const refresh =
          removal._tag === "Success"
            ? await refreshVcsStatus({ environmentId, input: { cwd } })
            : null;
        const failure =
          removal._tag === "Failure" ? removal : refresh?._tag === "Failure" ? refresh : null;
        if (failure === null) return;

        const error = squashAtomCommandFailure(failure);
        const message =
          gitCommandErrorDetail(error) ??
          thrownErrorMessage(error, m) ??
          m(msg("An error occurred."));
        console.error("Worktree cleanup failed after thread deletion", {
          threadId,
          projectCwd: cwd,
          worktreePath,
          error,
        });
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title:
              removal._tag === "Failure"
                ? m(msg("Failed to delete worktree"))
                : m(msg("Worktree deleted, but Git status refresh failed")),
            description:
              removal._tag === "Failure"
                ? m(msg`Could not remove ${{ path: displayPath }}. ${{ message }}`)
                : message,
          }),
        );
      });
    };

    const cleanup = hasReclamation ? AsyncResult.success(null) : await prepareLegacyCleanup();
    if (cleanup._tag === "Failure") return cleanup;
    const permissionAfterConfirmation = threadOperationFailure(target, m);
    if (permissionAfterConfirmation) return permissionAfterConfirmation;
    if (!hasReclamation && liveThread !== null && liveThread.runtime !== null) {
      await stopThreadSession({ environmentId, input: { threadId } });
    }
    const permissionBeforeDelete = threadOperationFailure(target, m);
    if (permissionBeforeDelete) return permissionBeforeDelete;

    const currentRoute = getCurrentRouteThreadRef();
    let navigatedDuringDelete = false;
    // The missing-thread redirect and the index draft replace this entry; any other history
    // action while the delete is pending is the user's own choice, which must win.
    const stopWatchingHistory = router.history.subscribe(({ action }) => {
      if (action.type !== "REPLACE") navigatedDuringDelete = true;
    });
    const worktrees = opts.worktrees ?? [];
    const result = await (
      hasReclamation &&
      worktrees.length > 0 &&
      readEnvironmentScope(environmentId, AuthSourceControlWriteScope)
        ? deleteWithWorktrees({
            environmentId,
            input: { threadId, commandId: CommandId.make(randomUUID()), worktrees },
          })
        : deleteThreadMutation({ environmentId, input: { threadId } })
    ).finally(stopWatchingHistory);
    if (result._tag === "Failure") return result;

    const deletion = result.value;
    const cascadeIds =
      deletion && "threadIds" in deletion
        ? deletion.threadIds
        : (deletion?.deletedThreadIds ??
          family.flatMap(({ id, lineage }) =>
            lineage.parentThreadId === threadId && lineage.sideChat === true ? [id] : [],
          ));
    for (const id of new Set([threadId, ...cascadeIds])) {
      const ref = scopeThreadRef(environmentId, id);
      expireThreadUndos(ref, [...LIST_PLACEMENT_UNDO_KINDS, "archive"]);
      releaseComposerDraftUploads(ref);
      clearComposerDraftForThread(ref);
      clearDeletedThreadPanelState(ref);
    }
    refreshArchivedThreadsForEnvironment(environmentId);
    if (thread !== null) {
      clearProjectDraftThreadById(scopeProjectRef(environmentId, thread.projectId), target);
    }

    if (
      !navigatedDuringDelete &&
      currentRoute?.environmentId === environmentId &&
      (currentRoute.threadId === threadId || cascadeIds.includes(currentRoute.threadId))
    ) {
      const fallbackId = getFallbackThreadIdAfterDelete({
        threads,
        deletedThreadId: threadId,
        deletedThreadIds: new Set([...deletedIds, ...cascadeIds]),
        sortOrder: sidebarThreadSortOrder,
        now: new Date().toISOString(),
        delegatedUnderParent: readDelegatedUnderParent(),
      });
      const fallback = fallbackId
        ? readThreadShell(scopeThreadRef(environmentId, fallbackId))
        : null;
      await navigateAfterThreadDeletion(() =>
        fallback
          ? router.navigate({
              to: "/$environmentId/$threadId",
              params: buildThreadRouteParams(scopeThreadRef(fallback.environmentId, fallback.id)),
              replace: true,
            })
          : router.navigate({ to: "/", replace: true }),
      );
    }

    if (deletion && "worktrees" in deletion) {
      const retained = retainedWorktreePaths(deletion.worktrees, worktrees);
      const pending = pendingWorktreePaths(deletion.worktrees);
      if (retained.length > 0) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: m(msg("Thread deleted. Some worktrees or branches were kept.")),
            description: retained.join("\n"),
          }),
        );
      }
      if (pending.length > 0) {
        toastManager.add(
          stackedThreadToast({
            type: "info",
            title: m(msg("Thread deleted. Cleaning up remaining worktrees in the background.")),
            description: pending.join("\n"),
          }),
        );
      }
    }
    await cleanup.value?.();
    return result;
  };

  const unsettleThread = async (target: ScopedThreadRef, restoreUnsettledAt?: string | null) => {
    if (!readEnvironmentServerConfigLoaded(target.environmentId)) {
      return AsyncResult.failure(
        Cause.fail(
          new ThreadSettlementUnsupportedError({
            environmentId: target.environmentId,
            threadId: target.threadId,
          }),
        ),
      );
    }
    ThreadUndo.invalidate("settle", scopedThreadKey(target));
    // reason "user" pins active until real activity, suppressing auto-settle.
    return unsettleThreadMutation({
      environmentId: target.environmentId,
      input: {
        threadId: target.threadId,
        reason: "user",
        ...(restoreUnsettledAt === undefined ? {} : { restoreUnsettledAt }),
      },
    });
  };

  const setThreadAutoSettle = async (target: ScopedThreadRef, enabled: boolean) => {
    if (!readEnvironmentSupportsAutoSettleOptOut(target.environmentId)) {
      return AsyncResult.failure(
        Cause.fail(
          new ThreadAutoSettleOptOutUnsupportedError({
            environmentId: target.environmentId,
            threadId: target.threadId,
          }),
        ),
      );
    }
    return setThreadAutoSettleMutation({
      environmentId: target.environmentId,
      input: { threadId: target.threadId, enabled },
    });
  };

  const sendPin = async (target: ScopedThreadRef, opts: { orderKey?: string | null } = {}) => {
    if (!readEnvironmentServerConfigLoaded(target.environmentId)) {
      return AsyncResult.failure(
        Cause.fail(
          new ThreadPinningUnsupportedError({
            environmentId: target.environmentId,
            threadId: target.threadId,
          }),
        ),
      );
    }
    const orderKey =
      opts.orderKey === undefined ? topOfPinnedRunOrderKey() : (opts.orderKey ?? undefined);
    ThreadUndo.invalidate("pin", scopedThreadKey(target));
    // Pinning clears snooze, so older Settled or Snoozed undos would fight this pin.
    ThreadUndo.invalidate("settle", scopedThreadKey(target));
    ThreadUndo.invalidate("snooze", scopedThreadKey(target));
    return pinThreadMutation({
      environmentId: target.environmentId,
      input: {
        threadId: target.threadId,
        ...(orderKey !== undefined ? { orderKey } : {}),
      },
    });
  };

  const pinThread = async (target: ScopedThreadRef, opts: { orderKey?: string } = {}) => {
    const result = await sendPin(target, opts);
    if (result._tag === "Success") announce(m(msg("Pinned 1 thread")));
    return result;
  };

  const unpinThread = async (target: ScopedThreadRef) => {
    if (!readEnvironmentServerConfigLoaded(target.environmentId)) {
      return AsyncResult.failure(
        Cause.fail(
          new ThreadPinningUnsupportedError({
            environmentId: target.environmentId,
            threadId: target.threadId,
          }),
        ),
      );
    }
    const thread = readThreadShell(target);
    const undoPlan = ThreadUndo.planThreadUndo("unpin", thread);
    const action = ThreadUndo.begin("pin", scopedThreadKey(target));
    const result = await unpinThreadMutation({
      environmentId: target.environmentId,
      input: { threadId: target.threadId },
    });
    if (result._tag === "Success" && action.isCurrent()) {
      showThreadUndoNotice({
        action: "Unpinned",
        claim: action,
        undo: () => runUndoPlan(target, undoPlan),
        failureTitle: msg("Failed to undo unpin"),
      });
    } else {
      action.finish();
    }
    return result;
  };

  const settleThread = async (target: ScopedThreadRef) => {
    if (!readEnvironmentServerConfigLoaded(target.environmentId)) {
      return AsyncResult.failure(
        Cause.fail(
          new ThreadSettlementUnsupportedError({
            environmentId: target.environmentId,
            threadId: target.threadId,
          }),
        ),
      );
    }
    const resolved = resolveThreadTarget(target);
    const nowIso = new Date().toISOString();
    const wokeAt = resolved ? threadWokeAt(resolved.thread, { now: nowIso }) : null;
    const undoPlan = ThreadUndo.planThreadUndo("settle", resolved?.thread);
    // An older unpin/snooze Undo would re-pin or re-snooze, and the server
    // treats either as a promotion that un-settles; settling supersedes them.
    ThreadUndo.invalidate("pin", scopedThreadKey(target));
    ThreadUndo.invalidate("snooze", scopedThreadKey(target));
    const action = ThreadUndo.begin("settle", scopedThreadKey(target));
    const result = await settleThreadMutation({
      environmentId: target.environmentId,
      input: { threadId: target.threadId },
    });
    if (result._tag !== "Success") {
      action.finish();
      return result;
    }
    if (wokeAt !== null) {
      markThreadVisited(scopedThreadKey(target), wokeAt);
    }
    showThreadUndoNotice({
      action: "Settled",
      claim: action,
      undo: () => runUndoPlan(target, undoPlan),
      failureTitle: msg("Failed to undo settle"),
    });
    return result;
  };

  const requestUnpinConfirmation = (message: string) => {
    const localApi = readLocalApi();
    return requestThreadUnpinConfirmation({
      enabled: confirmThreadUnpin,
      message,
      confirm: localApi ? (text) => localApi.dialogs.confirm(text) : null,
    });
  };

  /** Asks once for a whole group; pass the result to confirmAndUnpinThread for each member. */
  const requestThreadGroupUnpinConfirmation = (groupName: string) =>
    requestUnpinConfirmation(
      [
        m(msg`Unpin group "${{ name: groupName }}"?`),
        m(msg("This will move the group's threads out of your pinned section.")),
      ].join("\n"),
    );

  const requestThreadsUnpinConfirmation = (count: number) =>
    requestUnpinConfirmation(
      [
        m(
          msg`${plural(
            { count },
            { one: part`Unpin ${{ count }} thread?`, other: part`Unpin ${{ count }} threads?` },
          )}`,
        ),
        m(msg("This will move these threads out of your pinned section.")),
      ].join("\n"),
    );

  const confirmAndUnpinThread = async (
    target: ScopedThreadRef,
    confirmation?: ReturnType<typeof requestUnpinConfirmation>,
  ) => {
    const permissionFailure = threadOperationFailure(target, m);
    if (permissionFailure) return permissionFailure;
    const title = resolveThreadTarget(target)?.thread.title;
    const confirmationResult = await (confirmation ??
      requestUnpinConfirmation(
        [
          title === undefined
            ? m(msg('Unpin thread "this thread"?'))
            : m(msg`Unpin thread "${{ title }}"?`),
          m(msg("This will move the thread out of your pinned section.")),
        ].join("\n"),
      ));
    if (confirmationResult._tag === "Failure") {
      return confirmationResult;
    }
    if (!confirmationResult.value) {
      return AsyncResult.success(undefined);
    }
    return unpinThread(target);
  };

  const reorderPinnedThread = async (target: ScopedThreadRef, orderKey: string) => {
    if (!readEnvironmentServerConfigLoaded(target.environmentId)) {
      return AsyncResult.failure(
        Cause.fail(
          new ThreadPinReorderUnsupportedError({
            environmentId: target.environmentId,
            threadId: target.threadId,
          }),
        ),
      );
    }
    ThreadUndo.invalidate("pin", scopedThreadKey(target));
    return reorderPinnedThreadMutation({
      environmentId: target.environmentId,
      input: { threadId: target.threadId, orderKey },
    });
  };

  const reorderActiveThread = async (target: ScopedThreadRef, orderKey: string) => {
    if (!readEnvironmentServerConfigLoaded(target.environmentId)) {
      return AsyncResult.failure(
        Cause.fail(
          new ThreadActiveReorderUnsupportedError({
            environmentId: target.environmentId,
            threadId: target.threadId,
          }),
        ),
      );
    }
    return reorderActiveThreadMutation({
      environmentId: target.environmentId,
      input: { threadId: target.threadId, orderKey },
    });
  };

  const unsnoozeThread = async (target: ScopedThreadRef) => {
    if (!readEnvironmentServerConfigLoaded(target.environmentId)) {
      return AsyncResult.failure(
        Cause.fail(
          new ThreadSnoozeUnsupportedError({
            environmentId: target.environmentId,
            threadId: target.threadId,
          }),
        ),
      );
    }
    ThreadUndo.invalidate("snooze", scopedThreadKey(target));
    return unsnoozeThreadMutation({
      environmentId: target.environmentId,
      input: { threadId: target.threadId, reason: "user" },
    });
  };

  const snoozeThread = async (target: ScopedThreadRef, snoozedUntil: string) => {
    if (!readEnvironmentServerConfigLoaded(target.environmentId)) {
      return AsyncResult.failure(
        Cause.fail(
          new ThreadSnoozeUnsupportedError({
            environmentId: target.environmentId,
            threadId: target.threadId,
          }),
        ),
      );
    }
    const resolved = resolveThreadTarget(target);
    if (resolved && !canSnooze(resolved.thread, { now: new Date().toISOString() })) {
      return AsyncResult.failure(
        Cause.fail(
          new ThreadSnoozeBlockedError({
            environmentId: resolved.threadRef.environmentId,
            threadId: resolved.threadRef.threadId,
          }),
        ),
      );
    }
    // Read before the snooze replaces it: Undo puts an earlier wake time back.
    const undoPlan = ThreadUndo.planThreadUndo("snooze", resolved?.thread);
    const action = ThreadUndo.begin("snooze", scopedThreadKey(target));
    const result = await snoozeThreadMutation({
      environmentId: target.environmentId,
      input: { threadId: target.threadId, snoozedUntil },
    });
    if (result._tag !== "Success") {
      action.finish();
      return result;
    }
    showThreadUndoNotice({
      action: "Snoozed",
      claim: action,
      undo: () => runUndoPlan(target, undoPlan),
      failureTitle:
        undoPlan[0].action === "snooze"
          ? msg("Failed to undo snooze")
          : msg("Failed to wake thread"),
    });
    return result;
  };

  const runUndoPlan = (target: ScopedThreadRef, plan: ThreadUndo.ThreadUndoPlan) => {
    let cancelledOnDevice = false;
    return ThreadUndo.executeThreadUndo(
      plan,
      async (step) => {
        if (
          cancelledOnDevice &&
          !ThreadUndo.restoresAfterDeviceCancel(step, readThreadShell(target))
        ) {
          return AsyncResult.success(undefined);
        }
        switch (step.action) {
          case "unsettle": {
            const result = await unsettleThread(target, step.restoreUnsettledAt);
            cancelledOnDevice =
              result._tag === "Success" && ThreadUndo.cancelledOnDevice(result.value);
            return result;
          }
          case "unsnooze":
            return unsnoozeThread(target);
          case "pin":
            return sendPin(target, step.orderKey === undefined ? {} : { orderKey: step.orderKey });
          case "reorderActive":
            return reorderActiveThread(target, step.orderKey);
          case "snooze": {
            const result = await ThreadUndo.restoreSnooze(plan, step, () =>
              snoozeThreadMutation({
                environmentId: target.environmentId,
                input: { threadId: target.threadId, snoozedUntil: step.snoozedUntil },
              }),
            );
            if (result === "wake") return unsnoozeThread(target);
            return result === "skip" ? AsyncResult.success(undefined) : result;
          }
        }
      },
      (result) => result._tag === "Success",
    );
  };

  const confirmAndDeleteThread = async (target: ScopedThreadRef, knownTitle?: string) => {
    const permissionFailure = threadOperationFailure(target, m);
    if (permissionFailure) return permissionFailure;
    const localApi = readLocalApi();
    const resolved = resolveThreadTarget(target);

    const preview = await previewThreadDeletion(target);
    const automatic = preview.filter((candidate) => candidate.automatic);
    if ((confirmThreadDelete || automatic.length > 0) && localApi) {
      const title =
        resolved?.thread.title ?? knownTitle ?? readArchivedThreadShell(target)?.title ?? null;
      const confirmationResult = await settlePromise(() =>
        localApi.dialogs.confirm(
          [
            title === null
              ? m(msg('Delete thread "this thread"?'))
              : m(msg`Delete thread "${{ title }}"?`),
            m(msg("This permanently clears conversation history for this thread.")),
            ...(automatic.length === 0 ? [] : ["", automaticWorktreeDeletionMessage(automatic)]),
          ].join("\n"),
          { variant: "destructive" },
        ),
      );
      if (confirmationResult._tag === "Failure") return confirmationResult;
      if (!confirmationResult.value) return AsyncResult.success(undefined);
    }

    const optional = preview.filter((candidate) => !candidate.automatic);
    if (optional.length > 0 && localApi) {
      const worktrees = await settlePromise(() =>
        localApi.dialogs.confirm(
          [
            m(msg("Also remove these worktrees and eligible temporary branches?")),
            worktreeDeletionList(optional),
          ].join("\n"),
          { variant: "destructive" },
        ),
      );
      if (worktrees._tag === "Failure") return worktrees;
      return deleteThread(target, {
        worktrees: worktrees.value ? [...automatic, ...optional] : automatic,
      });
    }
    return deleteThread(target, { worktrees: localApi ? automatic : [] });
  };

  return {
    archiveThread,
    quickArchiveThread,
    unarchiveThread,
    deleteThread,
    confirmAndDeleteThread,
    previewThreadDeletion,
    settleThread,
    unsettleThread,
    snoozeThread,
    unsnoozeThread,
    pinThread,
    unpinThread,
    confirmAndUnpinThread,
    requestThreadGroupUnpinConfirmation,
    requestThreadsUnpinConfirmation,
    reorderPinnedThread,
    reorderActiveThread,
    markThreadUnread,
    setThreadAutoSettle,
    turnThreadIntoProject: (target: ScopedThreadRef) =>
      createProjectFromThread({
        environmentId: target.environmentId,
        input: { threadId: target.threadId },
      }),
  };
}
