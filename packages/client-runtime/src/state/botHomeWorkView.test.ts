import { EnvironmentId, ProjectId, RunId, RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { BotId, type CollaborationBotProfile } from "@t3tools/contracts/bot";
import type { OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentProject, EnvironmentThreadShell } from "./models.ts";
import { presentThreadShell } from "./models.ts";
import {
  deriveBotWorkPanelView,
  deriveSidebarBots,
  isBotHomeChatThread,
  shouldAutoOpenBotWorkPanel,
} from "./botHomeWorkView.ts";

const envA = EnvironmentId.make("env-a");
const envB = EnvironmentId.make("env-b");
const projectA = ProjectId.make("project-a");
const projectB = ProjectId.make("project-b");
const scratchProject = ProjectId.make("project-scratch");
const provider = ProviderInstanceId.make("codex");

const at = (iso: string) => DateTime.makeUnsafe(iso);

function makeRawShell(
  id: string,
  overrides: Partial<OrchestrationV2ThreadShell> = {},
): OrchestrationV2ThreadShell {
  const threadId = ThreadId.make(id);
  return {
    createdBy: "user",
    creationSource: "web",
    id: threadId,
    projectId: projectA,
    title: id,
    providerInstanceId: provider,
    modelSelection: { instanceId: provider, model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
    forkedFrom: null,
    activeProviderThreadId: null,
    latestRunId: null,
    activeRunId: null,
    status: "idle",
    pendingRuntimeRequest: null,
    latestVisibleMessage: null,
    latestUserMessageAt: null,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    providerInstanceHistory: [],
    itemCount: 0,
    visibleItemCount: 0,
    createdAt: at("2026-06-20T00:00:00.000Z"),
    updatedAt: at("2026-06-20T00:00:00.000Z"),
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    deletedAt: null,
    ...overrides,
  };
}

function makeShell(
  id: string,
  overrides: Partial<OrchestrationV2ThreadShell> = {},
  options: {
    readonly environmentId?: EnvironmentId;
    readonly pendingSubagentRequest?: "approval" | "user_input" | null;
  } = {},
): EnvironmentThreadShell {
  return presentThreadShell(
    options.environmentId ?? envA,
    makeRawShell(id, overrides),
    options.pendingSubagentRequest ?? null,
  );
}

function working(
  updatedIso = "2026-06-20T00:10:00.000Z",
  runId = "run-working",
): Partial<OrchestrationV2ThreadShell> {
  return {
    latestRunId: RunId.make(runId),
    activeRunId: RunId.make(runId),
    status: "running",
    activityRunStatus: "running",
    activityRunStartedAt: at(updatedIso),
    updatedAt: at(updatedIso),
    latestRunRequestedAt: at(updatedIso),
    latestRunStartedAt: at(updatedIso),
  };
}

function pendingRequest(
  kind: "command" | "user_input" = "command",
): NonNullable<OrchestrationV2ThreadShell["pendingRuntimeRequest"]> {
  return {
    id: RuntimeRequestId.make("request-1"),
    kind,
    createdAt: at("2026-06-20T00:05:00.000Z"),
  };
}

function makeBot(
  id: string,
  overrides: Partial<CollaborationBotProfile> = {},
): CollaborationBotProfile {
  const botId = BotId.make(id);
  return {
    id: botId,
    name: id,
    role: "Helper",
    roleKind: "both",
    enabled: true,
    favorited: false,
    modelBinding: "auto",
    modelSelection: null,
    memoryMode: "persistent",
    avatar: { mode: "model" },
    specialties: [],
    mountedSkills: [],
    updatedAt: "2026-12-14T00:00:00.000Z",
    ...overrides,
  };
}

function makeProjectShell(id: ProjectId, title: string): OrchestrationProjectShell {
  return {
    id,
    title,
    workspaceRoot: `/workspace/${id}`,
    repositoryIdentity: null,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-06-20T00:00:00.000Z",
    updatedAt: "2026-06-20T00:00:00.000Z",
  };
}

function makeProject(
  id: ProjectId,
  title: string,
  environmentId: EnvironmentId = envA,
  options: { readonly isScratch?: true } = {},
): EnvironmentProject {
  return {
    ...makeProjectShell(id, title),
    environmentId,
    ...(options.isScratch === true ? { isScratch: true as const } : {}),
  };
}

const projects = [
  makeProject(projectA, "Alpha App"),
  makeProject(projectB, "Beta Service"),
  makeProject(scratchProject, "Scratch", envA, { isScratch: true }),
];

function heroShell(
  id: string,
  overrides: Partial<OrchestrationV2ThreadShell> = {},
  options: {
    readonly environmentId?: EnvironmentId;
    readonly pendingSubagentRequest?: "approval" | "user_input" | null;
  } = {},
): EnvironmentThreadShell {
  return makeShell(
    id,
    {
      projectId: projectA,
      botId: "hero",
      title: `Hero ${id}`,
      ...overrides,
    },
    options,
  );
}

function homeShell(
  id: string,
  botId: string,
  overrides: Partial<OrchestrationV2ThreadShell> = {},
): EnvironmentThreadShell {
  return makeShell(id, {
    projectId: scratchProject,
    botId,
    botHomeChat: true,
    title: `Home ${botId}`,
    ...overrides,
  });
}

describe("isBotHomeChatThread", () => {
  it("treats only an explicit true as a Home Chat thread", () => {
    expect(isBotHomeChatThread({ botHomeChat: true })).toBe(true);
    expect(isBotHomeChatThread({ botHomeChat: false })).toBe(false);
    expect(isBotHomeChatThread({})).toBe(false);
  });

  it("carries botHomeChat through presentThreadShell", () => {
    expect(homeShell("home-1", "hero").botHomeChat).toBe(true);
    expect(heroShell("main-1").botHomeChat).toBeUndefined();
  });
});

describe("deriveSidebarBots", () => {
  const bots = {
    hero: makeBot("hero", { name: "Hero" }),
    temp: makeBot("temp", { name: "Temp", memoryMode: "ephemeral" }),
    paused: makeBot("paused", { name: "Paused", enabled: false }),
  };

  it("returns nothing while Labs Bot mode is off", () => {
    const shells = [heroShell("t1", working()), homeShell("home-hero", "hero")];
    expect(
      deriveSidebarBots({
        botModeEnabled: false,
        bots,
        threadShells: shells,
        projects,
      }),
    ).toEqual([]);
  });

  it("lists only enabled persistent Bots and links their active Home Chat", () => {
    const archivedHome = homeShell("home-old", "hero", {
      archivedAt: at("2026-06-21T00:00:00.000Z"),
      updatedAt: at("2026-06-21T00:00:00.000Z"),
    });
    const deletedHome = homeShell("home-deleted", "hero", {
      deletedAt: at("2026-06-22T00:00:00.000Z"),
      updatedAt: at("2026-06-22T00:00:00.000Z"),
    });
    const olderHome = homeShell("home-older", "hero", {
      updatedAt: at("2026-06-20T00:00:00.000Z"),
    });
    const activeHome = homeShell("home-active", "hero", {
      updatedAt: at("2026-06-20T01:00:00.000Z"),
    });
    const otherHome = homeShell("home-temp", "temp");

    const entries = deriveSidebarBots({
      botModeEnabled: true,
      bots,
      threadShells: [archivedHome, deletedHome, olderHome, activeHome, otherHome],
      projects,
    });

    expect(entries.map((entry) => entry.botId)).toEqual(["hero"]);
    expect(entries[0]?.homeThreadId).toBe(activeHome.id);
    expect(entries[0]?.attentionCount).toBe(0);
    expect(entries[0]?.workingCount).toBe(0);
    expect(entries[0]?.totalActiveWorkCount).toBe(0);
    expect(entries[0]?.latestActivityAt).toBeNull();
  });

  it("aggregates cross-project attention and work while excluding Home Chat, archived, and deleted threads", () => {
    const home = homeShell("home-hero", "hero", {
      ...workedAndWaiting(),
      updatedAt: at("2026-06-30T00:00:00.000Z"),
    });
    const approval = heroShell("approval", {
      projectId: projectA,
      pendingRuntimeRequest: pendingRequest("command"),
      ...working("2026-06-20T02:00:00.000Z", "run-approval"),
    });
    const question = heroShell("question", {
      projectId: projectB,
      pendingRuntimeRequest: pendingRequest("user_input"),
      updatedAt: at("2026-06-20T03:00:00.000Z"),
    });
    const delegatedRequest = heroShell(
      "delegated-request",
      {
        projectId: projectB,
        lineage: {
          rootThreadId: ThreadId.make("delegated-request"),
          parentThreadId: ThreadId.make("approval"),
          relationshipToParent: "subagent",
        },
        ...working("2026-06-20T02:30:00.000Z", "run-delegated-request"),
      },
      { pendingSubagentRequest: "approval" },
    );
    const mainWork = heroShell("main-work", {
      projectId: projectA,
      ...working("2026-06-20T04:00:00.000Z", "run-main"),
    });
    const subagentWork = heroShell("subagent-work", {
      projectId: projectB,
      delegatedFrom: {
        environmentId: envB,
        threadId: ThreadId.make("remote-parent"),
        title: "Remote parent",
      },
      ...working("2026-06-20T05:00:00.000Z", "run-subagent"),
    });
    const idle = heroShell("idle", {
      projectId: projectA,
      updatedAt: at("2026-06-20T06:00:00.000Z"),
    });
    const archivedWork = heroShell("archived-work", {
      archivedAt: at("2026-06-21T00:00:00.000Z"),
      ...working("2026-06-21T00:00:00.000Z", "run-archived"),
    });
    const deletedWork = heroShell("deleted-work", {
      deletedAt: at("2026-06-22T00:00:00.000Z"),
      ...working("2026-06-22T00:00:00.000Z", "run-deleted"),
    });
    const otherBot = makeShell("other-bot", {
      botId: "temp",
      projectId: projectA,
      ...working("2026-06-20T07:00:00.000Z", "run-other"),
    });

    const entries = deriveSidebarBots({
      botModeEnabled: true,
      bots,
      threadShells: [
        home,
        approval,
        question,
        delegatedRequest,
        mainWork,
        subagentWork,
        idle,
        archivedWork,
        deletedWork,
        otherBot,
      ],
      projects,
    });

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      botId: "hero",
      homeThreadId: home.id,
      attentionCount: 3,
      workingCount: 2,
      totalActiveWorkCount: 5,
      latestActivityAt: idle.updatedAt,
    });
  });

  it("excludes scratch project threads from cross-project counts and latest activity", () => {
    const scratchWork = heroShell("scratch-work", {
      projectId: scratchProject,
      ...working("2026-06-20T10:00:00.000Z", "run-scratch"),
    });
    const scratchAttention = heroShell("scratch-attention", {
      projectId: scratchProject,
      pendingRuntimeRequest: pendingRequest("command"),
      updatedAt: at("2026-06-20T11:00:00.000Z"),
    });
    const realIdle = heroShell("real-idle", {
      projectId: projectA,
      updatedAt: at("2026-06-20T01:00:00.000Z"),
    });
    const entries = deriveSidebarBots({
      botModeEnabled: true,
      bots,
      threadShells: [homeShell("home-hero", "hero"), scratchWork, scratchAttention, realIdle],
      projects,
    });
    expect(entries[0]).toMatchObject({
      attentionCount: 0,
      workingCount: 0,
      totalActiveWorkCount: 0,
      latestActivityAt: realIdle.updatedAt,
    });

    const onlyScratch = deriveSidebarBots({
      botModeEnabled: true,
      bots,
      threadShells: [homeShell("home-hero", "hero"), scratchWork, scratchAttention],
      projects,
    });
    expect(onlyScratch[0]).toMatchObject({
      attentionCount: 0,
      workingCount: 0,
      totalActiveWorkCount: 0,
      latestActivityAt: null,
    });
  });

  it("sorts favorited Bots first with a stable locale-insensitive order regardless of work state", () => {
    const sortBots = {
      zeta: makeBot("zeta", { name: "zeta" }),
      alpha: makeBot("alpha", { name: "Alpha" }),
      beta: makeBot("beta", { name: "beta" }),
      favored: makeBot("favored", { name: "Zulu", favorited: true }),
    };
    const idle = heroShell("idle", { botId: "zeta" });
    const busy = heroShell("busy", {
      botId: "zeta",
      ...working("2026-06-20T09:00:00.000Z", "run-busy"),
    });

    const first = deriveSidebarBots({
      botModeEnabled: true,
      bots: sortBots,
      threadShells: [idle],
      projects,
    });
    const second = deriveSidebarBots({
      botModeEnabled: true,
      bots: sortBots,
      threadShells: [busy],
      projects,
    });

    expect(first.map((entry) => entry.botId)).toEqual(["favored", "alpha", "beta", "zeta"]);
    expect(second.map((entry) => entry.botId)).toEqual(first.map((entry) => entry.botId));
    expect(second.find((entry) => entry.botId === "zeta")?.workingCount).toBe(1);
  });

  it("can scope counts and Home Chat lookup to one environment", () => {
    const homeA = homeShell("home-a", "hero");
    const homeB = makeShell(
      "home-b",
      {
        projectId: scratchProject,
        botId: "hero",
        botHomeChat: true,
        updatedAt: at("2026-06-22T00:00:00.000Z"),
      },
      { environmentId: envB },
    );
    const workB = makeShell(
      "work-b",
      { botId: "hero", projectId: projectB, ...working("2026-06-22T00:00:00.000Z") },
      { environmentId: envB },
    );

    const scoped = deriveSidebarBots({
      botModeEnabled: true,
      bots,
      threadShells: [homeA, homeB, workB],
      projects,
      environmentId: envA,
    });
    expect(scoped[0]?.homeThreadId).toBe(homeA.id);
    expect(scoped[0]?.totalActiveWorkCount).toBe(0);

    const all = deriveSidebarBots({
      botModeEnabled: true,
      bots,
      threadShells: [homeA, homeB, workB],
      projects,
    });
    expect(all[0]?.homeThreadId).toBe(homeB.id);
    expect(all[0]?.workingCount).toBe(1);
  });
});

function workedAndWaiting(): Partial<OrchestrationV2ThreadShell> {
  return {
    pendingRuntimeRequest: pendingRequest("command"),
    ...working("2026-06-29T00:00:00.000Z", "run-home"),
  };
}

describe("deriveBotWorkPanelView", () => {
  const botId = BotId.make("hero");

  it("groups main and subagent work across projects and excludes Home Chat and deleted threads", () => {
    const home = homeShell("home-hero", "hero");
    const attentionMain = heroShell("attention-main", {
      projectId: projectA,
      title: "Fix login",
      pendingRuntimeRequest: pendingRequest("command"),
      updatedAt: at("2026-06-20T01:00:00.000Z"),
      branch: "fix/login",
      worktreePath: "/worktrees/login",
    });
    const attentionSubagent = heroShell("attention-subagent", {
      projectId: projectB,
      title: "Review auth",
      lineage: {
        rootThreadId: ThreadId.make("attention-main"),
        parentThreadId: attentionMain.id,
        relationshipToParent: "subagent",
      },
      pendingRuntimeRequest: pendingRequest("user_input"),
      updatedAt: at("2026-06-20T02:00:00.000Z"),
    });
    const workingMain = heroShell("working-main", {
      projectId: projectB,
      title: "Build API",
      ...working("2026-06-20T03:00:00.000Z", "run-api"),
    });
    const workingDelegated = heroShell("working-delegated", {
      projectId: projectA,
      title: "Compare SDKs",
      delegatedFrom: {
        environmentId: envB,
        threadId: ThreadId.make("remote-coordinator"),
        title: "Remote coordinator",
      },
      ...working("2026-06-20T04:00:00.000Z", "run-compare"),
    });
    const recent = heroShell("recent", {
      projectId: projectA,
      title: "Earlier notes",
      updatedAt: at("2026-06-20T05:00:00.000Z"),
    });
    const settled = heroShell("settled", {
      projectId: projectB,
      title: "Done task",
      settledOverride: "settled",
      settledAt: at("2026-06-20T06:00:00.000Z"),
      updatedAt: at("2026-06-20T06:00:00.000Z"),
    });
    const archived = heroShell("archived", {
      projectId: projectA,
      title: "Archived task",
      archivedAt: at("2026-06-20T07:00:00.000Z"),
      updatedAt: at("2026-06-20T07:00:00.000Z"),
    });
    const archivedHome = homeShell("home-old", "hero", {
      archivedAt: at("2026-06-20T08:00:00.000Z"),
      updatedAt: at("2026-06-20T08:00:00.000Z"),
    });
    const deleted = heroShell("deleted", {
      deletedAt: at("2026-06-20T09:00:00.000Z"),
      ...working("2026-06-20T09:00:00.000Z", "run-deleted"),
    });
    const otherBot = makeShell("other-bot", {
      botId: "temp",
      projectId: projectA,
      ...working("2026-06-20T10:00:00.000Z", "run-other"),
    });

    const view = deriveBotWorkPanelView({
      botId,
      homeThreadId: home.id,
      threadShells: [
        home,
        attentionMain,
        attentionSubagent,
        workingMain,
        workingDelegated,
        recent,
        settled,
        archived,
        archivedHome,
        deleted,
        otherBot,
      ],
      projects,
    });

    expect(view.botId).toBe(botId);
    expect(view.homeThreadId).toBe(home.id);
    expect(view.attention.map((item) => item.threadId)).toEqual([
      attentionSubagent.id,
      attentionMain.id,
    ]);
    expect(view.working.map((item) => item.threadId)).toEqual([
      workingDelegated.id,
      workingMain.id,
    ]);
    expect(view.recent.map((item) => item.threadId)).toEqual([recent.id]);
    expect(view.settled.map((item) => item.threadId)).toEqual([archived.id, settled.id]);

    expect(view.attention[1]).toMatchObject({
      projectId: projectA,
      projectTitle: "Alpha App",
      title: "Fix login",
      role: "main",
      parentThreadId: null,
      status: "approval",
      needsAttention: true,
      isWorking: false,
      isArchived: false,
      isSettled: false,
      branch: "fix/login",
      worktreePath: "/worktrees/login",
      createdAt: attentionMain.createdAt,
      updatedAt: attentionMain.updatedAt,
    });
    expect(view.attention[0]).toMatchObject({
      projectId: projectB,
      projectTitle: "Beta Service",
      role: "subagent",
      parentThreadId: attentionMain.id,
      status: "input",
      needsAttention: true,
      isWorking: false,
    });
    expect(view.working[1]).toMatchObject({
      role: "main",
      parentThreadId: null,
      status: "working",
      needsAttention: false,
      isWorking: true,
      isSettled: false,
      isArchived: false,
    });
    expect(view.working[0]).toMatchObject({
      role: "subagent",
      parentThreadId: "remote-coordinator",
      status: "working",
      isWorking: true,
    });
    expect(view.recent[0]).toMatchObject({
      role: "main",
      status: "ready",
      needsAttention: false,
      isWorking: false,
      isSettled: false,
      isArchived: false,
    });
    expect(view.settled[0]).toMatchObject({
      isArchived: true,
      isSettled: false,
      status: "ready",
    });
    expect(view.settled[1]).toMatchObject({
      isArchived: false,
      isSettled: true,
      status: "ready",
    });
  });

  it("omits scratch project threads from every group", () => {
    const scratchAttention = heroShell("scratch-attention", {
      projectId: scratchProject,
      pendingRuntimeRequest: pendingRequest("user_input"),
      updatedAt: at("2026-06-20T02:00:00.000Z"),
    });
    const scratchWorking = heroShell("scratch-working", {
      projectId: scratchProject,
      ...working("2026-06-20T03:00:00.000Z", "run-scratch"),
    });
    const view = deriveBotWorkPanelView({
      botId,
      homeThreadId: null,
      threadShells: [scratchAttention, scratchWorking],
      projects,
    });
    expect(view).toEqual({
      botId,
      homeThreadId: null,
      attention: [],
      working: [],
      recent: [],
      settled: [],
    });
    expect(shouldAutoOpenBotWorkPanel(view)).toBe(false);
  });

  it("classifies local subagent lineage and keeps Home Chat out even when homeThreadId is unknown", () => {
    const subagent = heroShell("local-subagent", {
      title: "Local child",
      lineage: {
        rootThreadId: ThreadId.make("parent"),
        parentThreadId: ThreadId.make("parent"),
        relationshipToParent: "subagent",
      },
      updatedAt: at("2026-06-20T00:01:00.000Z"),
    });
    const home = homeShell("home-hero", "hero");
    const view = deriveBotWorkPanelView({
      botId,
      homeThreadId: null,
      threadShells: [subagent, home],
      projects,
    });
    expect(view.recent).toHaveLength(1);
    expect(view.recent[0]).toMatchObject({
      role: "subagent",
      parentThreadId: "parent",
    });
    expect(view.recent[0]?.title).toBe(subagent.title);
    expect(view.settled).toHaveLength(0);
  });

  it("falls back to the project id when a thread's project is missing or in another environment", () => {
    const known = heroShell("known", { projectId: projectB });
    const unknown = heroShell("unknown", { projectId: ProjectId.make("project-gone") });
    const otherEnv = makeShell(
      "other-env",
      { botId: "hero", projectId: projectA, updatedAt: at("2026-06-20T00:02:00.000Z") },
      { environmentId: envB },
    );

    const view = deriveBotWorkPanelView({
      botId,
      homeThreadId: null,
      threadShells: [known, unknown, otherEnv],
      projects,
      environmentId: envA,
    });

    expect(view.recent.map((item) => [item.threadId, item.projectTitle])).toEqual([
      [known.id, "Beta Service"],
      [unknown.id, "project-gone"],
    ]);
  });

  it("orders groups by most recent update with deterministic thread id tie-breaks", () => {
    const older = heroShell("b-older", {
      updatedAt: at("2026-06-20T01:00:00.000Z"),
    });
    const newer = heroShell("a-newer", {
      updatedAt: at("2026-06-20T02:00:00.000Z"),
    });
    const tieB = heroShell("tie-b", {
      updatedAt: at("2026-06-20T03:00:00.000Z"),
    });
    const tieA = heroShell("tie-a", {
      updatedAt: at("2026-06-20T03:00:00.000Z"),
    });

    const view = deriveBotWorkPanelView({
      botId,
      homeThreadId: null,
      threadShells: [older, newer, tieB, tieA],
      projects,
    });

    expect(view.recent.map((item) => item.threadId)).toEqual([
      tieA.id,
      tieB.id,
      newer.id,
      older.id,
    ]);
  });

  it("returns empty groups for a Bot with no project work", () => {
    const view = deriveBotWorkPanelView({
      botId,
      homeThreadId: null,
      threadShells: [],
      projects,
    });
    expect(view).toEqual({
      botId,
      homeThreadId: null,
      attention: [],
      working: [],
      recent: [],
      settled: [],
    });
  });
});

describe("shouldAutoOpenBotWorkPanel", () => {
  const botId = BotId.make("hero");
  const viewFor = (extra: Partial<OrchestrationV2ThreadShell>) =>
    deriveBotWorkPanelView({
      botId,
      homeThreadId: null,
      threadShells: [heroShell("thread", extra)],
      projects,
    });

  it("auto-opens only when a Bot has attention or working cross-project threads", () => {
    expect(
      shouldAutoOpenBotWorkPanel(
        viewFor({ pendingRuntimeRequest: pendingRequest("command"), ...working() }),
      ),
    ).toBe(true);
    expect(shouldAutoOpenBotWorkPanel(viewFor(working()))).toBe(true);
    expect(shouldAutoOpenBotWorkPanel(viewFor({}))).toBe(false);
    expect(
      shouldAutoOpenBotWorkPanel(
        viewFor({ settledOverride: "settled", settledAt: at("2026-06-20T01:00:00.000Z") }),
      ),
    ).toBe(false);
    expect(
      shouldAutoOpenBotWorkPanel(
        viewFor({ archivedAt: at("2026-06-20T01:00:00.000Z"), ...working() }),
      ),
    ).toBe(false);
    expect(
      shouldAutoOpenBotWorkPanel({
        attention: [],
        working: [],
      }),
    ).toBe(false);
  });
});
