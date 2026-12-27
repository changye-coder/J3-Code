import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { BotId, CollaborationBotProfile, CollaborationBots } from "@t3tools/contracts/bot";
import type { OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";

import { isScratchProject } from "./projects.ts";
import { presentThreadShell } from "./shell.ts";
import type { EnvironmentProject, EnvironmentThreadShell } from "./models.ts";
import { isThreadWorking } from "./threadInbox.ts";
import {
  resolveThreadListStatus,
  resolveThreadRequest,
  type ThreadListStatus,
} from "./threadStatus.ts";

export interface DeriveSidebarBotsInput {
  readonly botModeEnabled: boolean;
  readonly bots: CollaborationBots;
  readonly threadShells: ReadonlyArray<EnvironmentThreadShell>;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  /** Reads only this environment's threads and projects; absent reads every environment. */
  readonly environmentId?: EnvironmentId | null | undefined;
}

export interface SidebarBot {
  readonly botId: BotId;
  readonly bot: CollaborationBotProfile;
  readonly homeThreadId: ThreadId | null;
  readonly attentionCount: number;
  readonly workingCount: number;
  readonly totalActiveWorkCount: number;
  readonly latestActivityAt: string | null;
}

export type BotWorkItemRole = "main" | "subagent";

export interface BotWorkItem {
  readonly threadId: ThreadId;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly projectTitle: string;
  readonly title: string;
  readonly role: BotWorkItemRole;
  readonly parentThreadId: ThreadId | null;
  readonly status: ThreadListStatus;
  readonly updatedAt: string;
  readonly createdAt: string;
  readonly isArchived: boolean;
  readonly isSettled: boolean;
  readonly needsAttention: boolean;
  readonly isWorking: boolean;
  readonly branch: string | null;
  readonly worktreePath: string | null;
}

export interface DeriveBotWorkPanelViewInput {
  readonly botId: BotId;
  readonly homeThreadId: ThreadId | null;
  readonly threadShells: ReadonlyArray<EnvironmentThreadShell>;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  /** Reads only this environment's threads and projects; absent reads every environment. */
  readonly environmentId?: EnvironmentId | null | undefined;
}

export interface BotWorkPanelView {
  readonly botId: BotId;
  readonly homeThreadId: ThreadId | null;
  readonly attention: ReadonlyArray<BotWorkItem>;
  readonly working: ReadonlyArray<BotWorkItem>;
  readonly recent: ReadonlyArray<BotWorkItem>;
  readonly settled: ReadonlyArray<BotWorkItem>;
}

export function isBotHomeChatThread(thread: {
  readonly botHomeChat?: boolean | undefined;
}): boolean {
  return thread.botHomeChat === true;
}

function inEnvironment(
  environmentId: EnvironmentId | null | undefined,
  shell: EnvironmentThreadShell | EnvironmentProject,
): boolean {
  return environmentId == null || shell.environmentId === environmentId;
}

function parseTimestampMs(value: string | null | undefined): number {
  if (value == null) return Number.NEGATIVE_INFINITY;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function compareDescendingTime(
  left: string | null | undefined,
  right: string | null | undefined,
): number {
  const leftMs = parseTimestampMs(left);
  const rightMs = parseTimestampMs(right);
  return leftMs === rightMs ? 0 : leftMs < rightMs ? 1 : -1;
}

function isFormalBot(bot: CollaborationBotProfile): boolean {
  return bot.enabled === true && bot.memoryMode === "persistent";
}

function compareHomeThreadCandidates(
  left: EnvironmentThreadShell,
  right: EnvironmentThreadShell,
): number {
  return (
    compareDescendingTime(left.updatedAt, right.updatedAt) ||
    compareDescendingTime(left.createdAt, right.createdAt) ||
    compareCodeUnits(left.id, right.id) ||
    compareCodeUnits(left.environmentId, right.environmentId)
  );
}

export function compareSidebarBots(left: SidebarBot, right: SidebarBot): number {
  const favorite = Number(right.bot.favorited) - Number(left.bot.favorited);
  if (favorite !== 0) return favorite;
  return (
    compareCodeUnits(left.bot.name.toLowerCase(), right.bot.name.toLowerCase()) ||
    compareCodeUnits(left.botId, right.botId)
  );
}

function scopeKey(environmentId: EnvironmentId, projectId: ProjectId): string {
  return `${environmentId}\u0000${projectId}`;
}

function scratchProjectKeys(
  projects: ReadonlyArray<EnvironmentProject>,
  environmentId: EnvironmentId | null | undefined,
): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const project of projects) {
    if (inEnvironment(environmentId, project) && project.isScratch === true) {
      keys.add(scopeKey(project.environmentId, project.id));
    }
  }
  return keys;
}

export function deriveSidebarBots(input: DeriveSidebarBotsInput): ReadonlyArray<SidebarBot> {
  if (!input.botModeEnabled) return [];
  const scratchKeys = scratchProjectKeys(input.projects, input.environmentId);
  const accByBot = new Map<
    BotId,
    {
      readonly bot: CollaborationBotProfile;
      bestHome: EnvironmentThreadShell | null;
      attentionCount: number;
      workingCount: number;
      latestActivityAt: string | null;
      latestActivityMs: number;
    }
  >();
  for (const bot of Object.values(input.bots)) {
    if (!isFormalBot(bot)) continue;
    accByBot.set(bot.id, {
      bot,
      bestHome: null,
      attentionCount: 0,
      workingCount: 0,
      latestActivityAt: null,
      latestActivityMs: Number.NEGATIVE_INFINITY,
    });
  }
  if (accByBot.size === 0) return [];
  for (const shell of input.threadShells) {
    if (
      shell.botId == null ||
      shell.deletedAt !== null ||
      shell.archivedAt !== null ||
      !inEnvironment(input.environmentId, shell)
    ) {
      continue;
    }
    const acc = accByBot.get(shell.botId);
    if (acc === undefined) continue;
    if (isBotHomeChatThread(shell)) {
      if (acc.bestHome === null || compareHomeThreadCandidates(shell, acc.bestHome) < 0) {
        acc.bestHome = shell;
      }
      continue;
    }
    if (scratchKeys.has(scopeKey(shell.environmentId, shell.projectId))) continue;
    // Attention wins over working, matching the sidebar's Working shelf and thread status order.
    if (resolveThreadRequest(shell) !== null) acc.attentionCount += 1;
    else if (isThreadWorking(shell)) acc.workingCount += 1;
    const updatedMs = parseTimestampMs(shell.updatedAt);
    if (updatedMs > acc.latestActivityMs) {
      acc.latestActivityMs = updatedMs;
      acc.latestActivityAt = shell.updatedAt;
    }
  }
  const entries: Array<SidebarBot> = [];
  for (const [botId, acc] of accByBot) {
    entries.push({
      botId,
      bot: acc.bot,
      homeThreadId: acc.bestHome?.id ?? null,
      attentionCount: acc.attentionCount,
      workingCount: acc.workingCount,
      totalActiveWorkCount: acc.attentionCount + acc.workingCount,
      latestActivityAt: acc.latestActivityAt,
    });
  }
  return entries.sort(compareSidebarBots);
}

function projectTitlesByScope(
  projects: ReadonlyArray<EnvironmentProject>,
  environmentId: EnvironmentId | null | undefined,
): ReadonlyMap<string, string> {
  const titles = new Map<string, string>();
  for (const project of projects) {
    if (!inEnvironment(environmentId, project)) continue;
    titles.set(scopeKey(project.environmentId, project.id), project.title);
  }
  return titles;
}

function compareWorkItems(left: BotWorkItem, right: BotWorkItem): number {
  return (
    compareDescendingTime(left.updatedAt, right.updatedAt) ||
    compareCodeUnits(left.threadId, right.threadId) ||
    compareCodeUnits(left.environmentId, right.environmentId)
  );
}

export function deriveBotWorkPanelView(input: DeriveBotWorkPanelViewInput): BotWorkPanelView {
  const titles = projectTitlesByScope(input.projects, input.environmentId);
  const scratchKeys = scratchProjectKeys(input.projects, input.environmentId);
  const attention: Array<BotWorkItem> = [];
  const working: Array<BotWorkItem> = [];
  const recent: Array<BotWorkItem> = [];
  const settled: Array<BotWorkItem> = [];
  for (const shell of input.threadShells) {
    if (
      !inEnvironment(input.environmentId, shell) ||
      shell.deletedAt !== null ||
      shell.botId !== input.botId ||
      shell.id === input.homeThreadId ||
      isBotHomeChatThread(shell) ||
      scratchKeys.has(scopeKey(shell.environmentId, shell.projectId))
    ) {
      continue;
    }
    const isArchived = shell.archivedAt !== null;
    const isSettled = shell.settledOverride === "settled";
    const needsAttention = resolveThreadRequest(shell) !== null;
    const isWorking = !needsAttention && isThreadWorking(shell);
    const isSubagent =
      shell.delegatedFrom != null || shell.lineage.relationshipToParent === "subagent";
    const item: BotWorkItem = {
      threadId: shell.id,
      environmentId: shell.environmentId,
      projectId: shell.projectId,
      projectTitle: titles.get(scopeKey(shell.environmentId, shell.projectId)) ?? shell.projectId,
      title: shell.title,
      role: isSubagent ? "subagent" : "main",
      parentThreadId: isSubagent
        ? (shell.delegatedFrom?.threadId ?? shell.lineage.parentThreadId)
        : null,
      status: resolveThreadListStatus(shell),
      updatedAt: shell.updatedAt,
      createdAt: shell.createdAt,
      isArchived,
      isSettled,
      needsAttention,
      isWorking,
      branch: shell.branch,
      worktreePath: shell.worktreePath,
    };
    if (isArchived) settled.push(item);
    else if (needsAttention) attention.push(item);
    else if (isWorking) working.push(item);
    else if (isSettled) settled.push(item);
    else recent.push(item);
  }
  return {
    botId: input.botId,
    homeThreadId: input.homeThreadId,
    attention: attention.sort(compareWorkItems),
    working: working.sort(compareWorkItems),
    recent: recent.sort(compareWorkItems),
    settled: settled.sort(compareWorkItems),
  };
}

export function shouldAutoOpenBotWorkPanel(
  view: Pick<BotWorkPanelView, "attention" | "working">,
): boolean {
  return view.attention.length > 0 || view.working.length > 0;
}

export interface MergeBotWorkArchivedItemsInput {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
  readonly homeThreadId: ThreadId | null;
  readonly settledItems: ReadonlyArray<BotWorkItem>;
  readonly archivedThreads: ReadonlyArray<OrchestrationV2ThreadShell>;
  readonly archivedProjects?: ReadonlyArray<OrchestrationProjectShell> | undefined;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly scratchWorkspaceRoot?: string | null | undefined;
}

/**
 * Merges live settled work items with archived project threads for one Bot,
 * filtering out scratch projects and Home Chats and deduplicating by thread ID.
 */
export function mergeBotWorkArchivedItems(
  input: MergeBotWorkArchivedItemsInput,
): ReadonlyArray<BotWorkItem> {
  const projectTitles = new Map<string, string>();
  const scratchIds = new Set<string>();
  for (const project of input.projects) {
    if (project.environmentId !== input.environmentId) continue;
    projectTitles.set(project.id, project.title);
    if (project.isScratch === true) scratchIds.add(project.id);
  }
  for (const project of input.archivedProjects ?? []) {
    if (isScratchProject(project, input.scratchWorkspaceRoot ?? null)) scratchIds.add(project.id);
    if (!projectTitles.has(project.id)) projectTitles.set(project.id, project.title);
  }
  const merged = new Map<string, BotWorkItem>();
  for (const item of input.settledItems) {
    if (item.environmentId === input.environmentId && scratchIds.has(item.projectId)) continue;
    merged.set(`${item.environmentId}:${item.threadId}`, item);
  }
  for (const rawThread of input.archivedThreads) {
    const thread = presentThreadShell(input.environmentId, rawThread);
    const key = `${input.environmentId}:${thread.id}`;
    if (
      thread.deletedAt !== null ||
      thread.archivedAt === null ||
      thread.botId !== input.botId ||
      thread.id === input.homeThreadId ||
      isBotHomeChatThread(thread) ||
      scratchIds.has(thread.projectId) ||
      merged.has(key)
    ) {
      continue;
    }
    const isSubagent =
      thread.delegatedFrom != null || thread.lineage.relationshipToParent === "subagent";
    merged.set(key, {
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
  return [...merged.values()].sort(compareWorkItems);
}
