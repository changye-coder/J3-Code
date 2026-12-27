import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { isOrchestrationV2WorkActive, type OrchestrationV2RemoteTaskChild, type OrchestrationV2ThreadShell, type OrchestrationV2TurnItemStatus } from "@t3tools/contracts/orchestrationV2";

import {
  backgroundWorkHoldsCompletion,
  backgroundWorkNeedsUserAction,
} from "@t3tools/shared/orchestrationV2PendingBackgroundWork";

import { isActiveSubagentStatus, type SubagentWorkflowGroup } from "./subagentRuntime.ts";
import { subagentRequest } from "./threadShell.ts";
import {
  isSubagentShellActive,
  normalizeSubagentStatus,
  type ThreadSubagentOverviewRow,
  type ThreadSubagentsOverview,
} from "./threadSubagents.ts";

/**
 * Watermark of the latest run/subagent activity observed when an item was archived.
 * New activity (a new delegated subagent record, a new child run, or a later run start)
 * supersedes the watermark so the subagent automatically becomes visible again.
 */
export const ArchivedSubagentEntry = Schema.Struct({
  activityAtMs: Schema.Number,
  subagentId: Schema.NullOr(Schema.String),
  latestRunId: Schema.NullOr(Schema.String),
});
export type ArchivedSubagentEntry = typeof ArchivedSubagentEntry.Type;

export type ArchivedSubagentsByItemKey = Readonly<Record<string, ArchivedSubagentEntry>>;

export function localSubagentArchiveKey(childThreadId: ThreadId): string {
  return `thread:${childThreadId}`;
}

export function remoteSubagentArchiveKey(
  remoteChild: Pick<OrchestrationV2RemoteTaskChild, "environmentId" | "threadId">,
): string {
  return `remote:${remoteChild.environmentId}:${remoteChild.threadId}`;
}

const ARCHIVABLE_RAW_STATUSES = new Set<string>([
  "completed",
  "failed",
  "error",
  "cancelled",
  "interrupted",
  "rolled_back",
  "idle",
]);

type TimestampLike = DateTime.Utc | string | null | undefined;

function timestampMillis(value: TimestampLike): number {
  if (value === null || value === undefined) return 0;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return DateTime.toEpochMillis(value);
}

export function sanitizeArchivedSubagentsByThreadKey(
  raw: unknown,
): Record<string, Record<string, ArchivedSubagentEntry>> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const result: Record<string, Record<string, ArchivedSubagentEntry>> = {};
  for (const [threadKey, rawEntries] of Object.entries(raw)) {
    if (
      threadKey.length === 0 ||
      !rawEntries ||
      typeof rawEntries !== "object" ||
      Array.isArray(rawEntries)
    ) {
      continue;
    }
    const entries: Record<string, ArchivedSubagentEntry> = {};
    for (const [itemKey, value] of Object.entries(rawEntries)) {
      if (itemKey.length === 0 || !value || typeof value !== "object" || Array.isArray(value)) {
        continue;
      }
      const candidate = value as Record<string, unknown>;
      const activityAtMs = candidate.activityAtMs;
      const subagentId = candidate.subagentId;
      const latestRunId = candidate.latestRunId;
      if (typeof activityAtMs !== "number" || !Number.isFinite(activityAtMs) || activityAtMs < 0) {
        continue;
      }
      if (subagentId !== null && (typeof subagentId !== "string" || subagentId.length === 0)) {
        continue;
      }
      if (latestRunId !== null && (typeof latestRunId !== "string" || latestRunId.length === 0)) {
        continue;
      }
      entries[itemKey] = {
        activityAtMs,
        subagentId,
        latestRunId,
      };
    }
    if (Object.keys(entries).length > 0) {
      result[threadKey] = entries;
    }
  }
  return result;
}

export function isSubagentStatusArchivable(status: string | null | undefined): boolean {
  return status !== null && status !== undefined && ARCHIVABLE_RAW_STATUSES.has(status);
}

function hasSubagentPendingAttention(
  shell: OrchestrationV2ThreadShell | null | undefined,
): boolean {
  if (shell == null) return false;
  const pendingTasks = shell.pendingBackgroundTasks ?? [];
  return (
    subagentRequest(shell) !== null ||
    shell.pendingRuntimeRequest !== null ||
    shell.blockedOnThreadWait === true ||
    (shell.runningSubagentCount ?? 0) > 0 ||
    backgroundWorkNeedsUserAction(pendingTasks) ||
    backgroundWorkHoldsCompletion(pendingTasks)
  );
}

export function isSubagentShellBusyOrWaiting(
  shell: OrchestrationV2ThreadShell | null | undefined,
): boolean {
  if (shell == null) return false;
  return isSubagentShellActive(shell) || hasSubagentPendingAttention(shell);
}

function shellRunStartMillis(shell: OrchestrationV2ThreadShell | null | undefined): number {
  if (shell == null) return 0;
  return Math.max(
    timestampMillis(shell.activityRunStartedAt),
    timestampMillis(shell.latestRunRequestedAt),
    timestampMillis(shell.latestRunStartedAt),
  );
}

interface SubagentArchiveSnapshotInput {
  readonly status: string | null | undefined;
  readonly subagent?:
    | {
        readonly id: string;
        readonly status?: string | null | undefined;
        readonly startedAt?: TimestampLike;
        readonly completedAt?: TimestampLike;
        readonly updatedAt?: TimestampLike;
      }
    | null
    | undefined;
  readonly childShell?: OrchestrationV2ThreadShell | null | undefined;
  readonly subtreeActive?: boolean | undefined;
  readonly subtreeHasPendingAttention?: boolean | undefined;
  readonly descendantLatestRunStartMs?: number | undefined;
}

interface SubagentArchiveSnapshot {
  readonly canArchive: boolean;
  readonly subagentId: string | null;
  readonly latestRunId: string | null;
  readonly subagentActivityMs: number;
  readonly shellRunStartMs: number;
  readonly shellRunEndMs: number;
  readonly fallbackUpdatedAtMs: number;
  readonly watermark: ArchivedSubagentEntry;
}

export function buildSubagentArchiveSnapshot(
  input: SubagentArchiveSnapshotInput,
): SubagentArchiveSnapshot {
  const { subagent, childShell } = input;
  const subagentStatusActive =
    subagent?.status !== null &&
    subagent?.status !== undefined &&
    isOrchestrationV2WorkActive(normalizeSubagentStatus(subagent.status));
  const canArchive =
    isSubagentStatusArchivable(input.status) &&
    !subagentStatusActive &&
    input.subtreeActive !== true &&
    input.subtreeHasPendingAttention !== true &&
    !isSubagentShellBusyOrWaiting(childShell);

  const subagentId = subagent?.id ?? null;
  const latestRunId = childShell?.latestRunId ?? null;
  const subagentActivityMs = Math.max(
    timestampMillis(subagent?.startedAt),
    timestampMillis(subagent?.completedAt),
    timestampMillis(subagent?.updatedAt),
  );
  const shellRunStartMs = Math.max(
    shellRunStartMillis(childShell),
    input.descendantLatestRunStartMs ?? 0,
  );
  const shellRunEndMs = timestampMillis(childShell?.latestRunCompletedAt);
  const fallbackUpdatedAtMs =
    timestampMillis(childShell?.updatedAt) || timestampMillis(childShell?.createdAt);
  const primaryActivityMs = Math.max(subagentActivityMs, shellRunStartMs, shellRunEndMs);
  const activityAtMs =
    primaryActivityMs > 0 || subagentId !== null || latestRunId !== null
      ? primaryActivityMs
      : fallbackUpdatedAtMs;

  return {
    canArchive,
    subagentId,
    latestRunId,
    subagentActivityMs,
    shellRunStartMs,
    shellRunEndMs,
    fallbackUpdatedAtMs,
    watermark: {
      activityAtMs,
      subagentId,
      latestRunId,
    },
  };
}

export function isSubagentArchived(
  archivedByItemKey: ArchivedSubagentsByItemKey | undefined,
  itemKey: string,
  snapshot: SubagentArchiveSnapshot,
): boolean {
  if (!snapshot.canArchive) return false;
  const entry = archivedByItemKey?.[itemKey];
  if (entry === undefined) return false;
  if (
    entry.subagentId !== null &&
    snapshot.subagentId !== null &&
    snapshot.subagentId !== entry.subagentId
  ) {
    return false;
  }
  if (
    entry.latestRunId !== null &&
    snapshot.latestRunId !== null &&
    snapshot.latestRunId !== entry.latestRunId
  ) {
    return false;
  }
  if (entry.subagentId === null && entry.latestRunId === null && snapshot.latestRunId !== null) {
    return false;
  }
  if (snapshot.subagentActivityMs > entry.activityAtMs) return false;
  if (snapshot.shellRunStartMs > entry.activityAtMs) return false;
  if (snapshot.subagentId === null && snapshot.shellRunEndMs > entry.activityAtMs) return false;
  if (entry.latestRunId !== null && snapshot.shellRunEndMs > entry.activityAtMs) return false;
  if (
    snapshot.subagentId === null &&
    entry.latestRunId === null &&
    snapshot.latestRunId === null &&
    snapshot.shellRunStartMs === 0 &&
    snapshot.shellRunEndMs === 0 &&
    snapshot.fallbackUpdatedAtMs > entry.activityAtMs
  ) {
    return false;
  }
  return true;
}

interface PartitionTreeNode {
  readonly row: ThreadSubagentOverviewRow;
  readonly children: PartitionTreeNode[];
  archived: boolean;
  effectiveStatus: OrchestrationV2TurnItemStatus;
  subtreeActive: boolean;
  subtreeHasPendingAttention: boolean;
  maxRunStartMs: number;
}

const workflowMembers = (group: SubagentWorkflowGroup) => [
  ...group.phases.flatMap((phase) => phase.members),
  ...group.unphasedMembers,
];

function nestOverviewRows(rows: ReadonlyArray<ThreadSubagentOverviewRow>): PartitionTreeNode[] {
  const roots: PartitionTreeNode[] = [];
  const stack: PartitionTreeNode[] = [];
  for (const row of rows) {
    const node: PartitionTreeNode = {
      row,
      children: [],
      archived: false,
      effectiveStatus: row.status,
      subtreeActive: row.subtreeActive,
      subtreeHasPendingAttention: false,
      maxRunStartMs: 0,
    };
    while (stack.length > 0 && stack.at(-1)!.row.depth >= row.depth) {
      stack.pop();
    }
    const parent = stack.at(-1);
    if (parent !== undefined) parent.children.push(node);
    else roots.push(node);
    stack.push(node);
  }
  return roots;
}

function resolveEffectiveRemoteStatus(
  baseStatus: OrchestrationV2TurnItemStatus,
  remoteEntry: RemoteSubagentShellState | undefined,
): OrchestrationV2TurnItemStatus {
  if (remoteEntry === undefined) return baseStatus;
  const remoteShell = "source" in remoteEntry ? remoteEntry.source : remoteEntry;
  if (isSubagentShellActive(remoteShell)) {
    return normalizeSubagentStatus(
      remoteShell.activityRunStatus ??
        (remoteShell.status === "queued" ? "pending" : remoteShell.status),
    );
  }
  if ("source" in remoteEntry && remoteEntry.remoteWorking === true) {
    return "running";
  }
  if (
    hasSubagentPendingAttention(remoteShell) ||
    ("source" in remoteEntry && remoteEntry.pendingSubagentRequest != null)
  ) {
    return isOrchestrationV2WorkActive(baseStatus) ? baseStatus : "waiting";
  }
  return baseStatus;
}

interface PartitionedThreadSubagentsOverview {
  readonly visibleRows: ReadonlyArray<ThreadSubagentOverviewRow>;
  readonly archivedRows: ReadonlyArray<ThreadSubagentOverviewRow>;
  readonly archivedRootKeys: ReadonlySet<string>;
  readonly visibleWorkflowMemberDescendants: ReadonlyMap<
    ThreadId,
    ReadonlyArray<ThreadSubagentOverviewRow>
  >;
  readonly visibleStatuses: ReadonlyArray<OrchestrationV2TurnItemStatus>;
  readonly visibleTotalCount: number;
  readonly archivedCount: number;
  readonly archivableRowKeys: ReadonlySet<string>;
  readonly rowWatermarks: ReadonlyMap<string, ArchivedSubagentEntry>;
}

export type RemoteSubagentShellState =
  | OrchestrationV2ThreadShell
  | {
      readonly source: OrchestrationV2ThreadShell;
      readonly pendingSubagentRequest?: string | null | undefined;
      readonly remoteWorking?: boolean | undefined;
    };

export function partitionThreadSubagentsOverview(input: {
  readonly overview: ThreadSubagentsOverview;
  readonly archivedByItemKey: ArchivedSubagentsByItemKey | undefined;
  readonly shellsById?: ReadonlyMap<ThreadId, OrchestrationV2ThreadShell> | undefined;
  readonly remoteShellsByKey?: ReadonlyMap<string, RemoteSubagentShellState> | undefined;
}): PartitionedThreadSubagentsOverview {
  const { overview, archivedByItemKey, shellsById, remoteShellsByKey } = input;

  const descendantForestByMember = new Map<ThreadId, PartitionTreeNode[]>();
  const archivableRowKeys = new Set<string>();
  const rowWatermarks = new Map<string, ArchivedSubagentEntry>();

  const evaluateNode = (node: PartitionTreeNode): void => {
    for (const child of node.children) {
      evaluateNode(child);
    }

    // Use rawSubagent for archive activity watermarks because reconciled subagent.updatedAt
    // can fall back to childShell.updatedAt (bumped by renames or thread visits).
    const rawSubagent = node.row.rawSubagent ?? node.row.subagent;
    const remoteEntry =
      rawSubagent?.remoteChild !== undefined ? remoteShellsByKey?.get(node.row.key) : undefined;
    const remoteShell =
      remoteEntry === undefined ? null : "source" in remoteEntry ? remoteEntry.source : remoteEntry;
    const effectiveChildShell = node.row.childShell ?? remoteShell;

    let subtreeActive =
      node.row.subtreeActive ||
      node.children.some((child) => child.subtreeActive) ||
      (remoteEntry !== undefined &&
        "source" in remoteEntry &&
        remoteEntry.remoteWorking === true) ||
      (remoteShell !== null && isSubagentShellActive(remoteShell));
    let subtreeHasPendingAttention =
      hasSubagentPendingAttention(effectiveChildShell) ||
      (remoteEntry !== undefined &&
        "source" in remoteEntry &&
        remoteEntry.pendingSubagentRequest != null) ||
      node.children.some((child) => child.subtreeHasPendingAttention);
    let descendantLatestRunStartMs = node.children.reduce(
      (max, child) => Math.max(max, child.maxRunStartMs),
      0,
    );

    if (node.row.workflowGroup !== null) {
      for (const member of workflowMembers(node.row.workflowGroup)) {
        if (isActiveSubagentStatus(member.status)) {
          subtreeActive = true;
        }
        if (member.childThreadId !== null) {
          const memberThreadId = member.childThreadId as ThreadId;
          const memberShell = shellsById?.get(memberThreadId) ?? null;
          if (memberShell !== null) {
            if (isSubagentShellActive(memberShell)) subtreeActive = true;
            if (hasSubagentPendingAttention(memberShell)) subtreeHasPendingAttention = true;
            descendantLatestRunStartMs = Math.max(
              descendantLatestRunStartMs,
              shellRunStartMillis(memberShell),
            );
          }
          const memberDescendantForest = descendantForestByMember.get(memberThreadId) ?? [];
          for (const descendantNode of memberDescendantForest) {
            if (descendantNode.subtreeActive) subtreeActive = true;
            if (descendantNode.subtreeHasPendingAttention) subtreeHasPendingAttention = true;
            descendantLatestRunStartMs = Math.max(
              descendantLatestRunStartMs,
              descendantNode.maxRunStartMs,
            );
          }
        }
      }
    }

    const snapshot = buildSubagentArchiveSnapshot({
      status: node.row.status,
      subagent: rawSubagent,
      childShell: effectiveChildShell,
      subtreeActive,
      subtreeHasPendingAttention,
      descendantLatestRunStartMs,
    });
    node.effectiveStatus = resolveEffectiveRemoteStatus(node.row.status, remoteEntry);
    node.subtreeActive = subtreeActive;
    node.subtreeHasPendingAttention = subtreeHasPendingAttention;
    node.maxRunStartMs = Math.max(
      shellRunStartMillis(effectiveChildShell),
      descendantLatestRunStartMs,
    );
    node.archived = isSubagentArchived(archivedByItemKey, node.row.key, snapshot);
    if (snapshot.canArchive) {
      archivableRowKeys.add(node.row.key);
      rowWatermarks.set(node.row.key, snapshot.watermark);
    }
  };

  for (const [memberThreadId, descendants] of overview.workflowMemberDescendants.entries()) {
    const forest = nestOverviewRows(descendants);
    for (const root of forest) evaluateNode(root);
    descendantForestByMember.set(memberThreadId, forest);
  }

  const rootForest = nestOverviewRows(overview.rows);
  for (const root of rootForest) {
    evaluateNode(root);
  }

  const visibleRows: ThreadSubagentOverviewRow[] = [];
  const archivedRows: ThreadSubagentOverviewRow[] = [];
  const archivedRootKeys = new Set<string>();
  const visibleWorkflowMemberDescendants = new Map<
    ThreadId,
    ReadonlyArray<ThreadSubagentOverviewRow>
  >();
  const visibleStatuses: OrchestrationV2TurnItemStatus[] = [];
  let visibleTotalCount = 0;
  let archivedCount = 0;

  const remoteSubagentRank = (status: OrchestrationV2TurnItemStatus): number => {
    if (!isOrchestrationV2WorkActive(status)) return 0;
    return status === "pending" ? 1 : 2;
  };

  const activeWorkflowMemberStatus = (
    group: SubagentWorkflowGroup,
  ): OrchestrationV2TurnItemStatus | null => {
    let best: OrchestrationV2TurnItemStatus | null = null;
    for (const member of workflowMembers(group)) {
      if (member.childThreadId === null) continue;
      const shell = shellsById?.get(member.childThreadId as ThreadId);
      if (shell === undefined || !isSubagentShellActive(shell)) continue;
      const status = normalizeSubagentStatus(
        shell.activityRunStatus ?? (shell.status === "queued" ? "pending" : shell.status),
      );
      if (best === null || remoteSubagentRank(status) > remoteSubagentRank(best)) {
        best = status;
      }
    }
    return best;
  };

  const countVisibleRow = (row: ThreadSubagentOverviewRow) => {
    const effectiveStatus =
      row.workflowGroup !== null && !row.active
        ? (activeWorkflowMemberStatus(row.workflowGroup) ?? row.status)
        : row.status;
    visibleTotalCount += 1;
    visibleStatuses.push(effectiveStatus);
  };

  const collectArchivedSubtree = (node: PartitionTreeNode, baseDepth: number) => {
    const adjustedRow: ThreadSubagentOverviewRow =
      baseDepth === 0 ? node.row : { ...node.row, depth: Math.max(0, node.row.depth - baseDepth) };
    archivedRows.push(adjustedRow);
    archivedCount += 1;
    for (const child of node.children) {
      collectArchivedSubtree(child, baseDepth);
    }
    if (node.row.workflowGroup !== null) {
      for (const member of workflowMembers(node.row.workflowGroup)) {
        if (member.childThreadId === null) continue;
        const memberForest = descendantForestByMember.get(member.childThreadId as ThreadId) ?? [];
        for (const descendant of memberForest) {
          archivedCount += countSubtreeNodes(descendant);
        }
      }
    }
  };

  const visitForest = (
    nodes: ReadonlyArray<PartitionTreeNode>,
    targetVisible: ThreadSubagentOverviewRow[],
  ) => {
    for (const node of nodes) {
      if (node.archived) {
        archivedRootKeys.add(node.row.key);
        collectArchivedSubtree(node, node.row.depth);
        continue;
      }
      const visibleDirectChildren = node.children.filter((child) => !child.archived).length;
      const statusChanged = node.effectiveStatus !== node.row.status;
      const effectiveActive = statusChanged
        ? isOrchestrationV2WorkActive(node.effectiveStatus)
        : node.row.active;
      const visibleRow: ThreadSubagentOverviewRow =
        visibleDirectChildren === node.row.childCount && !statusChanged
          ? node.row
          : {
              ...node.row,
              childCount: visibleDirectChildren,
              ...(statusChanged
                ? {
                    status: node.effectiveStatus,
                    active: effectiveActive,
                    ...(effectiveActive ? { completedAt: null } : {}),
                    ...(node.row.subagent !== null
                      ? {
                          subagent: {
                            ...node.row.subagent,
                            status: node.effectiveStatus,
                            ...(effectiveActive ? { completedAt: null } : {}),
                          },
                        }
                      : {}),
                  }
                : {}),
            };
      targetVisible.push(visibleRow);
      countVisibleRow(visibleRow);
      visitForest(node.children, targetVisible);

      if (node.row.workflowGroup !== null) {
        for (const member of workflowMembers(node.row.workflowGroup)) {
          if (member.childThreadId === null) continue;
          const memberThreadId = member.childThreadId as ThreadId;
          const memberForest = descendantForestByMember.get(memberThreadId);
          if (memberForest === undefined || memberForest.length === 0) continue;
          const memberVisible: ThreadSubagentOverviewRow[] = [];
          visitForest(memberForest, memberVisible);
          if (memberVisible.length > 0) {
            visibleWorkflowMemberDescendants.set(memberThreadId, memberVisible);
          }
        }
      }
    }
  };

  visitForest(rootForest, visibleRows);

  return {
    visibleRows,
    archivedRows,
    archivedRootKeys,
    visibleWorkflowMemberDescendants,
    visibleStatuses,
    visibleTotalCount,
    archivedCount,
    archivableRowKeys,
    rowWatermarks,
  };
}

function countSubtreeNodes(node: PartitionTreeNode): number {
  let count = 1;
  for (const child of node.children) count += countSubtreeNodes(child);
  return count;
}
