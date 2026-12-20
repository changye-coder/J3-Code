import {
  deriveBotWorkPanelView,
  isBotHomeChatThread,
  type BotWorkItem,
} from "@t3tools/client-runtime/state/bot-home-work-view";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import {
  scopeProject,
  scopeThreadShell,
  type EnvironmentProject,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import type {
  BotId,
  EnvironmentId,
  OrchestrationProjectShell,
  OrchestrationV2ThreadShell,
  ThreadId,
} from "@t3tools/contracts";

/** Merges live settled work with archived project threads for one Bot, deduped by thread. */
export function mergeBotWorkSettledItems(input: {
  readonly botId: BotId;
  readonly environmentId: EnvironmentId;
  readonly homeThreadId: ThreadId;
  readonly threadShells: ReadonlyArray<EnvironmentThreadShell>;
  readonly archivedThreads: ReadonlyArray<OrchestrationV2ThreadShell>;
  readonly archivedProjects?: ReadonlyArray<OrchestrationProjectShell> | undefined;
  readonly scratchWorkspaceRoot?: string | null | undefined;
  readonly projects: ReadonlyArray<EnvironmentProject>;
}): ReadonlyArray<BotWorkItem> {
  const scratchProjectIds = new Set<string>();
  const mergedProjects: Array<EnvironmentProject> = [...input.projects];
  const seenProjectKeys = new Set(
    input.projects.map((project) => `${project.environmentId}:${project.id}`),
  );
  for (const project of input.projects) {
    if (project.environmentId === input.environmentId && project.isScratch === true) {
      scratchProjectIds.add(project.id);
    }
  }
  for (const archivedProject of input.archivedProjects ?? []) {
    const scratch = isScratchProject(archivedProject, input.scratchWorkspaceRoot ?? null);
    if (scratch) scratchProjectIds.add(archivedProject.id);
    const key = `${input.environmentId}:${archivedProject.id}`;
    if (seenProjectKeys.has(key)) continue;
    seenProjectKeys.add(key);
    mergedProjects.push({
      ...scopeProject(input.environmentId, archivedProject),
      ...(scratch ? { isScratch: true } : {}),
    });
  }
  const archivedShells = input.archivedThreads
    .filter(
      (thread) =>
        thread.botId === input.botId &&
        thread.deletedAt === null &&
        thread.archivedAt !== null &&
        !isBotHomeChatThread(thread) &&
        !scratchProjectIds.has(thread.projectId),
    )
    .map((thread) => scopeThreadShell(input.environmentId, thread));
  const view = deriveBotWorkPanelView({
    botId: input.botId,
    homeThreadId: input.homeThreadId,
    threadShells: [...input.threadShells, ...archivedShells],
    projects: mergedProjects,
    environmentId: input.environmentId,
  });
  const seen = new Set<string>();
  const items: BotWorkItem[] = [];
  for (const item of view.settled) {
    if (scratchProjectIds.has(item.projectId)) continue;
    const key = `${item.environmentId}:${item.threadId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(item);
  }
  return items;
}
