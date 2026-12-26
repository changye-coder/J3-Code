import { NodeId, type RunId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import type { BotAvatarConfig, BotAvatarPresetId, BotDisplaySnapshot, BotId, CollaborationBotProfile, CollaborationBots } from "@t3tools/contracts/bot";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { isOrchestrationV2WorkActive, isProviderNativeSubagentThread, type OrchestrationV2RemoteTaskChild, type OrchestrationV2Run, type OrchestrationV2Subagent, type OrchestrationV2SubagentDispatchSummary, type OrchestrationV2ThreadProjection, type OrchestrationV2ThreadShell, type OrchestrationV2TurnItemStatus } from "@t3tools/contracts/orchestrationV2";
import type { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  isBotAvatarServerPath,
  resolveBotAutoBadges,
  resolveBotAvatarPreset,
} from "@t3tools/shared/botAvatars";
import { deriveSubagentElapsedMs } from "@t3tools/shared/orchestrationTiming";
import { graphemeCutIndex, trimCutPrefix } from "@t3tools/shared/String";
import * as DateTime from "effect/DateTime";
import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";

import { formatSubagentDisplayTitle, subagentCardPreview } from "./subagentDisplay.ts";
import { promptTitle, type RuntimeSubagent } from "./subagentRuntime.ts";
import {
  isSubagentShellBusyOrWaiting,
  partitionThreadSubagentsOverview,
  type ArchivedSubagentsByItemKey,
  type RemoteSubagentShellState,
} from "./subagentArchive.ts";
import { readSelectedEffortValue } from "./threadExecution.ts";
import { subagentDispatchTime } from "./threadRelationships.ts";
import {
  deriveThreadSubagentsOverview,
  isSubagentShellActive,
  normalizeSubagentStatus,
  partitionProjectionSubagents,
  reconcileProjectedSubagentWithShell,
  type ThreadSubagentOverviewRow,
} from "./threadSubagents.ts";
import { subagentRequest } from "./threadShell.ts";

export interface CollaboratorIdentity {
  readonly kind: "coordinator" | "subagent";
  readonly label: string;
  readonly role: string;
  readonly providerInstanceId: ProviderInstanceId | null;
  readonly driverKind: ProviderDriverKind | null;
  readonly model: string | null;
  readonly effort: string | null;
  readonly avatarUrl?: string | null;
  readonly botId?: BotId | null;
  readonly avatarPresetId?: BotAvatarPresetId | null;
  readonly badgeText?: string | null;
  readonly accentColor?: string | null;
  readonly teammateId?: string | null;
}

export interface CollaborationMessageInput {
  readonly role: OrchestrationV2ThreadProjection["messages"][number]["role"];
  readonly text: string;
  readonly createdAt: DateTime.Utc;
  readonly createdBy?: OrchestrationV2ThreadProjection["messages"][number]["createdBy"];
  readonly workflowScript?: boolean;
}

export interface CollaborationProjectionInput {
  readonly thread: Pick<
    OrchestrationV2ThreadProjection["thread"],
    "id" | "title" | "providerInstanceId" | "modelSelection" | "botId" | "botSnapshot"
  >;
  readonly runs: ReadonlyArray<OrchestrationV2Run>;
  readonly subagents: ReadonlyArray<CollaborationDispatch>;
  readonly messages: ReadonlyArray<CollaborationMessageInput>;
}

export interface CollaborationViewInput {
  readonly projection: CollaborationProjectionInput;
  readonly coordinatorDriverKind?: ProviderDriverKind | null | undefined;
  readonly shells?: ReadonlyArray<OrchestrationV2ThreadShell> | undefined;
  readonly remoteShellsByKey?: ReadonlyMap<string, RemoteSubagentShellState> | undefined;
  readonly archivedByItemKey?: ArchivedSubagentsByItemKey | undefined;
  readonly reopenedRemoteTaskIds?: ReadonlySet<NodeId> | undefined;
  readonly isThreadHidden?: ((threadId: ThreadId) => boolean) | undefined;
  /** Live Bot profiles from server settings; snapshots stay authoritative for history. */
  readonly bots?: CollaborationBots | undefined;
  readonly resolve?: M | undefined;
  readonly nowMs: number;
  /** Optional precomputed overview/partition state to avoid duplicating derivation in callers. */
  readonly precomputedOverview?: ReturnType<typeof deriveThreadSubagentsOverview> | undefined;
  readonly precomputedPartitioned?: ReturnType<typeof partitionThreadSubagentsOverview> | undefined;
  readonly precomputedShellsById?: ReadonlyMap<ThreadId, OrchestrationV2ThreadShell> | undefined;
}

export type CollaborationAttentionKind = "approval" | "user_input";

export interface CollaborationMemberTurn {
  readonly subagentId: NodeId;
  readonly runId: RunId | null;
  readonly turnIndex: number;
  readonly dispatchKind: "new" | "resume";
  readonly status: OrchestrationV2TurnItemStatus;
  readonly prompt: string;
  readonly model: string | null;
  readonly effort: string | null;
  readonly startedAt: string | null;
  readonly completedAt: string | null;
  readonly updatedAt: string | null;
}

export interface CollaborationMemberLatest {
  readonly subagentId: NodeId | null;
  readonly status: OrchestrationV2TurnItemStatus;
  readonly progress: string | null;
  readonly result: string | null;
  readonly error: string | null;
  readonly preview: string | null;
  readonly startedAt: string | null;
  readonly completedAt: string | null;
  readonly updatedAt: string | null;
  readonly elapsedMs: number | null;
}

export interface CollaborationMember {
  readonly key: string;
  readonly identity: CollaboratorIdentity;
  readonly childThreadId: ThreadId | null;
  readonly remoteChild: OrchestrationV2RemoteTaskChild | null;
  readonly parentThreadId: ThreadId | null;
  readonly subagentId: NodeId | null;
  readonly subagentIds: ReadonlyArray<NodeId>;
  readonly turnCount: number;
  readonly turns: ReadonlyArray<CollaborationMemberTurn>;
  readonly latest: CollaborationMemberLatest;
  readonly status: OrchestrationV2TurnItemStatus;
  readonly isActive: boolean;
  readonly needsAttention: boolean;
  readonly attention: CollaborationAttentionKind | null;
  readonly archived: boolean;
  readonly isResumableIdle: boolean;
  readonly branch: string | null;
  readonly model: string | null;
  readonly effort: string | null;
}

export interface CollaborationCoordinator {
  readonly id: "coordinator";
  readonly threadId: ThreadId;
  readonly identity: CollaboratorIdentity;
  readonly status: OrchestrationV2TurnItemStatus;
  readonly isActive: boolean;
}

export interface CollaborationMemberBuckets {
  readonly needsAttention: ReadonlyArray<CollaborationMember>;
  readonly working: ReadonlyArray<CollaborationMember>;
  readonly idle: ReadonlyArray<CollaborationMember>;
  readonly settled: ReadonlyArray<CollaborationMember>;
}

export interface CollaborationOverviewCounts {
  readonly needsAttention: number;
  readonly working: number;
  readonly idle: number;
  readonly completed: number;
  readonly failed: number;
  readonly total: number;
  readonly archived: number;
}

export interface CollaborationOverview {
  readonly goal: string | null;
  readonly coordinator: CollaborationCoordinator;
  readonly buckets: CollaborationMemberBuckets;
  readonly archived: ReadonlyArray<CollaborationMember>;
  readonly counts: CollaborationOverviewCounts;
}

export interface CollaborationFeedDirectiveItem {
  readonly id: string;
  readonly kind: "directive";
  readonly turnOrdinal: number | null;
  readonly runId: RunId | null;
  readonly subagentId: NodeId;
  readonly childThreadId: ThreadId | null;
  readonly memberTurnIndex: number;
  readonly dispatchKind: "new" | "resume";
  readonly from: CollaboratorIdentity;
  readonly to: CollaboratorIdentity;
  readonly model: string | null;
  readonly effort: string | null;
  readonly remoteChild: OrchestrationV2RemoteTaskChild | null;
  readonly preview: string;
  readonly fullText: string;
  readonly isCompacted: boolean;
  readonly timestamp: string;
}

export type CollaborationReportStatus =
  | "working"
  | "needs_attention"
  | "completed"
  | "failed"
  | "cancelled";

export interface CollaborationFeedReportItem {
  readonly id: string;
  readonly kind: "report";
  readonly turnOrdinal: number | null;
  readonly runId: RunId | null;
  readonly subagentId: NodeId;
  readonly childThreadId: ThreadId | null;
  readonly memberTurnIndex: number;
  readonly from: CollaboratorIdentity;
  readonly to: CollaboratorIdentity;
  readonly status: CollaborationReportStatus;
  readonly progress: string | null;
  readonly remoteChild: OrchestrationV2RemoteTaskChild | null;
  readonly preview: string | null;
  readonly fullText: string | null;
  readonly isCompacted: boolean;
  readonly elapsedMs: number | null;
  readonly timestamp: string;
}

export type CollaborationFeedItem = CollaborationFeedDirectiveItem | CollaborationFeedReportItem;

export interface CollaborationFeedTurn {
  readonly id: string;
  readonly turnOrdinal: number | null;
  readonly runId: RunId | null;
  readonly startedAt: string | null;
  readonly dispatchCount: number;
  readonly items: ReadonlyArray<CollaborationFeedItem>;
}

export type CollaborationFeedFilter = "all" | "active_and_errors";

export interface CollaborationFlowNode {
  readonly id: string;
  readonly parentId: string | null;
  readonly depth: number;
  readonly identity: CollaboratorIdentity;
  readonly status: OrchestrationV2TurnItemStatus;
  readonly isActive: boolean;
  readonly childThreadId: ThreadId | null;
  readonly remoteChild: OrchestrationV2RemoteTaskChild | null;
  readonly subagentId: NodeId | null;
  readonly turnCount: number;
  readonly needsAttention: boolean;
}

export interface CollaborationFlowEdge {
  readonly id: string;
  readonly fromId: string;
  readonly toId: string;
  readonly turnCount: number;
  readonly status: OrchestrationV2TurnItemStatus;
  readonly isActive: boolean;
  readonly needsAttention: boolean;
}

export interface CollaborationFlow {
  readonly nodes: ReadonlyArray<CollaborationFlowNode>;
  readonly edges: ReadonlyArray<CollaborationFlowEdge>;
  readonly timeline: CollaborationFlowTimeline;
}

type CollaborationFlowIdentity = CollaboratorIdentity & { readonly isBot: boolean };

export interface CollaborationFlowDispatch {
  readonly id: NodeId;
  readonly workerKey: string;
  readonly childThreadId: ThreadId | null;
  readonly parentWorkerKey: string;
  readonly turnIndex: number;
  readonly totalWorkerTurns: number;
  readonly title: string;
  readonly summary: string | null;
  readonly status: OrchestrationV2TurnItemStatus;
  readonly createdAt: string;
  readonly startedAt: string | null;
  readonly completedAt: string | null;
  readonly elapsedMs: number | null;
  readonly isRemote: boolean;
  readonly remote: OrchestrationV2RemoteTaskChild | null;
  readonly identity: CollaborationFlowIdentity;
}

export interface CollaborationFlowTimeline {
  readonly coordinator: Omit<CollaborationCoordinator, "identity"> & {
    readonly identity: CollaborationFlowIdentity;
  };
  readonly dispatches: ReadonlyArray<CollaborationFlowDispatch>;
}

const COORDINATOR_NODE_ID = "coordinator";
const ACTIVE_COORDINATOR_RUN_STATUSES = new Set<OrchestrationV2Run["status"]>([
  "queued",
  "preparing",
  "starting",
  "running",
  "waiting",
]);
const REQUESTED_MODEL_PREFIX =
  /^Requested model [^;\n]+;\s*the provider reported running [^.\n]+\.\s*/i;

function nonEmpty(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed !== undefined && trimmed.length > 0 ? trimmed : null;
}

interface BotIdentityDisplay {
  readonly label: string | null;
  readonly role: string | null;
  readonly botId: BotId | null;
  readonly avatarPresetId: BotAvatarPresetId | null;
  readonly avatarUrl: string | null;
  readonly badgeText: string | null;
  readonly accentColor: string | null;
}

function botAvatarConfigFromSnapshot(snapshot: BotDisplaySnapshot): BotAvatarConfig {
  return {
    mode:
      snapshot.avatarPresetId !== undefined
        ? "preset"
        : snapshot.customAvatarUrl !== undefined
          ? "custom"
          : "model",
    ...(snapshot.avatarPresetId === undefined ? {} : { presetId: snapshot.avatarPresetId }),
    ...(snapshot.customAvatarUrl === undefined
      ? {}
      : isBotAvatarServerPath(snapshot.customAvatarUrl)
        ? { customAvatarPath: snapshot.customAvatarUrl }
        : { customDataUrl: snapshot.customAvatarUrl }),
    ...(snapshot.badgeText === undefined ? {} : { badgeText: snapshot.badgeText }),
    ...(snapshot.accentColor === undefined ? {} : { accentColor: snapshot.accentColor }),
  };
}

function lookupBot(
  bots: CollaborationBots | undefined,
  botId: BotId | null,
): CollaborationBotProfile | undefined {
  return bots !== undefined && botId !== null && Object.hasOwn(bots, botId)
    ? bots[botId]
    : undefined;
}

function resolveBotIdentityDisplay(input: {
  readonly botId: BotId | null;
  readonly snapshot: BotDisplaySnapshot | null;
  readonly bot: CollaborationBotProfile | undefined;
  readonly model: string | null;
  readonly driver: string | null;
}): BotIdentityDisplay | null {
  const { botId, snapshot, bot } = input;
  if (botId === null && snapshot === null && bot === undefined) return null;
  const snapshotHasAvatar =
    snapshot !== null &&
    (snapshot.avatarPresetId !== undefined || snapshot.customAvatarUrl !== undefined);
  const avatarBase = snapshotHasAvatar
    ? botAvatarConfigFromSnapshot(snapshot)
    : (bot?.avatar ??
      (snapshot !== null ? botAvatarConfigFromSnapshot(snapshot) : { mode: "model" as const }));
  const badgeText = snapshot?.badgeText ?? bot?.avatar.badgeText;
  const accentColor = snapshot?.accentColor ?? bot?.avatar.accentColor;
  const avatar: BotAvatarConfig = {
    ...avatarBase,
    ...(badgeText === undefined ? {} : { badgeText }),
    ...(accentColor === undefined ? {} : { accentColor }),
  };
  const resolution = resolveBotAvatarPreset(avatar, {
    model: input.model,
    driver: input.driver,
  });
  return {
    label: snapshot?.name ?? bot?.name ?? null,
    role: snapshot?.role ?? bot?.role ?? null,
    botId: botId ?? bot?.id ?? null,
    avatarPresetId:
      resolution.source === "preset" || resolution.source === "model" ? resolution.presetId : null,
    avatarUrl: resolution.source === "custom" ? resolution.dataUrl : null,
    badgeText: badgeText ?? null,
    accentColor: accentColor ?? null,
  };
}

export function hasCollaboratorBotIdentity(
  identity: Pick<
    CollaboratorIdentity,
    "botId" | "avatarPresetId" | "avatarUrl" | "badgeText" | "accentColor"
  >,
): boolean {
  return (
    (identity.botId ?? null) !== null ||
    (identity.avatarPresetId ?? null) !== null ||
    (identity.avatarUrl ?? null) !== null ||
    (identity.badgeText ?? null) !== null ||
    (identity.accentColor ?? null) !== null
  );
}

function identityAvatarConfig(identity: CollaboratorIdentity): BotAvatarConfig {
  const badgeText = identity.badgeText ?? undefined;
  if (identity.avatarUrl !== null && identity.avatarUrl !== undefined) {
    return {
      mode: "custom",
      ...(isBotAvatarServerPath(identity.avatarUrl)
        ? { customAvatarPath: identity.avatarUrl }
        : { customDataUrl: identity.avatarUrl }),
      ...(badgeText === undefined ? {} : { badgeText }),
    };
  }
  if (identity.avatarPresetId !== null && identity.avatarPresetId !== undefined) {
    return {
      mode: "preset",
      presetId: identity.avatarPresetId,
      ...(badgeText === undefined ? {} : { badgeText }),
    };
  }
  return { mode: "model", ...(badgeText === undefined ? {} : { badgeText }) };
}

function isoOrNull(value: DateTime.Utc | null | undefined): string | null {
  return value === null || value === undefined ? null : DateTime.formatIso(value);
}

function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const characters = Array.from(text);
  let units = 0;
  let end = 0;
  for (const character of characters) {
    if (units + character.length > maxChars - 1) break;
    units += character.length;
    end += 1;
  }
  const cut = graphemeCutIndex(characters, end);
  const prefix = characters.slice(0, cut).join("");
  return `${trimCutPrefix(prefix, characters[cut] ?? "").trimEnd()}…`;
}

function cleanCollaborationText(raw: string): string {
  const normalized = raw.replace(/\r\n?/g, "\n").trim();
  if (normalized.length === 0) return "";
  const withoutPrefix = normalized.replace(REQUESTED_MODEL_PREFIX, "").trim();
  const source = withoutPrefix.length > 0 ? withoutPrefix : normalized;
  return source
    .replace(/!?\[([^\]]+)\]\((?:[^()\s]|\([^()]*\))*\)/g, "$1")
    .split("\n")
    .map((line) =>
      line
        .replace(/^\s{0,3}#{1,6}\s+/u, "")
        .replace(/^\s*(?:[-*+]|\d+[.)])\s+/u, "")
        .replace(/[*`]+/g, "")
        .replace(/[ \t]+/g, " ")
        .trim(),
    )
    .filter((line) => /[\p{L}\p{N}]/u.test(line))
    .join("\n")
    .trim();
}

function buildTextPreview(text: string, maxLines = 3, maxChars = 320): string {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .slice(0, maxLines);
  if (lines.length === 0) return "";
  return truncateText(lines.join("\n"), maxChars);
}

function firstMeaningfulPromptLine(raw: string): string | null {
  const cleaned = cleanCollaborationText(raw);
  const line = cleaned
    .split("\n")
    .map((value) => value.trim())
    .find((value) => value.length > 0 && /[\p{L}\p{N}]/u.test(value));
  if (line === undefined) return null;
  const sentenceEnd = /^(.{1,160}?[.!?。！？])(?:\s|$)/u.exec(line);
  return sentenceEnd?.[1] ?? truncateText(line, 160);
}

function deriveGoal(
  thread: CollaborationProjectionInput["thread"],
  messages: ReadonlyArray<CollaborationMessageInput>,
): string | null {
  const title = thread.title.trim();
  if (title.length > 0) return title;
  const candidates = messages
    .map((message, index) => ({ message, index }))
    .filter(
      ({ message }) =>
        message.role === "user" &&
        message.workflowScript !== true &&
        message.text.trim().length > 0,
    );
  const authoredCandidates = candidates.filter(
    ({ message }) => message.createdBy === undefined || message.createdBy === "user",
  );
  const pool = authoredCandidates.length > 0 ? authoredCandidates : candidates;
  pool.sort(
    (left, right) =>
      DateTime.toEpochMillis(right.message.createdAt) -
        DateTime.toEpochMillis(left.message.createdAt) || right.index - left.index,
  );
  for (const { message } of pool) {
    const line = firstMeaningfulPromptLine(message.text);
    if (line !== null) return line;
  }
  return null;
}

function coordinatorStatus(runs: ReadonlyArray<OrchestrationV2Run>): OrchestrationV2TurnItemStatus {
  const active = runs.findLast((run) => ACTIVE_COORDINATOR_RUN_STATUSES.has(run.status));
  if (active !== undefined) return normalizeSubagentStatus(active.status);
  const latest = runs.reduce<OrchestrationV2Run | null>(
    (best, run) => (best === null || run.ordinal >= best.ordinal ? run : best),
    null,
  );
  return normalizeSubagentStatus(latest?.status ?? "idle");
}

function buildCoordinator(input: CollaborationViewInput): CollaborationCoordinator {
  const { thread } = input.projection;
  const status = coordinatorStatus(input.projection.runs);
  const selection = thread.modelSelection;
  const model = nonEmpty(selection.model);
  const botId = thread.botId ?? null;
  const snapshot = thread.botSnapshot ?? null;
  const driverKind = input.coordinatorDriverKind ?? null;
  const bot = resolveBotIdentityDisplay({
    botId,
    snapshot,
    bot: lookupBot(input.bots, botId),
    model,
    driver: driverKind,
  });
  return {
    id: "coordinator",
    threadId: thread.id,
    identity: {
      kind: "coordinator",
      label: bot?.label ?? mSource(msg("Coordinator")),
      role: bot?.role ?? "coordinator",
      providerInstanceId: selection.instanceId ?? thread.providerInstanceId ?? null,
      driverKind,
      model,
      effort: readSelectedEffortValue(selection),
      avatarUrl: bot?.avatarUrl ?? null,
      botId: bot?.botId ?? null,
      avatarPresetId: bot?.avatarPresetId ?? null,
      badgeText: bot?.badgeText ?? null,
      accentColor: bot?.accentColor ?? null,
      teammateId: null,
    },
    status,
    isActive: isOrchestrationV2WorkActive(status),
  };
}

type CollaborationDispatch = OrchestrationV2Subagent & {
  readonly createdAt?: DateTime.Utc;
  readonly effort?: string | null;
  readonly pendingAttention?: CollaborationAttentionKind;
  readonly rolledBack?: true;
};

/** Keep history metadata and prefer the live body's fields at the same or newer revision. */
export function mergeCollaborationDispatches(
  threadId: ThreadId,
  live: ReadonlyArray<OrchestrationV2Subagent>,
  summaries: ReadonlyArray<OrchestrationV2SubagentDispatchSummary> | null,
): ReadonlyArray<CollaborationDispatch> {
  if (summaries === null || summaries.length === 0) return live;
  const byId = new Map<NodeId, CollaborationDispatch>();
  for (const { summary, summaryKind, workflowName, ...record } of summaries) {
    byId.set(record.id, {
      ...record,
      threadId,
      providerThreadId: null,
      nativeTaskRef: null,
      prompt: summaryKind === "prompt" ? (summary ?? "") : "",
      result: summaryKind === "result" ? summary : null,
      promptOmitted: true,
      resultOmitted: true,
      ...(summaryKind === "progress" && summary !== null ? { progress: summary } : {}),
      ...(workflowName === undefined
        ? {}
        : {
            workflow: { ...(workflowName ? { name: workflowName } : {}), phases: [], agents: [] },
          }),
    });
  }
  for (const record of live) {
    const older = byId.get(record.id);
    if (older === undefined) {
      byId.set(record.id, record);
    } else if (
      DateTime.toEpochMillis(record.updatedAt) >= DateTime.toEpochMillis(older.updatedAt)
    ) {
      byId.set(record.id, {
        ...record,
        ...(older.createdAt === undefined ? {} : { createdAt: older.createdAt }),
        ...(older.rolledBack ? { rolledBack: true } : {}),
      });
    }
  }
  return [...byId.values()];
}

interface GroupedTurn {
  readonly record: CollaborationDispatch;
  readonly turnIndex: number;
  readonly dispatchKind: "new" | "resume";
}

interface SubagentGroup {
  readonly key: string;
  readonly childThreadId: ThreadId | null;
  readonly remoteChild: OrchestrationV2RemoteTaskChild | null;
  readonly turns: ReadonlyArray<GroupedTurn>;
  readonly latest: CollaborationDispatch;
}

function subagentGroupKey(subagent: OrchestrationV2Subagent): string {
  if (subagent.childThreadId !== null) return `thread:${subagent.childThreadId}`;
  if (subagent.remoteChild !== undefined) {
    return `remote:${subagent.remoteChild.environmentId}:${subagent.remoteChild.threadId}`;
  }
  return `subagent:${subagent.id}`;
}

function compareDispatches(left: CollaborationDispatch, right: CollaborationDispatch): number {
  return (
    subagentDispatchTime(left) - subagentDispatchTime(right) || left.id.localeCompare(right.id)
  );
}

function groupSubagents(
  subagents: ReadonlyArray<CollaborationDispatch>,
): ReadonlyArray<SubagentGroup> {
  const buckets = new Map<string, CollaborationDispatch[]>();
  for (const record of subagents) {
    const key = subagentGroupKey(record);
    const entries = buckets.get(key);
    if (entries === undefined) buckets.set(key, [record]);
    else entries.push(record);
  }
  return [...buckets.entries()].map(([key, entries]) => {
    const sorted = entries.sort(compareDispatches);
    const turns: GroupedTurn[] = sorted.map((record, position) => ({
      record,
      turnIndex: position + 1,
      dispatchKind: position === 0 ? "new" : "resume",
    }));
    const last = sorted.at(-1)!;
    return {
      key,
      childThreadId: last.childThreadId,
      remoteChild: last.remoteChild ?? null,
      turns,
      latest: last,
    };
  });
}

function requestKindToAttention(kind: string | undefined): CollaborationAttentionKind | null {
  if (kind === undefined || kind === "auth_refresh") return null;
  return kind === "user_input" ? "user_input" : "approval";
}

function shellAttention(
  shell: OrchestrationV2ThreadShell | null | undefined,
): CollaborationAttentionKind | null {
  if (shell === null || shell === undefined) return null;
  const request = subagentRequest(shell);
  if (request !== null) return request;
  return requestKindToAttention(shell.pendingRuntimeRequest?.kind);
}

function remoteShellOf(
  entry: RemoteSubagentShellState | undefined,
): OrchestrationV2ThreadShell | null {
  if (entry === undefined) return null;
  return "source" in entry ? entry.source : entry;
}

function remoteEntryAttention(
  entry: RemoteSubagentShellState | undefined,
): CollaborationAttentionKind | null {
  if (entry === undefined) return null;
  const shell = remoteShellOf(entry);
  const fromShell = shellAttention(shell);
  if (fromShell !== null) return fromShell;
  if ("source" in entry) {
    const pending = entry.pendingSubagentRequest;
    if (pending === "approval" || pending === "user_input") return pending;
  }
  return null;
}

function resolveEffectiveStatus(input: {
  readonly row: ThreadSubagentOverviewRow | undefined;
  readonly latestRecord: OrchestrationV2Subagent | null;
  readonly localShell: OrchestrationV2ThreadShell | null;
  readonly remoteEntry: RemoteSubagentShellState | undefined;
  readonly attention: CollaborationAttentionKind | null;
}): OrchestrationV2TurnItemStatus {
  const { row, latestRecord, localShell, remoteEntry, attention } = input;
  const reconciled =
    latestRecord === null ? null : reconcileProjectedSubagentWithShell(latestRecord, localShell);
  let status =
    row !== undefined
      ? normalizeSubagentStatus(row.status)
      : normalizeSubagentStatus(reconciled?.status ?? latestRecord?.status ?? "idle");
  if (remoteEntry !== undefined) {
    const remoteShell = remoteShellOf(remoteEntry)!;
    if (isSubagentShellActive(remoteShell)) {
      status = normalizeSubagentStatus(
        remoteShell.activityRunStatus ??
          (remoteShell.status === "queued" ? "pending" : remoteShell.status),
      );
    } else if ("source" in remoteEntry && remoteEntry.remoteWorking === true) {
      status = "running";
    } else if (attention !== null && !isOrchestrationV2WorkActive(status)) {
      status = "waiting";
    }
  }
  return status;
}

function resolveTiming(input: {
  readonly row: ThreadSubagentOverviewRow | undefined;
  readonly latestRecord: OrchestrationV2Subagent | null;
  readonly localShell: OrchestrationV2ThreadShell | null;
  readonly remoteEntry: RemoteSubagentShellState | undefined;
  readonly status: OrchestrationV2TurnItemStatus;
}): {
  readonly startedAt: string | null;
  readonly completedAt: string | null;
  readonly updatedAt: string | null;
} {
  const { row, latestRecord, localShell, remoteEntry, status } = input;
  const active = isOrchestrationV2WorkActive(status);
  const reconciled =
    latestRecord === null ? null : reconcileProjectedSubagentWithShell(latestRecord, localShell);
  let startedAt = reconciled?.startedAt ?? row?.startedAt ?? null;
  let completedAt = active ? null : (reconciled?.completedAt ?? row?.completedAt ?? null);
  let updatedAt = row?.updatedAt ?? reconciled?.updatedAt ?? latestRecord?.updatedAt ?? null;
  if (remoteEntry !== undefined) {
    const remoteShell = remoteShellOf(remoteEntry)!;
    if (
      isSubagentShellActive(remoteShell) ||
      ("source" in remoteEntry && remoteEntry.remoteWorking === true)
    ) {
      startedAt = remoteShell.activityRunStartedAt ?? remoteShell.latestRunStartedAt ?? startedAt;
      updatedAt = remoteShell.updatedAt ?? updatedAt;
      completedAt = null;
    } else {
      const remoteCompleted = remoteShell.latestRunCompletedAt ?? null;
      if (
        remoteCompleted !== null &&
        (completedAt === null ||
          DateTime.toEpochMillis(remoteCompleted) > DateTime.toEpochMillis(completedAt))
      ) {
        completedAt = remoteCompleted;
      }
      if (updatedAt === null) updatedAt = remoteShell.updatedAt ?? null;
    }
  }
  return {
    startedAt: isoOrNull(startedAt),
    completedAt: isoOrNull(completedAt),
    updatedAt: isoOrNull(updatedAt),
  };
}

function elapsedMsFor(input: {
  readonly status: OrchestrationV2TurnItemStatus;
  readonly startedAt: string | null;
  readonly completedAt: string | null;
  readonly updatedAt: string | null;
  readonly nowMs: number;
}): number | null {
  const elapsed = deriveSubagentElapsedMs(
    { status: input.status, startedAt: input.startedAt, completedAt: input.completedAt },
    input.nowMs,
  );
  if (elapsed !== null) return elapsed;
  if (
    input.startedAt !== null &&
    input.updatedAt !== null &&
    !isOrchestrationV2WorkActive(input.status)
  ) {
    const start = Date.parse(input.startedAt);
    const end = Date.parse(input.updatedAt);
    if (Number.isFinite(start) && Number.isFinite(end)) return Math.max(0, end - start);
  }
  return null;
}

function resolveMemberLabel(input: {
  readonly record: OrchestrationV2Subagent | null;
  readonly shell: OrchestrationV2ThreadShell | null;
  readonly row: ThreadSubagentOverviewRow | undefined;
}): string {
  const workflowName = nonEmpty(input.row?.workflowGroup?.workflow.workflowName);
  const shellTitle = nonEmpty(input.shell?.title);
  const recordTitle = nonEmpty(input.record?.title);
  const prompt = input.record?.prompt ?? "";
  const raw =
    workflowName ??
    shellTitle ??
    recordTitle ??
    (prompt.trim().length > 0 ? promptTitle(prompt) : null) ??
    "Subagent";
  return formatSubagentDisplayTitle(raw);
}

function resolveMemberSelection(input: {
  readonly record: OrchestrationV2Subagent | null;
  readonly shell: OrchestrationV2ThreadShell | null;
}): ModelSelection | null {
  const { record, shell } = input;
  if (record === null) return shell?.modelSelection ?? null;
  if (record.origin === "app_owned") return shell?.modelSelection ?? record.modelSelection ?? null;
  return record.modelSelection ?? shell?.modelSelection ?? null;
}

function buildSubagentIdentity(input: {
  readonly record: CollaborationDispatch | null;
  readonly shell: OrchestrationV2ThreadShell | null;
  readonly row: ThreadSubagentOverviewRow | undefined;
  readonly selectionShell?: OrchestrationV2ThreadShell | null;
  readonly bots?: CollaborationBots | undefined;
}): CollaboratorIdentity {
  const { record, shell, row } = input;
  const selectionShell = input.selectionShell === undefined ? shell : input.selectionShell;
  const selection = resolveMemberSelection({ record, shell: selectionShell });
  const model =
    nonEmpty(record?.executedModel) ??
    nonEmpty(record?.model) ??
    nonEmpty(selection?.model) ??
    null;
  const effort = record?.effort ?? readSelectedEffortValue(selection ?? undefined);
  const driverKind = record?.driver ?? null;
  const botId = record?.botId ?? shell?.botId ?? null;
  const snapshot = record?.botSnapshot ?? shell?.botSnapshot ?? null;
  const bot = resolveBotIdentityDisplay({
    botId,
    snapshot,
    bot: lookupBot(input.bots, botId),
    model,
    driver: driverKind,
  });
  return {
    kind: "subagent",
    label: bot?.label ?? resolveMemberLabel({ record, shell, row }),
    role: bot?.role ?? nonEmpty(record?.specialty) ?? "subagent",
    providerInstanceId:
      selection?.instanceId ??
      record?.providerInstanceId ??
      shell?.providerInstanceId ??
      selectionShell?.providerInstanceId ??
      null,
    driverKind,
    model,
    effort,
    avatarUrl: bot?.avatarUrl ?? null,
    botId: bot?.botId ?? null,
    avatarPresetId: bot?.avatarPresetId ?? null,
    badgeText: bot?.badgeText ?? null,
    accentColor: bot?.accentColor ?? null,
    teammateId: null,
  };
}

function turnModelAndEffort(input: {
  readonly record: CollaborationDispatch;
  readonly selectionShell: OrchestrationV2ThreadShell | null;
  readonly fallbackIdentity: CollaboratorIdentity;
}): {
  readonly model: string | null;
  readonly effort: string | null;
  readonly providerInstanceId: ProviderInstanceId | null;
  readonly driverKind: ProviderDriverKind | null;
} {
  const selection = input.record.modelSelection ?? input.selectionShell?.modelSelection ?? null;
  const model =
    nonEmpty(input.record.executedModel) ??
    nonEmpty(input.record.model) ??
    nonEmpty(selection?.model) ??
    input.fallbackIdentity.model;
  const effort =
    input.record.effort ??
    readSelectedEffortValue(selection ?? undefined) ??
    input.fallbackIdentity.effort;
  return {
    model,
    effort,
    providerInstanceId:
      selection?.instanceId ??
      input.record.providerInstanceId ??
      input.fallbackIdentity.providerInstanceId,
    driverKind: input.record.driver ?? input.fallbackIdentity.driverKind,
  };
}

function shellSelectionValue(shell: OrchestrationV2ThreadShell | null): ModelSelection | null {
  return shell?.modelSelection ?? null;
}

function resolveMemberTurns(input: {
  readonly group: SubagentGroup;
  readonly shell: OrchestrationV2ThreadShell | null;
  readonly latestRecord: OrchestrationV2Subagent | null;
  readonly latestStatus: OrchestrationV2TurnItemStatus;
}): ReadonlyArray<CollaborationMemberTurn> {
  return input.group.turns.map((turn) => {
    const { record } = turn;
    const selection =
      record.modelSelection ??
      (input.latestRecord !== null && record.id === input.latestRecord.id
        ? shellSelectionValue(input.shell)
        : null);
    return {
      subagentId: record.id,
      runId: record.runId,
      turnIndex: turn.turnIndex,
      dispatchKind: turn.dispatchKind,
      status:
        input.latestRecord !== null && record.id === input.latestRecord.id
          ? input.latestStatus
          : normalizeSubagentStatus(record.status),
      prompt: record.prompt,
      model:
        nonEmpty(record.executedModel) ??
        nonEmpty(record.model) ??
        nonEmpty(selection?.model) ??
        null,
      effort: record.effort ?? readSelectedEffortValue(selection ?? undefined),
      startedAt: isoOrNull(record.startedAt),
      completedAt: isoOrNull(record.completedAt),
      updatedAt: isoOrNull(record.updatedAt),
    };
  });
}

function canResumeIdle(input: {
  readonly currentThreadId: ThreadId;
  readonly childThreadId: ThreadId | null;
  readonly remoteChild: OrchestrationV2RemoteTaskChild | null;
  readonly group: SubagentGroup | undefined;
  readonly shell: OrchestrationV2ThreadShell | null;
  readonly status: OrchestrationV2TurnItemStatus;
  readonly attention: CollaborationAttentionKind | null;
  readonly hidden: boolean;
}): boolean {
  const { currentThreadId, childThreadId, remoteChild, group, shell, status, attention, hidden } =
    input;
  if (childThreadId === null || shell === null || hidden || remoteChild !== null) return false;
  if (group === undefined) return false;
  if (isOrchestrationV2WorkActive(status) || attention !== null) return false;
  if (shell.archivedAt !== null || shell.deletedAt !== null) return false;
  if (
    shell.lineage.parentThreadId !== currentThreadId ||
    shell.lineage.relationshipToParent !== "subagent"
  ) {
    return false;
  }
  if (shell.lineage.workflowStep === true || shell.workflowRun != null) return false;
  if (isProviderNativeSubagentThread(shell)) return false;
  if (shell.handoff?.state === "departing" || shell.handoff?.state === "departed") return false;
  const originalTaskId = shell.forkedFrom?.type === "node" ? shell.forkedFrom.nodeId : null;
  if (originalTaskId === null) return false;
  const hasAppOwnedProvenance = group.turns.some(
    (turn) =>
      turn.record.id === originalTaskId &&
      turn.record.origin === "app_owned" &&
      turn.record.childThreadId === childThreadId &&
      turn.record.workflow === undefined,
  );
  if (!hasAppOwnedProvenance) return false;
  if (shell.pendingRuntimeRequest !== null) return false;
  if (shell.activeRunId !== null) return false;
  if (shell.limitRecovery?.autoResume === true) return false;
  if (isSubagentShellActive(shell)) return false;
  return !isSubagentShellBusyOrWaiting(shell);
}

interface CollaborationState {
  readonly coordinator: CollaborationCoordinator;
  readonly goal: string | null;
  readonly members: ReadonlyArray<CollaborationMember>;
  readonly memberByKey: ReadonlyMap<string, CollaborationMember>;
  readonly groups: ReadonlyArray<SubagentGroup>;
  readonly localShellByKey: ReadonlyMap<string, OrchestrationV2ThreadShell | null>;
  readonly parentNodeIdByKey: ReadonlyMap<string, NodeId | null>;
  readonly explicitParentKeyByKey: ReadonlyMap<string, string>;
  readonly workflowNestedKeys: ReadonlySet<string>;
}

function workflowGroupMembers(
  group: NonNullable<ThreadSubagentOverviewRow["workflowGroup"]>,
): ReadonlyArray<RuntimeSubagent> {
  return [...group.phases.flatMap((phase) => phase.members), ...group.unphasedMembers];
}

function buildCollaborationState(input: CollaborationViewInput): CollaborationState {
  const {
    projection,
    shells,
    remoteShellsByKey,
    archivedByItemKey,
    isThreadHidden,
    reopenedRemoteTaskIds,
    resolve,
    nowMs,
  } = input;
  const { thread } = projection;
  const coordinator = buildCoordinator(input);
  const goal = deriveGoal(thread, projection.messages);
  const overview =
    input.precomputedOverview ??
    deriveThreadSubagentsOverview({
      currentThreadId: thread.id,
      projection: { runs: projection.runs, subagents: projection.subagents },
      shells: shells ?? [],
      reopenedRemoteTaskIds,
      isThreadHidden,
      ...(resolve === undefined ? {} : { resolve }),
    });
  const shellsById =
    input.precomputedShellsById ??
    (() => {
      const byId = new Map<ThreadId, OrchestrationV2ThreadShell>();
      for (const shell of shells ?? []) {
        if (!byId.has(shell.id)) byId.set(shell.id, shell);
      }
      return byId;
    })();
  const partitioned =
    input.precomputedPartitioned ??
    partitionThreadSubagentsOverview({
      overview,
      archivedByItemKey,
      shellsById,
      remoteShellsByKey,
    });
  const archivedKeys = new Set(partitioned.archivedRows.map((row) => row.key));
  const rowByKey = new Map<string, ThreadSubagentOverviewRow>();
  for (const row of overview.rows) {
    if (!rowByKey.has(row.key)) rowByKey.set(row.key, row);
  }
  const { eligible } = partitionProjectionSubagents(projection);
  const groups = groupSubagents(eligible).filter(
    (group) => group.childThreadId === null || isThreadHidden?.(group.childThreadId) !== true,
  );
  const members: CollaborationMember[] = [];
  const memberIndexByKey = new Map<string, number>();
  const localShellByKey = new Map<string, OrchestrationV2ThreadShell | null>();
  const parentNodeIdByKey = new Map<string, NodeId | null>();
  const explicitParentKeyByKey = new Map<string, string>();
  const workflowNestedKeys = new Set<string>();
  const appendMember = (member: CollaborationMember) => {
    memberIndexByKey.set(member.key, members.length);
    members.push(member);
  };

  const buildMember = (params: {
    readonly group?: SubagentGroup | undefined;
    readonly row?: ThreadSubagentOverviewRow | undefined;
  }): CollaborationMember => {
    const { group, row } = params;
    const key = group?.key ?? row!.key;
    const childThreadId = group?.childThreadId ?? row?.childThreadId ?? null;
    const remoteEntry = remoteShellsByKey?.get(key);
    const localShell =
      childThreadId !== null ? (shellsById.get(childThreadId) ?? row?.childShell ?? null) : null;
    const remoteShell = remoteShellOf(remoteEntry);
    const effectiveShell = localShell ?? remoteShell;
    const recordFromRow = row?.rawSubagent ?? null;
    const latestRecord =
      group === undefined
        ? null
        : (group.turns.find((turn) => turn.record.id === recordFromRow?.id)?.record ??
          group.latest);
    const reconciledLatest =
      latestRecord === null
        ? null
        : localShell !== null
          ? reconcileProjectedSubagentWithShell(latestRecord, localShell)
          : latestRecord;
    const remoteChild =
      latestRecord?.remoteChild ??
      group?.remoteChild ??
      row?.rawSubagent?.remoteChild ??
      row?.subagent?.remoteChild ??
      null;
    const attention =
      (remoteEntry !== undefined
        ? remoteEntryAttention(remoteEntry)
        : shellAttention(localShell)) ??
      (remoteEntry === undefined && localShell === null
        ? (latestRecord?.pendingAttention ?? null)
        : null);
    const status = resolveEffectiveStatus({
      row,
      latestRecord,
      localShell,
      remoteEntry,
      attention,
    });
    const timing = resolveTiming({
      row,
      latestRecord,
      localShell,
      remoteEntry,
      status,
    });
    const identity = buildSubagentIdentity({
      record: latestRecord,
      shell: effectiveShell,
      row,
      bots: input.bots,
    });
    const elapsedMs = elapsedMsFor({
      status,
      startedAt: timing.startedAt,
      completedAt: timing.completedAt,
      updatedAt: timing.updatedAt,
      nowMs,
    });
    let preview: string | null;
    if (reconciledLatest !== null) {
      preview = subagentCardPreview({
        status,
        result: reconciledLatest.result,
        progress: reconciledLatest.progress,
      });
    } else {
      const latestMessage = effectiveShell?.latestVisibleMessage ?? null;
      const rawMessage = latestMessage?.role === "assistant" ? latestMessage.text : null;
      const cleaned = rawMessage !== null ? cleanCollaborationText(rawMessage) : "";
      preview = buildTextPreview(cleaned, 1, 280) || null;
    }
    const turns =
      group !== undefined
        ? resolveMemberTurns({ group, shell: localShell, latestRecord, latestStatus: status })
        : [];
    const parentThreadId =
      localShell?.lineage.parentThreadId ??
      row?.parentThreadId ??
      (group !== undefined ? thread.id : null);
    const branch = localShell?.branch ?? remoteShell?.branch ?? null;
    const archived = archivedKeys.has(key);
    const hidden = childThreadId !== null && isThreadHidden?.(childThreadId) === true;
    return {
      key,
      identity,
      childThreadId,
      remoteChild,
      parentThreadId,
      subagentId: latestRecord?.id ?? null,
      subagentIds: group?.turns.map((turn) => turn.record.id) ?? [],
      turnCount: group === undefined ? 1 : group.turns.length,
      turns,
      latest: {
        subagentId: latestRecord?.id ?? null,
        status,
        progress: reconciledLatest?.progress ?? null,
        result: reconciledLatest?.result ?? null,
        error: status === "failed" ? (reconciledLatest?.result ?? null) : null,
        preview,
        startedAt: timing.startedAt,
        completedAt: timing.completedAt,
        updatedAt: timing.updatedAt,
        elapsedMs,
      },
      status,
      isActive: isOrchestrationV2WorkActive(status),
      needsAttention: attention !== null,
      attention,
      archived,
      isResumableIdle: canResumeIdle({
        currentThreadId: thread.id,
        childThreadId,
        remoteChild,
        group,
        shell: localShell,
        status,
        attention,
        hidden,
      }),
      branch,
      model: identity.model,
      effort: identity.effort,
    };
  };

  for (const group of groups) {
    const row = rowByKey.get(group.key);
    const member = buildMember({ group, row });
    appendMember(member);
    localShellByKey.set(
      member.key,
      member.childThreadId === null
        ? null
        : (shellsById.get(member.childThreadId) ?? row?.childShell ?? null),
    );
    const latestRecord =
      row?.rawSubagent !== null &&
      row?.rawSubagent !== undefined &&
      group.turns.some((turn) => turn.record.id === row.rawSubagent!.id)
        ? row.rawSubagent
        : group.latest;
    parentNodeIdByKey.set(member.key, latestRecord?.parentNodeId ?? null);
  }
  for (const row of overview.rows) {
    if (memberIndexByKey.has(row.key)) continue;
    const member = buildMember({ row });
    appendMember(member);
    localShellByKey.set(member.key, row.childShell ?? null);
    parentNodeIdByKey.set(member.key, row.rawSubagent?.parentNodeId ?? null);
  }
  for (const row of overview.rows) {
    if (row.workflowGroup === null || archivedKeys.has(row.key)) continue;
    for (const member of workflowGroupMembers(row.workflowGroup)) {
      const key =
        member.childThreadId !== null ? `thread:${member.childThreadId}` : `subagent:${member.id}`;
      const childThreadId =
        member.childThreadId === null ? null : (member.childThreadId as ThreadId);
      const localShell = childThreadId === null ? null : (shellsById.get(childThreadId) ?? null);
      const attention = shellAttention(localShell);
      const rawStatus = normalizeSubagentStatus(member.status);
      const status =
        localShell !== null &&
        isSubagentShellActive(localShell) &&
        !isOrchestrationV2WorkActive(rawStatus)
          ? normalizeSubagentStatus(
              localShell.activityRunStatus ??
                (localShell.status === "queued" ? "pending" : localShell.status),
            )
          : rawStatus;
      const startedAt = member.startedAt;
      const completedAt = isOrchestrationV2WorkActive(status) ? null : member.completedAt;
      const updatedAt = member.updatedAt;
      const elapsedMs = elapsedMsFor({ status, startedAt, completedAt, updatedAt, nowMs });
      const providerInstanceId =
        localShell?.providerInstanceId ??
        row.rawSubagent?.providerInstanceId ??
        coordinator.identity.providerInstanceId;
      const model = nonEmpty(member.model) ?? nonEmpty(localShell?.modelSelection.model) ?? null;
      const effort =
        nonEmpty(member.effort) ?? readSelectedEffortValue(localShell?.modelSelection) ?? null;
      const driverKind = row.rawSubagent?.driver ?? null;
      const workflowBotId = row.rawSubagent?.botId ?? localShell?.botId ?? null;
      const workflowSnapshot = row.rawSubagent?.botSnapshot ?? localShell?.botSnapshot ?? null;
      const workflowBot = resolveBotIdentityDisplay({
        botId: workflowBotId,
        snapshot: workflowSnapshot,
        bot: lookupBot(input.bots, workflowBotId),
        model,
        driver: driverKind,
      });
      const identity: CollaboratorIdentity = {
        kind: "subagent",
        label: workflowBot?.label ?? formatSubagentDisplayTitle(member.title),
        role: workflowBot?.role ?? nonEmpty(member.role) ?? "subagent",
        providerInstanceId,
        driverKind,
        model,
        effort,
        avatarUrl: workflowBot?.avatarUrl ?? null,
        botId: workflowBot?.botId ?? null,
        avatarPresetId: workflowBot?.avatarPresetId ?? null,
        badgeText: workflowBot?.badgeText ?? null,
        accentColor: workflowBot?.accentColor ?? null,
        teammateId: null,
      };
      const subagentId = member.id as NodeId;
      const workflowMember: CollaborationMember = {
        key,
        identity,
        childThreadId,
        remoteChild: null,
        parentThreadId: row.childThreadId ?? thread.id,
        subagentId,
        subagentIds: [],
        turnCount: 1,
        turns: [],
        latest: {
          subagentId,
          status,
          progress: member.progress,
          result: member.result,
          error: status === "failed" ? (member.error ?? member.result) : null,
          preview: subagentCardPreview({
            status,
            result: member.result,
            progress: member.progress,
          }),
          startedAt,
          completedAt,
          updatedAt,
          elapsedMs,
        },
        status,
        isActive: isOrchestrationV2WorkActive(status),
        needsAttention: attention !== null,
        attention,
        archived: false,
        isResumableIdle: false,
        branch: localShell?.branch ?? null,
        model,
        effort,
      };
      const existingIndex = memberIndexByKey.get(key);
      if (existingIndex !== undefined) {
        const existing = members[existingIndex];
        if (existing !== undefined && existing.subagentId === null && existing.turns.length === 0) {
          members[existingIndex] = workflowMember;
          localShellByKey.set(key, localShell);
          parentNodeIdByKey.set(key, null);
        }
      } else {
        appendMember(workflowMember);
        localShellByKey.set(key, localShell);
        parentNodeIdByKey.set(key, null);
      }
      if (key !== row.key) {
        explicitParentKeyByKey.set(key, row.key);
        workflowNestedKeys.add(key);
      }
    }
  }
  for (const rows of partitioned.visibleWorkflowMemberDescendants.values()) {
    for (const descendantRow of rows) {
      workflowNestedKeys.add(descendantRow.key);
      if (memberIndexByKey.has(descendantRow.key)) continue;
      const member = buildMember({ row: descendantRow });
      appendMember(member);
      localShellByKey.set(member.key, descendantRow.childShell ?? null);
      parentNodeIdByKey.set(member.key, descendantRow.rawSubagent?.parentNodeId ?? null);
    }
  }
  const badgeEntries = [
    { id: COORDINATOR_NODE_ID, identity: coordinator.identity },
    ...members.map((member) => ({ id: member.key, identity: member.identity })),
  ].filter(({ identity }) => hasCollaboratorBotIdentity(identity));
  const badgeById = new Map(
    resolveBotAutoBadges(
      badgeEntries.map(({ id, identity }) => ({
        id,
        avatar: identityAvatarConfig(identity),
        badgeText: identity.badgeText ?? null,
        model: identity.model,
        driver: identity.driverKind,
      })),
    )
      .filter((entry) => entry.badgeText !== null)
      .map((entry) => [entry.id, entry.badgeText] as const),
  );
  const resolvedCoordinator = badgeById.has(COORDINATOR_NODE_ID)
    ? {
        ...coordinator,
        identity: {
          ...coordinator.identity,
          badgeText: badgeById.get(COORDINATOR_NODE_ID) ?? null,
        },
      }
    : coordinator;
  const resolvedMembers =
    badgeById.size === 0
      ? members
      : members.map((member) => {
          if (!badgeById.has(member.key)) return member;
          return {
            ...member,
            identity: {
              ...member.identity,
              badgeText: badgeById.get(member.key) ?? null,
            },
          };
        });
  return {
    coordinator: resolvedCoordinator,
    goal,
    members: resolvedMembers,
    memberByKey: new Map(resolvedMembers.map((member) => [member.key, member])),
    groups,
    localShellByKey,
    parentNodeIdByKey,
    explicitParentKeyByKey,
    workflowNestedKeys,
  };
}

function memberSortTime(member: CollaborationMember): number {
  const value = member.latest.updatedAt ?? member.latest.startedAt;
  if (value === null) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function sortMembers(
  members: ReadonlyArray<CollaborationMember>,
): ReadonlyArray<CollaborationMember> {
  return [...members].sort(
    (left, right) =>
      memberSortTime(right) - memberSortTime(left) || left.key.localeCompare(right.key),
  );
}

export function deriveCollaborationOverview(input: CollaborationViewInput): CollaborationOverview {
  const state = buildCollaborationState(input);
  const topLevelMembers = state.members.filter(
    (member) => !state.workflowNestedKeys.has(member.key),
  );
  const visible = topLevelMembers.filter((member) => !member.archived);
  const archived = sortMembers(topLevelMembers.filter((member) => member.archived));
  const needsAttention: CollaborationMember[] = [];
  const working: CollaborationMember[] = [];
  const idle: CollaborationMember[] = [];
  const settled: CollaborationMember[] = [];
  for (const member of visible) {
    if (member.needsAttention) needsAttention.push(member);
    else if (member.isActive) working.push(member);
    else if (member.isResumableIdle) idle.push(member);
    else settled.push(member);
  }
  const sortedBuckets = {
    needsAttention: sortMembers(needsAttention),
    working: sortMembers(working),
    idle: sortMembers(idle),
    settled: sortMembers(settled),
  };
  const failed = sortedBuckets.settled.filter((member) => member.status === "failed").length;
  const completed = sortedBuckets.settled.length - failed;
  return {
    goal: state.goal,
    coordinator: state.coordinator,
    buckets: sortedBuckets,
    archived,
    counts: {
      needsAttention: sortedBuckets.needsAttention.length,
      working: sortedBuckets.working.length,
      idle: sortedBuckets.idle.length,
      completed,
      failed,
      total: visible.length,
      archived: archived.length,
    },
  };
}

function runStartIso(run: OrchestrationV2Run | null): string | null {
  if (run === null) return null;
  return isoOrNull(run.startedAt ?? run.requestedAt);
}

function runStartMs(run: OrchestrationV2Run): number {
  return DateTime.toEpochMillis(run.startedAt ?? run.requestedAt);
}

function resolveRunForRecord(
  record: CollaborationDispatch,
  runsById: ReadonlyMap<RunId, OrchestrationV2Run>,
  sortedRuns: ReadonlyArray<OrchestrationV2Run>,
): OrchestrationV2Run | null {
  if (record.runId !== null) {
    return runsById.get(record.runId) ?? null;
  }
  const recordMs = subagentDispatchTime(record);
  let candidate: OrchestrationV2Run | null = null;
  for (const run of sortedRuns) {
    if (runStartMs(run) > recordMs) continue;
    if (candidate === null || run.ordinal > candidate.ordinal) candidate = run;
  }
  return candidate;
}

function resolveTurnCoordinatorIdentity(input: {
  readonly base: CollaboratorIdentity;
  readonly record: OrchestrationV2Subagent;
  readonly run: OrchestrationV2Run | null;
  readonly runsById: ReadonlyMap<RunId, OrchestrationV2Run>;
}): CollaboratorIdentity {
  const runSnapshot =
    input.record.runId === null
      ? null
      : (input.runsById.get(input.record.runId)?.botSnapshot ?? null);
  const snapshot = input.record.coordinatorBotSnapshot ?? runSnapshot;
  if (snapshot === null) {
    const hadBotIdentity = hasCollaboratorBotIdentity(input.base);
    return {
      ...input.base,
      label: hadBotIdentity ? mSource(msg("Coordinator")) : input.base.label,
      role: hadBotIdentity ? "coordinator" : input.base.role,
      avatarUrl: null,
      botId: null,
      avatarPresetId: null,
      badgeText: null,
      accentColor: null,
    };
  }
  const display = resolveBotIdentityDisplay({
    botId: null,
    snapshot,
    bot: undefined,
    model: input.base.model,
    driver: input.base.driverKind,
  });
  if (display === null) return input.base;
  return {
    ...input.base,
    label: display.label ?? input.base.label,
    role: display.role ?? input.base.role,
    avatarUrl: display.avatarUrl,
    botId: input.run?.botId ?? null,
    avatarPresetId: display.avatarPresetId,
    badgeText: display.badgeText,
    accentColor: display.accentColor,
  };
}

function reportStatusFor(input: {
  readonly status: OrchestrationV2TurnItemStatus;
  readonly attention: CollaborationAttentionKind | null;
}): CollaborationReportStatus {
  if (input.attention !== null) return "needs_attention";
  if (isOrchestrationV2WorkActive(input.status)) return "working";
  if (input.status === "failed") return "failed";
  if (input.status === "cancelled" || input.status === "interrupted") return "cancelled";
  return "completed";
}

export function deriveCollaborationFeed(
  input: CollaborationViewInput,
): ReadonlyArray<CollaborationFeedTurn> {
  const state = buildCollaborationState(input);
  const coordinator = state.coordinator;
  const runsById = new Map(input.projection.runs.map((run) => [run.id, run]));
  const sortedRuns = [...input.projection.runs].sort((left, right) => left.ordinal - right.ordinal);
  const turnBuckets = new Map<
    string,
    {
      readonly run: OrchestrationV2Run | null;
      readonly runId: RunId | null;
      readonly items: CollaborationFeedItem[];
    }
  >();

  for (const group of state.groups) {
    const member = state.memberByKey.get(group.key);
    if (member === undefined || member.archived) continue;
    const localShell = state.localShellByKey.get(group.key) ?? null;
    const representativeId = member.subagentId;
    for (const turn of group.turns) {
      const { record } = turn;
      const run = resolveRunForRecord(record, runsById, sortedRuns);
      const resolvedRunId = run?.id ?? record.runId;
      const groupKey = resolvedRunId === null ? "unassigned" : `run:${resolvedRunId}`;
      const bucket =
        turnBuckets.get(groupKey) ??
        (() => {
          const created = {
            run,
            runId: resolvedRunId,
            items: [] as CollaborationFeedItem[],
          };
          turnBuckets.set(groupKey, created);
          return created;
        })();
      const isRepresentative = representativeId !== null && record.id === representativeId;
      const recordStatus = normalizeSubagentStatus(record.status);
      const effectiveStatus = isRepresentative ? member.status : recordStatus;
      const attention = isRepresentative ? member.attention : null;
      const modelFields = turnModelAndEffort({
        record,
        selectionShell: isRepresentative ? localShell : null,
        fallbackIdentity: member.identity,
      });
      const turnIdentity: CollaboratorIdentity = {
        ...member.identity,
        model: modelFields.model,
        effort: modelFields.effort,
        providerInstanceId: modelFields.providerInstanceId,
        driverKind: modelFields.driverKind,
      };
      const turnCoordinatorIdentity = resolveTurnCoordinatorIdentity({
        base: coordinator.identity,
        record,
        run,
        runsById,
      });
      const directiveTimestamp = DateTime.formatIso(
        record.startedAt ?? record.createdAt ?? record.updatedAt,
      );
      const cleanedPrompt = cleanCollaborationText(record.prompt);
      const directivePreview =
        buildTextPreview(cleanedPrompt, 3) || cleanCollaborationText(nonEmpty(record.title) ?? "");
      const remoteChild = record.remoteChild ?? member.remoteChild ?? null;
      const directive: CollaborationFeedDirectiveItem = {
        id: `directive:${record.id}`,
        kind: "directive",
        turnOrdinal: run?.ordinal ?? null,
        runId: resolvedRunId,
        subagentId: record.id,
        childThreadId: record.childThreadId,
        memberTurnIndex: turn.turnIndex,
        dispatchKind: turn.dispatchKind,
        from: turnCoordinatorIdentity,
        to: turnIdentity,
        model: modelFields.model,
        effort: modelFields.effort,
        remoteChild,
        preview: directivePreview,
        fullText: record.prompt,
        isCompacted: record.promptOmitted === true,
        timestamp: directiveTimestamp,
      };
      bucket.items.push(directive);

      const latest = isRepresentative ? member.latest : null;
      const timing =
        latest !== null
          ? {
              startedAt: latest.startedAt,
              completedAt: latest.completedAt,
              updatedAt: latest.updatedAt,
              progress: latest.progress,
              result: latest.result,
              elapsedMs: latest.elapsedMs,
            }
          : {
              startedAt: isoOrNull(record.startedAt),
              completedAt: isOrchestrationV2WorkActive(recordStatus)
                ? null
                : isoOrNull(record.completedAt),
              updatedAt: isoOrNull(record.updatedAt),
              progress: record.progress ?? null,
              result: record.result ?? null,
              elapsedMs: elapsedMsFor({
                status: recordStatus,
                startedAt: isoOrNull(record.startedAt),
                completedAt: isOrchestrationV2WorkActive(recordStatus)
                  ? null
                  : isoOrNull(record.completedAt),
                updatedAt: isoOrNull(record.updatedAt),
                nowMs: input.nowMs,
              }),
            };
      const reportStatus = reportStatusFor({ status: effectiveStatus, attention });
      const reportActive = reportStatus === "working" || reportStatus === "needs_attention";
      const rawProgress = timing.progress;
      const cleanedProgress = rawProgress !== null ? cleanCollaborationText(rawProgress) : "";
      const rawDetail = timing.result ?? rawProgress ?? "";
      const cleanedDetail = rawDetail.length > 0 ? cleanCollaborationText(rawDetail) : "";
      const reportPreview = reportActive
        ? buildTextPreview(cleanedProgress || cleanedDetail, 3) || null
        : buildTextPreview(cleanedDetail, 3) || null;
      const reportTimestamp = reportActive
        ? (timing.updatedAt ?? timing.startedAt ?? directiveTimestamp)
        : (timing.completedAt ?? timing.updatedAt ?? timing.startedAt ?? directiveTimestamp);
      const report: CollaborationFeedReportItem = {
        id: `report:${record.id}`,
        kind: "report",
        turnOrdinal: run?.ordinal ?? null,
        runId: resolvedRunId,
        subagentId: record.id,
        childThreadId: record.childThreadId,
        memberTurnIndex: turn.turnIndex,
        from: turnIdentity,
        to: turnCoordinatorIdentity,
        status: reportStatus,
        progress: reportActive ? cleanedProgress || null : null,
        remoteChild,
        preview: reportPreview || null,
        fullText: reportActive ? null : rawDetail.length > 0 ? rawDetail : null,
        isCompacted: record.resultOmitted === true,
        elapsedMs: timing.elapsedMs,
        timestamp: reportTimestamp,
      };
      bucket.items.push(report);
    }
  }

  const drafts: Array<{
    readonly run: OrchestrationV2Run | null;
    readonly turn: CollaborationFeedTurn;
  }> = [];
  for (const [key, bucket] of turnBuckets) {
    if (bucket.items.length === 0) continue;
    const items = [...bucket.items].sort(
      (left, right) =>
        Date.parse(left.timestamp) - Date.parse(right.timestamp) ||
        (left.kind === right.kind ? 0 : left.kind === "directive" ? -1 : 1) ||
        left.memberTurnIndex - right.memberTurnIndex ||
        left.id.localeCompare(right.id),
    );
    const startedAt =
      runStartIso(bucket.run) ??
      items.reduce<string | null>(
        (earliest, item) =>
          earliest === null || Date.parse(item.timestamp) < Date.parse(earliest)
            ? item.timestamp
            : earliest,
        null,
      );
    drafts.push({
      run: bucket.run,
      turn: {
        id: `turn:${key}`,
        turnOrdinal: bucket.run?.ordinal ?? null,
        runId: bucket.runId,
        startedAt,
        dispatchCount: items.filter((item) => item.kind === "directive").length,
        items,
      },
    });
  }
  const hasMissingRuns = drafts.some(({ run, turn }) => run === null && turn.runId !== null);
  drafts.sort((left, right) => {
    const leftOrdinal = left.run?.ordinal ?? null;
    const rightOrdinal = right.run?.ordinal ?? null;
    if (
      !hasMissingRuns &&
      leftOrdinal !== null &&
      rightOrdinal !== null &&
      leftOrdinal !== rightOrdinal
    ) {
      return leftOrdinal - rightOrdinal;
    }
    if ((left.turn.runId === null) !== (right.turn.runId === null)) {
      return left.turn.runId === null ? 1 : -1;
    }
    return (
      (left.turn.startedAt === null ? 0 : Date.parse(left.turn.startedAt)) -
        (right.turn.startedAt === null ? 0 : Date.parse(right.turn.startedAt)) ||
      left.turn.id.localeCompare(right.turn.id)
    );
  });
  // Runs without dispatches are omitted from Feed, so raw run ordinals jump; number the visible
  // turns 1..N instead while keeping runId.
  let nextOrdinal = 1;
  return drafts.map(({ turn }) => {
    const turnOrdinal = turn.runId === null ? null : nextOrdinal++;
    return {
      ...turn,
      turnOrdinal,
      items: turn.items.map((item): CollaborationFeedItem => ({ ...item, turnOrdinal })),
    };
  });
}

export function filterCollaborationFeed(
  turns: ReadonlyArray<CollaborationFeedTurn>,
  filter: CollaborationFeedFilter,
): ReadonlyArray<CollaborationFeedTurn> {
  if (filter === "all") return turns;
  const activeOrError = new Set<string>();
  for (const turn of turns) {
    for (const item of turn.items) {
      if (
        item.kind === "report" &&
        (item.status === "working" || item.status === "needs_attention" || item.status === "failed")
      ) {
        activeOrError.add(item.subagentId);
      }
    }
  }
  const filtered: CollaborationFeedTurn[] = [];
  for (const turn of turns) {
    const items = turn.items.filter((item) => activeOrError.has(item.subagentId));
    if (items.length === 0) continue;
    filtered.push({
      ...turn,
      items,
      dispatchCount: items.filter((item) => item.kind === "directive").length,
    });
  }
  return filtered;
}

function isFlowEdgeActive(status: OrchestrationV2TurnItemStatus): boolean {
  return status === "running" || status === "waiting";
}

function flowIdentity(identity: CollaboratorIdentity): CollaborationFlowIdentity {
  return { ...identity, isBot: hasCollaboratorBotIdentity(identity) };
}

function buildFlowTimeline(
  state: CollaborationState,
  memberNodes: ReadonlyArray<CollaborationFlowNode>,
  parentOf: ReadonlyMap<string, string>,
  subagentAlias: ReadonlyMap<string, string>,
  input: CollaborationViewInput,
): CollaborationFlowTimeline {
  const entries = state.groups.flatMap((group) => {
    const member = state.memberByKey.get(group.key);
    return member === undefined || member.archived
      ? []
      : group.turns.map((turn) => ({ turn, member }));
  });
  const dispatchTimeByWorker = new Map<string, string>();
  const dispatchTimes = new Map<NodeId, number>();
  const dispatches = entries.map(({ turn, member }): CollaborationFlowDispatch => {
    const { record } = turn;
    const isLatest = record.id === member.subagentId;
    const status = isLatest ? member.status : normalizeSubagentStatus(record.status);
    const startedAt = isLatest ? member.latest.startedAt : isoOrNull(record.startedAt);
    const completedAt = isLatest ? member.latest.completedAt : isoOrNull(record.completedAt);
    const updatedAt = isLatest ? member.latest.updatedAt : isoOrNull(record.updatedAt);
    const fromNode = subagentAlias.get(record.parentNodeId);
    const parentWorkerKey =
      fromNode !== undefined && fromNode !== member.key
        ? fromNode
        : (parentOf.get(member.key) ?? COORDINATOR_NODE_ID);
    const remote = record.remoteChild ?? null;
    const identity = isLatest
      ? member.identity
      : buildSubagentIdentity({ record, shell: null, row: undefined, bots: input.bots });
    const modelFields = turnModelAndEffort({
      record,
      selectionShell: null,
      fallbackIdentity: identity,
    });
    const dispatchAt = record.startedAt ?? record.createdAt ?? record.updatedAt;
    dispatchTimes.set(record.id, DateTime.toEpochMillis(dispatchAt));
    if (turn.turnIndex === 1) dispatchTimeByWorker.set(member.key, DateTime.formatIso(dispatchAt));
    return {
      id: record.id,
      workerKey: member.key,
      childThreadId: record.childThreadId,
      parentWorkerKey,
      turnIndex: turn.turnIndex,
      totalWorkerTurns: member.turnCount,
      title: formatSubagentDisplayTitle(nonEmpty(record.title) ?? identity.label),
      summary:
        buildTextPreview(
          cleanCollaborationText(
            nonEmpty(record.result) ?? nonEmpty(record.progress) ?? record.prompt,
          ),
          3,
          220,
        ) || null,
      status,
      createdAt: DateTime.formatIso(record.createdAt ?? record.startedAt ?? record.updatedAt),
      startedAt,
      completedAt,
      elapsedMs: elapsedMsFor({ status, startedAt, completedAt, updatedAt, nowMs: input.nowMs }),
      isRemote: remote !== null,
      remote,
      identity: flowIdentity({
        ...identity,
        ...modelFields,
        badgeText:
          identity.badgeText ??
          (hasCollaboratorBotIdentity(identity) &&
          identity.botId === member.identity.botId &&
          identity.label === member.identity.label
            ? (member.identity.badgeText ?? null)
            : null),
      }),
    };
  });
  for (const node of memberNodes) {
    if (dispatchTimeByWorker.has(node.id)) continue;
    const member = state.memberByKey.get(node.id)!;
    const shell = state.localShellByKey.get(node.id);
    const parentWorkerKey = node.parentId ?? COORDINATOR_NODE_ID;
    const { startedAt, completedAt, updatedAt, elapsedMs, preview } = member.latest;
    const createdAt =
      isoOrNull(shell?.createdAt) ??
      startedAt ??
      updatedAt ??
      dispatchTimeByWorker.get(parentWorkerKey) ??
      DateTime.formatIso(DateTime.makeUnsafe(0));
    const id = node.subagentId ?? NodeId.make(node.id);
    dispatchTimeByWorker.set(node.id, startedAt ?? createdAt);
    dispatchTimes.set(id, Date.parse(startedAt ?? createdAt));
    dispatches.push({
      id,
      workerKey: node.id,
      childThreadId: node.childThreadId,
      parentWorkerKey,
      turnIndex: 1,
      totalWorkerTurns: node.turnCount,
      title: node.identity.label,
      summary: preview,
      status: node.status,
      createdAt,
      startedAt,
      completedAt,
      elapsedMs,
      isRemote: node.remoteChild !== null,
      remote: node.remoteChild,
      identity: flowIdentity(node.identity),
    });
  }
  dispatches.sort(
    (left, right) =>
      dispatchTimes.get(left.id)! - dispatchTimes.get(right.id)! || left.id.localeCompare(right.id),
  );
  return {
    coordinator: { ...state.coordinator, identity: flowIdentity(state.coordinator.identity) },
    dispatches,
  };
}

export function deriveCollaborationFlow(input: CollaborationViewInput): CollaborationFlow {
  const state = buildCollaborationState(input);
  const visibleMembers = state.members.filter((member) => !member.archived);
  const threadAlias = new Map<ThreadId, string>();
  const subagentAlias = new Map<string, string>();
  for (const member of visibleMembers) {
    if (member.childThreadId !== null) threadAlias.set(member.childThreadId, member.key);
    for (const subagentId of member.subagentIds) subagentAlias.set(subagentId, member.key);
    if (member.subagentId !== null) subagentAlias.set(member.subagentId, member.key);
  }
  const memberKeys = new Set(visibleMembers.map((member) => member.key));
  const parentOf = new Map<string, string>();
  for (const member of visibleMembers) {
    let parentKey: string | null = null;
    const explicitParent = state.explicitParentKeyByKey.get(member.key);
    if (
      explicitParent !== undefined &&
      explicitParent !== member.key &&
      memberKeys.has(explicitParent)
    ) {
      parentKey = explicitParent;
    }
    if (
      parentKey === null &&
      member.parentThreadId !== null &&
      member.parentThreadId !== input.projection.thread.id
    ) {
      const viaThread = threadAlias.get(member.parentThreadId);
      if (viaThread !== undefined && viaThread !== member.key) parentKey = viaThread;
    }
    if (parentKey === null) {
      const parentNodeId = state.parentNodeIdByKey.get(member.key);
      if (parentNodeId !== null && parentNodeId !== undefined) {
        const viaNode = subagentAlias.get(parentNodeId);
        if (viaNode !== undefined && viaNode !== member.key) parentKey = viaNode;
      }
    }
    parentOf.set(
      member.key,
      parentKey !== null && memberKeys.has(parentKey) ? parentKey : COORDINATOR_NODE_ID,
    );
  }
  for (const member of visibleMembers) {
    const seen = new Set<string>([member.key]);
    let cursor = parentOf.get(member.key)!;
    while (cursor !== COORDINATOR_NODE_ID) {
      if (seen.has(cursor)) {
        parentOf.set(member.key, COORDINATOR_NODE_ID);
        break;
      }
      seen.add(cursor);
      const next = parentOf.get(cursor);
      if (next === undefined) {
        parentOf.set(member.key, COORDINATOR_NODE_ID);
        break;
      }
      cursor = next;
    }
  }
  const depthCache = new Map<string, number>([[COORDINATOR_NODE_ID, 0]]);
  const depthOf = (id: string): number => {
    const cached = depthCache.get(id);
    if (cached !== undefined) return cached;
    const parent = parentOf.get(id) ?? COORDINATOR_NODE_ID;
    const depth = depthOf(parent) + 1;
    depthCache.set(id, depth);
    return depth;
  };
  const memberNodes: CollaborationFlowNode[] = visibleMembers.map((member) => ({
    id: member.key,
    parentId: parentOf.get(member.key) ?? COORDINATOR_NODE_ID,
    depth: depthOf(member.key),
    identity: member.identity,
    status: member.status,
    isActive: member.isActive,
    childThreadId: member.childThreadId,
    remoteChild: member.remoteChild,
    subagentId: member.subagentId,
    turnCount: member.turnCount,
    needsAttention: member.needsAttention,
  }));
  const firstDispatchByKey = new Map(
    state.groups.map((group) => [group.key, group.turns[0]!.record]),
  );
  const firstDispatchTime = (key: string) => {
    const first = firstDispatchByKey.get(key);
    if (first !== undefined) return subagentDispatchTime(first);
    const shell = state.localShellByKey.get(key);
    return shell == null ? Infinity : DateTime.toEpochMillis(shell.createdAt);
  };
  memberNodes.sort((left, right) => {
    if (left.depth !== right.depth) return left.depth - right.depth;
    return (
      firstDispatchTime(left.id) - firstDispatchTime(right.id) || left.id.localeCompare(right.id)
    );
  });
  const coordinatorNode: CollaborationFlowNode = {
    id: COORDINATOR_NODE_ID,
    parentId: null,
    depth: 0,
    identity: state.coordinator.identity,
    status: state.coordinator.status,
    isActive: state.coordinator.isActive,
    childThreadId: null,
    remoteChild: null,
    subagentId: null,
    turnCount: 0,
    needsAttention: false,
  };
  const memberByKey = new Map(visibleMembers.map((member) => [member.key, member]));
  const edges: CollaborationFlowEdge[] = memberNodes.map((node) => {
    const member = memberByKey.get(node.id)!;
    return {
      id: `edge:${node.parentId}->${node.id}`,
      fromId: node.parentId!,
      toId: node.id,
      turnCount: member.turnCount,
      status: member.status,
      isActive: isFlowEdgeActive(member.status),
      needsAttention: member.needsAttention,
    };
  });
  return {
    nodes: [coordinatorNode, ...memberNodes],
    edges,
    timeline: buildFlowTimeline(state, memberNodes, parentOf, subagentAlias, input),
  };
}
