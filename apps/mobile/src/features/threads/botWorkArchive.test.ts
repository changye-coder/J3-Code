import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { BotId } from "@t3tools/contracts/bot";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { makeRawThreadShell, makeThreadShellFixture } from "../../test-fixtures";
import { mergeBotWorkSettledItems } from "./botWorkArchive";

const envId = EnvironmentId.make("environment-test");
const botId = BotId.make("hero");
const otherBotId = BotId.make("other");
const projectId = ProjectId.make("project-test");
const scratchId = ProjectId.make("scratch-test");
const homeThreadId = ThreadId.make("home-thread");
const archivedAt = DateTime.makeUnsafe("2026-06-02T00:00:00.000Z");

function makeProject(
  input: Pick<EnvironmentProject, "id" | "title"> & Partial<EnvironmentProject>,
): EnvironmentProject {
  return {
    environmentId: envId,
    workspaceRoot: `/workspaces/${input.id}`,
    repositoryIdentity: null,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-06-01T00:00:00.000Z",
    updatedAt: "2026-06-01T00:00:00.000Z",
    ...input,
  };
}

const projects = [
  makeProject({ id: projectId, title: "Project" }),
  makeProject({ id: scratchId, title: "No project", isScratch: true }),
];

function archivedThread(id: string, overrides: Parameters<typeof makeRawThreadShell>[0] = {}) {
  return makeRawThreadShell({
    id: ThreadId.make(id),
    projectId,
    botId,
    archivedAt,
    title: id,
    ...overrides,
  });
}

describe("mergeBotWorkSettledItems", () => {
  it("includes only this Bot's archived non-home, non-deleted, non-scratch project threads", () => {
    const items = mergeBotWorkSettledItems({
      botId,
      environmentId: envId,
      homeThreadId,
      threadShells: [],
      archivedThreads: [
        archivedThread("archived-work"),
        archivedThread("other-bot", { botId: otherBotId }),
        archivedThread("deleted", { deletedAt: archivedAt }),
        archivedThread("home-chat", {
          projectId: scratchId,
          botHomeChat: true,
        }),
        archivedThread("scratch-work", { projectId: scratchId }),
        archivedThread("active", { archivedAt: null }),
      ],
      projects,
    });

    expect(items.map((item) => item.threadId)).toEqual([ThreadId.make("archived-work")]);
    expect(items[0]?.isArchived).toBe(true);
    expect(items[0]?.projectTitle).toBe("Project");
  });

  it("merges local settled work with archived work and dedupes by thread id", () => {
    const liveSettled = makeThreadShellFixture({
      environmentId: envId,
      id: ThreadId.make("live-settled"),
      projectId,
      title: "Live settled",
      botId,
      settledOverride: "settled",
    });
    const sharedRaw = archivedThread("shared");
    const sharedLive = makeThreadShellFixture({
      environmentId: envId,
      id: sharedRaw.id,
      projectId,
      title: "Shared",
      botId,
    });

    const items = mergeBotWorkSettledItems({
      botId,
      environmentId: envId,
      homeThreadId,
      threadShells: [liveSettled, sharedLive],
      archivedThreads: [sharedRaw, archivedThread("archived-only")],
      projects,
    });

    expect(items.map((item) => item.threadId).sort()).toEqual(
      [ThreadId.make("archived-only"), ThreadId.make("live-settled"), sharedRaw.id].sort(),
    );
  });

  it("resolves archived project titles and excludes archived scratch projects from snapshot.projects", () => {
    const deletedProjectId = ProjectId.make("deleted-project");
    const archivedScratchId = ProjectId.make("archived-scratch");
    const items = mergeBotWorkSettledItems({
      botId,
      environmentId: envId,
      homeThreadId,
      threadShells: [],
      archivedThreads: [
        archivedThread("from-deleted-project", { projectId: deletedProjectId }),
        archivedThread("from-archived-scratch", { projectId: archivedScratchId }),
      ],
      archivedProjects: [
        {
          id: deletedProjectId,
          title: "Archived Project Name",
          workspaceRoot: "/tmp/archived-project",
          scripts: [],
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
          deletedAt: null,
        } as never,
        {
          id: archivedScratchId,
          title: "No project",
          workspaceRoot: "/tmp/scratch",
          scripts: [],
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
          deletedAt: null,
        } as never,
      ],
      scratchWorkspaceRoot: "/tmp/scratch",
      projects,
    });

    expect(items.map((item) => item.threadId)).toEqual([ThreadId.make("from-deleted-project")]);
    expect(items[0]?.projectTitle).toBe("Archived Project Name");
  });
});
