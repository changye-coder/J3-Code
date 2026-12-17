import { resolveModelShortName } from "@t3tools/client-runtime/provider-clients";
import type { ThreadStructure } from "@t3tools/client-runtime/state/models";
import type {
  CollaborationFlow,
  CollaborationFlowEdge,
  CollaborationFlowNode,
  CollaborationOverview,
  CollaborationProjectionInput,
  CollaboratorIdentity,
} from "@t3tools/client-runtime/state/subagent-collaboration-view";
import type { RuntimeSubagent } from "@t3tools/client-runtime/state/subagentRuntime";
import {
  isSubagentShellActive,
  resolveOverviewSubagentStopTarget,
  resolveShellReconciledSubagentTiming,
  type OverviewSubagentStopTarget,
  type SubagentShellTimingSource,
} from "@t3tools/client-runtime/state/thread-subagents";
import { resolveActiveThreadRun } from "@t3tools/client-runtime/state/thread-workflows";
import {
  isOrchestrationV2WorkActive,
  type NodeId,
  type OrchestrationV2Run,
  type OrchestrationV2Subagent,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2TurnItemStatus,
  type ProviderInstanceId as ProviderInstanceIdType,
  type ServerProvider,
  type ThreadId,
} from "@t3tools/contracts";
import { formatModelSlugName, resolveSelectableModel } from "@t3tools/shared/model";
import * as DateTime from "effect/DateTime";

import { getDisplayModelName } from "./providerIconUtils";

export type PanelSubagentStopTarget = OverviewSubagentStopTarget;
export type SubagentsPanelTab = "overview" | "feed" | "flow";

export function toSubagentElapsedInput(input: {
  readonly status: OrchestrationV2TurnItemStatus;
  readonly startedAt: DateTime.Utc | null;
  readonly completedAt: DateTime.Utc | null;
}) {
  return {
    status: input.status,
    startedAt: input.startedAt ? DateTime.formatIso(input.startedAt) : null,
    completedAt: input.completedAt ? DateTime.formatIso(input.completedAt) : null,
  };
}

export function projectionToTimingSource(
  projection: Pick<ThreadStructure, "runs"> | null | undefined,
): SubagentShellTimingSource | null {
  if (projection == null) return null;
  const liveRun = resolveActiveThreadRun(projection);
  const latestRun = projection.runs.reduce<OrchestrationV2Run | null>(
    (best, run) => (best === null || run.ordinal >= best.ordinal ? run : best),
    null,
  );
  return {
    status: liveRun?.status ?? latestRun?.status ?? "idle",
    activityRunStatus: liveRun?.status ?? null,
    activityRunStartedAt: liveRun?.startedAt ?? null,
    latestRunRequestedAt: latestRun?.requestedAt ?? null,
    latestRunStartedAt: latestRun?.startedAt ?? null,
    latestRunCompletedAt: latestRun?.completedAt ?? null,
    updatedAt:
      liveRun?.startedAt ??
      latestRun?.completedAt ??
      latestRun?.startedAt ??
      latestRun?.requestedAt ??
      null,
  };
}

export function reconcileProjectedSubagent<
  Agent extends Pick<
    RuntimeSubagent,
    "status" | "startedAt" | "completedAt" | "updatedAt" | "progress" | "result" | "error"
  >,
>(
  agent: Agent | null | undefined,
  childShell: SubagentShellTimingSource | null | undefined,
): Agent | null {
  if (!agent || !childShell || isOrchestrationV2WorkActive(agent.status)) return agent ?? null;
  const parsed = Date.parse(agent.completedAt ?? agent.updatedAt ?? agent.startedAt ?? "");
  const timing = resolveShellReconciledSubagentTiming(
    Number.isFinite(parsed) ? parsed : 0,
    childShell,
  );
  if (timing === null) return agent;
  return {
    ...agent,
    status: timing.status,
    startedAt: timing.startedAt ? DateTime.formatIso(timing.startedAt) : null,
    completedAt: timing.completedAt ? DateTime.formatIso(timing.completedAt) : null,
    updatedAt: timing.updatedAt ? DateTime.formatIso(timing.updatedAt) : agent.updatedAt,
    progress: null,
    result: null,
    error: null,
  };
}

export function resolvePanelSubagentStopTarget(input: {
  readonly subagent: OrchestrationV2Subagent | null | undefined;
  readonly childThreadId: ThreadId | null;
  readonly childThread: Pick<OrchestrationV2ThreadShell, "lineage" | "creationSource"> | null;
  readonly active: boolean;
  readonly canOperate: boolean;
  readonly canOperateWorkflow: boolean;
}): PanelSubagentStopTarget | null {
  const target = resolveOverviewSubagentStopTarget({
    subagent: input.subagent ?? null,
    childThreadId: input.childThreadId,
    childShell: input.childThread,
    active: input.active,
  });
  if (target === null) return null;
  return (target.kind === "workflow" ? input.canOperateWorkflow : input.canOperate) ? target : null;
}

/** Whether any direct, nested, remote, or directly prompted child subagent is actively running. */
export function hasActiveFamilySubagents(input: {
  readonly projectedSubagents: ReadonlyArray<Pick<OrchestrationV2Subagent, "status">>;
  readonly pendingSubagentTasks: ReadonlyArray<unknown>;
  readonly runningSubagentCount: number;
  readonly childSubagentShells: ReadonlyArray<
    Pick<OrchestrationV2ThreadShell, "activityRunStatus" | "status">
  >;
  readonly reopenedRemoteTaskIds: ReadonlySet<NodeId>;
}): boolean {
  return (
    input.pendingSubagentTasks.length > 0 ||
    input.runningSubagentCount > 0 ||
    input.reopenedRemoteTaskIds.size > 0 ||
    input.projectedSubagents.some((agent) => isOrchestrationV2WorkActive(agent.status)) ||
    input.childSubagentShells.some(isSubagentShellActive)
  );
}

/**
 * Stable key and active-id key representing the thread's subagents for proactive panel tracking.
 * Excludes workflow member threads (covered by their workflow id) and idle non-projected shells.
 * A child's key and its records (spawn plus each follow-up) share one `|`-joined entry, which
 * counts as already offered when any of its members was.
 */
export function deriveProactiveSubagentsKey(input: {
  readonly subagents: ReadonlyArray<
    Pick<OrchestrationV2Subagent, "id" | "childThreadId" | "remoteChild" | "status" | "workflow">
  >;
  readonly childSubagentShells: ReadonlyArray<
    Pick<OrchestrationV2ThreadShell, "id" | "activityRunStatus" | "status">
  >;
  readonly reopenedRemoteTaskIds?: ReadonlySet<NodeId> | undefined;
}): {
  readonly key: string | null;
  readonly activeKey: string | null;
} {
  const keys = new Set<string>();
  const activeIds = new Set<string>();
  const childRecords = new Map<string, { ids: string[]; active: boolean }>();
  const projectedChildThreadIds = new Set<ThreadId>();
  const activeShellIds = new Set(
    input.childSubagentShells.filter(isSubagentShellActive).map((shell) => shell.id),
  );
  for (const subagent of input.subagents) {
    if (subagent.childThreadId !== null) projectedChildThreadIds.add(subagent.childThreadId);
    const workflowAgents = subagent.workflow?.agents ?? [];
    for (const agent of workflowAgents) {
      if (agent.childThreadId != null) projectedChildThreadIds.add(agent.childThreadId as ThreadId);
    }
    const shellActive =
      (subagent.childThreadId !== null && activeShellIds.has(subagent.childThreadId)) ||
      workflowAgents.some(
        (agent) =>
          agent.childThreadId != null && activeShellIds.has(agent.childThreadId as ThreadId),
      );
    const active =
      isOrchestrationV2WorkActive(subagent.status) ||
      shellActive ||
      input.reopenedRemoteTaskIds?.has(subagent.id) === true;
    const childKey = subagentChildKey(subagent);
    const groupKey = childKey ?? subagent.id;
    const records = childRecords.get(groupKey);
    if (records === undefined) {
      childRecords.set(groupKey, {
        ids: childKey === null ? [subagent.id] : [childKey, subagent.id],
        active,
      });
    } else {
      records.ids.push(subagent.id);
      records.active ||= active;
    }
  }
  for (const records of childRecords.values()) {
    const entry = records.ids.toSorted().join("|");
    keys.add(entry);
    if (records.active) activeIds.add(entry);
  }
  for (const shell of input.childSubagentShells) {
    if (!projectedChildThreadIds.has(shell.id) && activeShellIds.has(shell.id)) {
      const shellKey = `thread:${shell.id}`;
      keys.add(shellKey);
      activeIds.add(shellKey);
    }
  }
  return {
    key: keys.size === 0 ? null : [...keys].sort().join(","),
    activeKey: activeIds.size === 0 ? null : [...activeIds].sort().join(","),
  };
}

function subagentChildKey(
  subagent: Pick<OrchestrationV2Subagent, "childThreadId" | "remoteChild">,
): string | null {
  if (subagent.childThreadId !== null) return `thread:${subagent.childThreadId}`;
  const remote = subagent.remoteChild;
  return remote === undefined ? null : `remote:${remote.environmentId}:${remote.threadId}`;
}

export interface CollaborationProjectionSource {
  readonly thread: {
    readonly id: ThreadId;
    readonly title: string;
    readonly providerInstanceId?: ProviderInstanceIdType | null | undefined;
    readonly modelSelection?: CollaborationProjectionInput["thread"]["modelSelection"] | undefined;
    readonly botId?: CollaborationProjectionInput["thread"]["botId"];
    readonly botSnapshot?: CollaborationProjectionInput["thread"]["botSnapshot"];
  };
  readonly runs?: ReadonlyArray<OrchestrationV2Run> | undefined;
  readonly subagents?: ReadonlyArray<OrchestrationV2Subagent> | undefined;
  readonly messages?:
    | ReadonlyArray<{
        readonly role: OrchestrationV2ThreadProjection["messages"][number]["role"];
        readonly text: string;
        readonly createdAt: DateTime.Utc;
        readonly createdBy?: OrchestrationV2ThreadProjection["messages"][number]["createdBy"];
        readonly workflowScript?: boolean | undefined;
      }>
    | undefined;
}

interface CollaborationShellFallback {
  readonly id: ThreadId;
  readonly title: string;
  readonly providerInstanceId?: ProviderInstanceIdType | null | undefined;
  readonly modelSelection?: CollaborationProjectionInput["thread"]["modelSelection"] | undefined;
  readonly botId?: CollaborationProjectionInput["thread"]["botId"];
  readonly botSnapshot?: CollaborationProjectionInput["thread"]["botSnapshot"];
}

/**
 * Normalizes a thread projection or shell fallback into a complete `CollaborationProjectionInput`
 * so partial test fixtures and early shell-only loads never hit missing fields.
 */
export function toCollaborationProjectionInput(input: {
  readonly threadId: ThreadId;
  readonly projection: CollaborationProjectionSource | null | undefined;
  readonly currentShell: CollaborationShellFallback | null | undefined;
}): CollaborationProjectionInput {
  const thread = input.projection?.thread ?? input.currentShell ?? null;
  const title = input.currentShell?.title?.trim()
    ? input.currentShell.title
    : (thread?.title ?? "");
  const providerInstanceId = (input.currentShell?.providerInstanceId ??
    thread?.providerInstanceId ??
    null) as unknown as CollaborationProjectionInput["thread"]["providerInstanceId"];
  const modelSelection =
    input.currentShell?.modelSelection ??
    thread?.modelSelection ??
    ({
      instanceId: (providerInstanceId ?? undefined) as unknown as ProviderInstanceIdType,
      model: "",
    } as unknown as CollaborationProjectionInput["thread"]["modelSelection"]);
  const botId = input.currentShell?.botId ?? thread?.botId ?? null;
  const botSnapshot = input.currentShell?.botSnapshot ?? thread?.botSnapshot ?? null;
  return {
    thread: {
      id: thread?.id ?? input.threadId,
      title,
      providerInstanceId,
      modelSelection,
      botId,
      botSnapshot,
    },
    runs: input.projection?.runs ?? [],
    subagents: input.projection?.subagents ?? [],
    messages: (input.projection?.messages ?? []).map((message) => ({
      role: message.role,
      text: message.text,
      createdAt: message.createdAt,
      ...(message.createdBy === undefined ? {} : { createdBy: message.createdBy }),
      ...(message.workflowScript === undefined ? {} : { workflowScript: message.workflowScript }),
    })),
  };
}

/** Collects participating provider instances and all distinct model slugs for compact quota display. */
export function deriveParticipatingQuotaInputs(overview: CollaborationOverview): {
  readonly participatingInstanceIds: ReadonlySet<ProviderInstanceIdType>;
  readonly participatingModelSlugs: ReadonlyMap<ProviderInstanceIdType, ReadonlyArray<string>>;
} {
  const participatingInstanceIds = new Set<ProviderInstanceIdType>();
  const participatingModelSlugs = new Map<ProviderInstanceIdType, string[]>();
  const register = (identity: CollaboratorIdentity) => {
    if (identity.providerInstanceId === null) return;
    participatingInstanceIds.add(identity.providerInstanceId);
    const model = identity.model?.trim();
    if (!model) return;
    const list = participatingModelSlugs.get(identity.providerInstanceId);
    if (list === undefined) {
      participatingModelSlugs.set(identity.providerInstanceId, [model]);
    } else if (!list.includes(model)) {
      list.push(model);
    }
  };
  for (const member of overview.buckets.needsAttention) {
    if (member.remoteChild === null) register(member.identity);
  }
  for (const member of overview.buckets.working) {
    if (member.remoteChild === null) register(member.identity);
  }
  register(overview.coordinator.identity);
  for (const member of overview.buckets.idle) {
    if (member.remoteChild === null) register(member.identity);
  }
  for (const member of overview.buckets.settled) {
    if (member.remoteChild === null) register(member.identity);
  }
  return { participatingInstanceIds, participatingModelSlugs };
}

const QUOTA_STALE_AFTER_MS = 30 * 60 * 1000;

/**
 * Returns the earliest future epoch timestamp (strictly after `nowMs`) when a visible
 * compact quota item resets or crosses the 30-minute staleness boundary, or `null`.
 */
export function nextCompactQuotaRefreshMs(input: {
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
  readonly participatingInstanceIds: ReadonlySet<ProviderInstanceIdType>;
  readonly nowMs: number;
}): number | null {
  if (!input.providers || input.providers.length === 0) return null;
  let earliest: number | null = null;
  const consider = (candidate: number) => {
    if (!Number.isFinite(candidate) || candidate <= input.nowMs) return;
    if (earliest === null || candidate < earliest) earliest = candidate;
  };
  for (const provider of input.providers) {
    const limits = provider.usageLimits;
    const hasSubscriptionWindows =
      limits !== undefined &&
      !limits.needsUsageAccess &&
      !limits.unavailable &&
      limits.windows.length > 0;
    const isParticipating = input.participatingInstanceIds.has(provider.instanceId);
    if (!isParticipating && !(provider.enabled && hasSubscriptionWindows)) continue;
    if (limits === undefined || limits.needsUsageAccess || limits.unavailable) continue;
    const checkedAtMs = Date.parse(limits.checkedAt);
    if (Number.isFinite(checkedAtMs)) {
      consider(checkedAtMs + QUOTA_STALE_AFTER_MS + 1);
    }
    for (const window of limits.windows) {
      if (window.resetsAt === undefined) continue;
      consider(Date.parse(window.resetsAt));
    }
  }
  return earliest;
}

/** Resolves a concise display label for a collaborator's model and optional effort level. */
export function resolveCollaboratorModelDisplay(
  identity: Pick<CollaboratorIdentity, "providerInstanceId" | "driverKind" | "model" | "effort">,
  providers: ReadonlyArray<ServerProvider> | undefined,
): {
  readonly modelLabel: string | null;
  readonly effort: string | null;
} {
  const rawModel = identity.model?.trim() ?? "";
  if (rawModel.length === 0) {
    return { modelLabel: null, effort: identity.effort };
  }
  const provider =
    identity.providerInstanceId !== null
      ? providers?.find((entry) => entry.instanceId === identity.providerInstanceId)
      : undefined;
  const driver = provider?.driver ?? identity.driverKind ?? undefined;
  const slug = provider
    ? resolveSelectableModel(provider.driver, rawModel, provider.models)
    : rawModel;
  const catalogModel = provider?.models.find((candidate) => candidate.slug === slug);
  const modelLabel = catalogModel
    ? getDisplayModelName(
        {
          ...catalogModel,
          shortName: resolveModelShortName(catalogModel, driver),
        },
        { preferShortName: true },
      )
    : formatModelSlugName(rawModel);
  return {
    modelLabel: modelLabel.trim() || null,
    effort: identity.effort,
  };
}

export interface FlowGraphNodeLayout {
  readonly node: CollaborationFlowNode;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface FlowGraphEdgeLayout {
  readonly edge: CollaborationFlowEdge;
  readonly path: string;
  readonly endX: number;
  readonly endY: number;
  readonly badgeX: number;
  readonly badgeY: number;
  readonly needsAttention: boolean;
}

export interface FlowGraphLayout {
  readonly width: number;
  readonly height: number;
  readonly nodes: ReadonlyArray<FlowGraphNodeLayout>;
  readonly edges: ReadonlyArray<FlowGraphEdgeLayout>;
}

const FLOW_SVG_WIDTH = 300;
const FLOW_PADDING = 12;
const FLOW_INDENT_STEP = 30;
const FLOW_MAX_INDENT_DEPTH = 4;
const FLOW_NODE_HEIGHT = 48;
const FLOW_ROW_GAP = 14;

/**
 * Computes a deterministic, compact vertical-tree SVG layout for the collaboration topology.
 * Depth-indented rows preserve readability in narrow sidebars while keeping every parent-child
 * edge legible and naturally scrollable when many agents exist.
 */
export function deriveFlowGraphLayout(flow: CollaborationFlow): FlowGraphLayout {
  const childrenByParent = new Map<string, CollaborationFlowNode[]>();
  const nodeById = new Map<string, CollaborationFlowNode>();
  for (const node of flow.nodes) {
    nodeById.set(node.id, node);
    if (node.parentId !== null) {
      const list = childrenByParent.get(node.parentId);
      if (list === undefined) childrenByParent.set(node.parentId, [node]);
      else list.push(node);
    }
  }

  const ordered: CollaborationFlowNode[] = [];
  const visited = new Set<string>();
  const visit = (node: CollaborationFlowNode) => {
    if (visited.has(node.id)) return;
    visited.add(node.id);
    ordered.push(node);
    for (const child of childrenByParent.get(node.id) ?? []) {
      visit(child);
    }
  };

  const root = nodeById.get("coordinator") ?? flow.nodes[0];
  if (root !== undefined) visit(root);
  for (const node of flow.nodes) visit(node);

  const layoutNodes: FlowGraphNodeLayout[] = ordered.map((node, rowIndex) => {
    const x = FLOW_PADDING + Math.min(node.depth, FLOW_MAX_INDENT_DEPTH) * FLOW_INDENT_STEP;
    const width = Math.max(140, FLOW_SVG_WIDTH - x - FLOW_PADDING);
    const y = FLOW_PADDING + rowIndex * (FLOW_NODE_HEIGHT + FLOW_ROW_GAP);
    return { node, x, y, width, height: FLOW_NODE_HEIGHT };
  });

  const layoutById = new Map(layoutNodes.map((entry) => [entry.node.id, entry]));
  const layoutEdges: FlowGraphEdgeLayout[] = [];
  for (const edge of flow.edges) {
    const from = layoutById.get(edge.fromId);
    const to = layoutById.get(edge.toId);
    if (from === undefined || to === undefined) continue;
    const arrowTipOffset = 4;
    if (from.x >= to.x) {
      // Depth-clamped children align directly beneath their parent; drop a vertical connector
      // inside the shared card column so the edge never floats in mid-air.
      const stemX = from.x + 12;
      const startY = from.y + from.height;
      const endX = stemX;
      const endY = to.y;
      const path = `M ${stemX} ${startY} L ${stemX} ${Math.max(startY, endY - arrowTipOffset)}`;
      layoutEdges.push({
        edge,
        path,
        endX,
        endY,
        badgeX: stemX + 14,
        badgeY: startY + Math.max(0, endY - startY) / 2,
        needsAttention: to.node.needsAttention,
      });
      continue;
    }
    const endX = to.x;
    const endY = to.y + to.height / 2;
    const startX = Math.min(from.x + 12, Math.max(from.x + 6, endX - 10));
    const startY = from.y + from.height;
    const spanX = Math.max(6, endX - startX);
    const spanY = Math.max(6, endY - startY);
    const radius = Math.min(8, spanX / 2, spanY);
    const path = `M ${startX} ${startY} L ${startX} ${endY - radius} Q ${startX} ${endY} ${startX + radius} ${endY} L ${Math.max(startX + radius, endX - arrowTipOffset)} ${endY}`;
    const badgeX = startX + Math.max(10, spanX * 0.45);
    const badgeY = endY - 9;
    layoutEdges.push({
      edge,
      path,
      endX,
      endY,
      badgeX,
      badgeY,
      needsAttention: to.node.needsAttention,
    });
  }

  const height =
    layoutNodes.length === 0
      ? 96
      : FLOW_PADDING * 2 +
        layoutNodes.length * FLOW_NODE_HEIGHT +
        Math.max(0, layoutNodes.length - 1) * FLOW_ROW_GAP;

  return {
    width: FLOW_SVG_WIDTH,
    height,
    nodes: layoutNodes,
    edges: layoutEdges,
  };
}
