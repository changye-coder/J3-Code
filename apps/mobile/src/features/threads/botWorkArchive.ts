import {
  deriveBotWorkPanelView,
  mergeBotWorkArchivedItems,
  type BotWorkItem,
} from "@t3tools/client-runtime/state/bot-home-work-view";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { BotId } from "@t3tools/contracts/bot";
import type { OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";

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
  const view = deriveBotWorkPanelView({
    botId: input.botId,
    homeThreadId: input.homeThreadId,
    threadShells: input.threadShells,
    projects: input.projects,
    environmentId: input.environmentId,
  });
  return mergeBotWorkArchivedItems({
    environmentId: input.environmentId,
    botId: input.botId,
    homeThreadId: input.homeThreadId,
    settledItems: view.settled,
    archivedThreads: input.archivedThreads,
    archivedProjects: input.archivedProjects,
    projects: input.projects,
    scratchWorkspaceRoot: input.scratchWorkspaceRoot,
  });
}
