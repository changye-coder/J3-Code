import {
  deriveBotWorkPanelView,
  isBotHomeChatThread,
  type BotWorkItem,
} from "@t3tools/client-runtime/state/bot-home-work-view";
import {
  scopeThreadShell,
  type EnvironmentProject,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import type {
  BotId,
  EnvironmentId,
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
  readonly projects: ReadonlyArray<EnvironmentProject>;
}): ReadonlyArray<BotWorkItem> {
  const scratchProjectIds = new Set(
    input.projects
      .filter(
        (project) => project.environmentId === input.environmentId && project.isScratch === true,
      )
      .map((project) => project.id),
  );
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
    projects: input.projects,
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
