import { RegistryContext } from "@effect/atom-react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import type { EnvironmentServerConfig } from "@t3tools/client-runtime/connection";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { presentThreadShell } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ProjectId, RunId, RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { BotId, CollaborationBotProfile } from "@t3tools/contracts/bot";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import * as DateTime from "effect/DateTime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { act, render } from "../../../test/render";
import { useBotWorkAutoOpen } from "../../hooks/useBotWorkAutoOpen";
import { useRightPanelStore } from "../../rightPanelStore";
import { orchestrationEnvironment } from "../../state/orchestration";
import { environmentPresentations } from "../../state/presentation";
import { environmentProjects } from "../../state/projects";
import { environmentThreadShells } from "../../state/threads";
import { makeThreadFixture } from "../../test-fixtures";
import { BotWorkPanel } from "./BotWorkPanel";

const envId = EnvironmentId.make("env-1");
const scratchProjectId = ProjectId.make("proj-scratch");
const projectAId = ProjectId.make("proj-a");
const projectBId = ProjectId.make("proj-b");
const homeThreadId = ThreadId.make("home-1");
const instanceId = ProviderInstanceId.make("codex");

const leadBot: CollaborationBotProfile = {
  id: "lead-bot" as BotId,
  name: "Alice",
  role: "Project lead",
  roleKind: "lead",
  enabled: true,
  favorited: true,
  modelBinding: "fixed",
  modelSelection: { instanceId, model: "gpt-5.4" },
  memoryMode: "persistent",
  avatar: { mode: "preset", presetId: "claude" },
  specialties: ["architecture"],
  mountedSkills: [],
  updatedAt: "2026-12-19T00:00:00.000Z",
};

function makeProject(
  id: ProjectId,
  title: string,
  workspaceRoot: string,
  isScratch: boolean,
): EnvironmentProject {
  return {
    environmentId: envId,
    id,
    title,
    workspaceRoot,
    isScratch,
    archivedAt: null,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-12-19T00:00:00.000Z",
    updatedAt: "2026-12-19T00:00:00.000Z",
  } as unknown as EnvironmentProject;
}

const projects: EnvironmentProject[] = [
  makeProject(scratchProjectId, "No project", "/tmp/scratch", true),
  makeProject(projectAId, "Alpha App", "/repo/alpha", false),
  makeProject(projectBId, "Beta API", "/repo/beta", false),
];

function makeServerConfig(bots: Record<string, CollaborationBotProfile>): EnvironmentServerConfig {
  return {
    scratchWorkspaceRoot: "/tmp/scratch",
    settings: {
      ...DEFAULT_SERVER_SETTINGS,
      botModeEnabled: true,
      collaboration: {
        ...DEFAULT_SERVER_SETTINGS.collaboration,
        bots,
      },
    },
  } as unknown as EnvironmentServerConfig;
}

function makeShell(overrides: Partial<OrchestrationV2ThreadShell>): EnvironmentThreadShell {
  const base = makeThreadFixture({ environmentId: envId, projectId: projectAId });
  return presentThreadShell(
    envId,
    {
      ...base.source,
      botId: leadBot.id,
      ...overrides,
    },
    null,
  );
}

function resetRightPanelStore(): Disposable {
  useRightPanelStore.setState({
    byThreadKey: {},
    threadPanelVisibilityByThreadKey: {},
    userActionRevisionByThreadKey: {},
    closeRevisionByThreadKey: {},
  });
  return {
    [Symbol.dispose]() {
      useRightPanelStore.setState({
        byThreadKey: {},
        threadPanelVisibilityByThreadKey: {},
        userActionRevisionByThreadKey: {},
        closeRevisionByThreadKey: {},
      });
    },
  };
}

function makePanelRegistry(input: {
  readonly bots: Record<string, CollaborationBotProfile>;
  readonly shells: ReadonlyArray<EnvironmentThreadShell>;
  readonly homeShell?: EnvironmentThreadShell | null;
  readonly archivedThreads?: ReadonlyArray<OrchestrationV2ThreadShell>;
}) {
  const ref = scopeThreadRef(envId, homeThreadId);
  const homeShell =
    input.homeShell ??
    makeShell({
      id: homeThreadId,
      projectId: scratchProjectId,
      title: "Alice",
      botHomeChat: true,
    });
  return AtomRegistry.make({
    initialValues: [
      Atom.initialValue(environmentProjects.projectsAtom, projects),
      Atom.initialValue(
        environmentPresentations.serverConfigsAtom,
        new Map([[envId, makeServerConfig(input.bots)]]),
      ),
      Atom.initialValue(
        environmentPresentations.providersByEnvironmentAtom,
        new Map([
          [
            envId,
            [
              {
                instanceId,
                driver: ProviderDriverKind.make("codex"),
                displayName: "Codex",
                enabled: true,
                installed: true,
                version: null,
                status: "ready",
                auth: { status: "authenticated" },
                checkedAt: "2026-12-19T00:00:00.000Z",
                models: [],
                slashCommands: [],
                skills: [],
              },
            ],
          ],
        ]),
      ),
      Atom.initialValue(environmentThreadShells.quietThreadShellsAtom, input.shells),
      Atom.initialValue(environmentThreadShells.quietThreadShellAtom(ref), homeShell),
      Atom.initialValue(
        orchestrationEnvironment.archivedShellSnapshot({ environmentId: envId, input: {} }),
        AsyncResult.success({
          projects: projects.map((project) => ({
            id: project.id,
            title: project.title,
            workspaceRoot: project.workspaceRoot,
            isScratch: project.isScratch,
            archivedAt: project.archivedAt,
            defaultModelSelection: project.defaultModelSelection,
            scripts: project.scripts,
            createdAt: DateTime.makeUnsafe("2026-12-19T00:00:00.000Z"),
            updatedAt: DateTime.makeUnsafe("2026-12-19T00:00:00.000Z"),
          })),
          threads: input.archivedThreads ?? [],
        }) as never,
      ),
    ],
  });
}

function renderWithRouterAndRegistry(registry: AtomRegistry.AtomRegistry, ui: React.ReactNode) {
  const rootRoute = createRootRoute({ component: () => ui });
  const threadRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/$environmentId/$threadId",
    component: () => null,
  });
  const settingsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/settings/collaboration",
    component: () => null,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([threadRoute, settingsRoute]),
    history: createMemoryHistory({ initialEntries: [`/${envId}/${homeThreadId}`] }),
  });
  return {
    router,
    element: (
      <RegistryContext.Provider value={registry}>
        <RouterProvider router={router} />
      </RegistryContext.Provider>
    ),
  };
}

describe("BotWorkPanel", () => {
  it("renders identity card, grouped tasks, role tags, side-chat action, and collapsible settled group", async () => {
    using _panel = resetRightPanelStore();
    const attentionShell = makeShell({
      id: ThreadId.make("t-attn"),
      projectId: projectAId,
      title: "Approve migration",
      pendingRuntimeRequest: {
        id: RuntimeRequestId.make("req-1"),
        kind: "command",
        createdAt: DateTime.makeUnsafe("2026-12-19T00:05:00.000Z"),
      },
      updatedAt: DateTime.makeUnsafe("2026-12-19T00:05:00.000Z"),
    });
    const workingShell = makeShell({
      id: ThreadId.make("t-work"),
      projectId: projectBId,
      title: "Refactor auth",
      latestRunId: RunId.make("run-1"),
      activeRunId: RunId.make("run-1"),
      status: "running",
      activityRunStatus: "running",
      activityRunStartedAt: DateTime.makeUnsafe("2026-12-19T00:04:00.000Z"),
      lineage: {
        parentThreadId: ThreadId.make("parent-1"),
        rootThreadId: ThreadId.make("parent-1"),
        relationshipToParent: "subagent",
        sideChat: false,
      },
      delegatedFrom: {
        environmentId: envId,
        threadId: ThreadId.make("parent-1"),
        title: "Parent thread",
      },
      updatedAt: DateTime.makeUnsafe("2026-12-19T00:04:00.000Z"),
    });
    const recentShell = makeShell({
      id: ThreadId.make("t-recent"),
      projectId: projectAId,
      title: "Design notes",
      updatedAt: DateTime.makeUnsafe("2026-12-19T00:03:00.000Z"),
    });
    const settledShell = makeShell({
      id: ThreadId.make("t-settled"),
      projectId: projectBId,
      title: "Old cleanup",
      settledOverride: "settled",
      updatedAt: DateTime.makeUnsafe("2026-12-18T00:00:00.000Z"),
    });

    const registry = makePanelRegistry({
      bots: { [leadBot.id]: leadBot },
      shells: [
        makeShell({ id: homeThreadId, projectId: scratchProjectId, botHomeChat: true }),
        attentionShell,
        workingShell,
        recentShell,
        settledShell,
      ],
    });
    const { router, element } = renderWithRouterAndRegistry(
      registry,
      <BotWorkPanel threadRef={scopeThreadRef(envId, homeThreadId)} />,
    );
    await using _screen = await render(element);

    await expect.element(page.getByTestId("bot-work-identity")).toBeVisible();
    await expect.element(page.getByText("Alice")).toBeVisible();
    await expect.element(page.getByText("Lead")).toBeVisible();
    await expect.element(page.getByText("Needs Attention")).toBeVisible();
    await expect.element(page.getByText("Approve migration")).toBeVisible();
    await expect
      .element(page.getByTestId("bot-work-group-info").getByText("Working").first())
      .toBeVisible();
    await expect.element(page.getByText("Refactor auth")).toBeVisible();
    await expect.element(page.getByText("Subagent")).toBeVisible();
    await expect.element(page.getByText("Main chat").first()).toBeVisible();
    await expect.element(page.getByText("Design notes")).toBeVisible();
    expect(page.getByText("Old cleanup").query()).toBeNull();

    await page.getByTestId("bot-work-settled-toggle").click();
    await expect.element(page.getByText("Old cleanup")).toBeVisible();

    await page.getByTestId("bot-work-side-chat-t-recent").click();
    const panelState = useRightPanelStore.getState().byThreadKey[`${envId}:${homeThreadId}`];
    expect(panelState?.surfaces.some((s) => s.id === "thread:t-recent")).toBe(true);

    await page.getByText("Approve migration").click();
    await vi.waitFor(() => expect(router.state.location.pathname).toBe(`/${envId}/t-attn`));
  });

  it("renders empty state when the Bot has no cross-project threads yet", async () => {
    using _panel = resetRightPanelStore();
    const registry = makePanelRegistry({
      bots: { [leadBot.id]: leadBot },
      shells: [makeShell({ id: homeThreadId, projectId: scratchProjectId, botHomeChat: true })],
    });
    const { element } = renderWithRouterAndRegistry(
      registry,
      <BotWorkPanel threadRef={scopeThreadRef(envId, homeThreadId)} />,
    );
    await using _screen = await render(element);

    await expect.element(page.getByTestId("bot-work-empty")).toBeVisible();
  });

  it("handles a deleted Bot profile gracefully", async () => {
    using _panel = resetRightPanelStore();
    const registry = makePanelRegistry({ bots: {}, shells: [] });
    const { element } = renderWithRouterAndRegistry(
      registry,
      <BotWorkPanel threadRef={scopeThreadRef(envId, homeThreadId)} />,
    );
    await using _screen = await render(element);

    await expect.element(page.getByText("Deleted")).toBeVisible();
    await expect.element(page.getByTestId("bot-work-empty")).toBeVisible();
  });

  it("loads archived project threads when expanding Settled / Archived and excludes scratch/home/duplicates", async () => {
    using _panel = resetRightPanelStore();
    const settledShell = makeShell({
      id: ThreadId.make("t-settled"),
      projectId: projectBId,
      title: "Live settled thread",
      settledOverride: "settled",
      updatedAt: DateTime.makeUnsafe("2026-12-18T00:00:00.000Z"),
    });
    const archivedProjectShell = makeShell({
      id: ThreadId.make("t-archived-proj"),
      projectId: projectAId,
      title: "Archived project thread",
      archivedAt: DateTime.makeUnsafe("2026-12-17T00:00:00.000Z"),
      updatedAt: DateTime.makeUnsafe("2026-12-17T00:00:00.000Z"),
    }).source;
    const archivedScratchShell = makeShell({
      id: ThreadId.make("t-archived-scratch"),
      projectId: scratchProjectId,
      title: "Archived scratch thread",
      archivedAt: DateTime.makeUnsafe("2026-12-17T00:00:00.000Z"),
      updatedAt: DateTime.makeUnsafe("2026-12-17T00:00:00.000Z"),
    }).source;
    const archivedHomeShell = makeShell({
      id: ThreadId.make("t-archived-home"),
      projectId: scratchProjectId,
      title: "Archived home chat",
      botHomeChat: true,
      archivedAt: DateTime.makeUnsafe("2026-12-17T00:00:00.000Z"),
      updatedAt: DateTime.makeUnsafe("2026-12-17T00:00:00.000Z"),
    }).source;
    const duplicateSettledArchived = makeShell({
      id: ThreadId.make("t-settled"),
      projectId: projectBId,
      title: "Duplicate settled archived",
      archivedAt: DateTime.makeUnsafe("2026-12-18T00:00:00.000Z"),
      updatedAt: DateTime.makeUnsafe("2026-12-18T00:00:00.000Z"),
    }).source;

    const registry = makePanelRegistry({
      bots: { [leadBot.id]: leadBot },
      shells: [
        makeShell({ id: homeThreadId, projectId: scratchProjectId, botHomeChat: true }),
        settledShell,
      ],
      archivedThreads: [
        archivedProjectShell,
        archivedScratchShell,
        archivedHomeShell,
        duplicateSettledArchived,
      ],
    });
    const { element } = renderWithRouterAndRegistry(
      registry,
      <BotWorkPanel threadRef={scopeThreadRef(envId, homeThreadId)} />,
    );
    await using _screen = await render(element);

    await page.getByTestId("bot-work-settled-toggle").click();
    await expect.element(page.getByText("Archived project thread")).toBeVisible();
    await expect.element(page.getByText("Live settled thread")).toBeVisible();
    expect(page.getByText("Archived scratch thread").query()).toBeNull();
    expect(page.getByText("Archived home chat").query()).toBeNull();
    expect(page.getByText("Duplicate settled archived").query()).toBeNull();
  });
});

describe("useBotWorkAutoOpen (Decision 2A)", () => {
  function AutoOpenHarness(props: { readonly shouldAutoOpen: boolean }) {
    useBotWorkAutoOpen({
      threadRef: scopeThreadRef(envId, homeThreadId),
      isBotHomeChat: true,
      shouldAutoOpen: props.shouldAutoOpen,
      enabled: true,
    });
    return null;
  }

  it("keeps collapsed when idle and auto-opens when active/attention exists without manual override", async () => {
    using _panel = resetRightPanelStore();
    const ref = scopeThreadRef(envId, homeThreadId);
    const key = `${envId}:${homeThreadId}`;
    await using screen = await render(<AutoOpenHarness shouldAutoOpen={false} />);
    expect(useRightPanelStore.getState().byThreadKey[key]?.isOpen ?? false).toBe(false);

    await screen.rerender(<AutoOpenHarness shouldAutoOpen={true} />);
    expect(useRightPanelStore.getState().byThreadKey[key]?.isOpen).toBe(true);
    expect(useRightPanelStore.getState().byThreadKey[key]?.activeSurfaceId).toBe("bot-work");

    // Manual close prevents auto-reopen within this session.
    await act(() => {
      useRightPanelStore.getState().close(ref);
    });
    expect(useRightPanelStore.getState().byThreadKey[key]?.isOpen).toBe(false);

    await screen.rerender(<AutoOpenHarness shouldAutoOpen={false} />);
    await screen.rerender(<AutoOpenHarness shouldAutoOpen={true} />);
    expect(useRightPanelStore.getState().byThreadKey[key]?.isOpen).toBe(false);
  });

  it("does not steal focus when another panel like subagents is already open", async () => {
    using _panel = resetRightPanelStore();
    const ref = scopeThreadRef(envId, homeThreadId);
    const key = `${envId}:${homeThreadId}`;
    useRightPanelStore.getState().openProactive(ref, { kind: "subagents", key: "s1" }, 0);
    await using _screen = await render(<AutoOpenHarness shouldAutoOpen={true} />);
    expect(useRightPanelStore.getState().byThreadKey[key]?.activeSurfaceId).toBe("subagents");
  });

  it("collapses an auto-opened bot-work panel on idle re-entry but leaves a manually opened one alone", async () => {
    using _panel = resetRightPanelStore();
    const ref = scopeThreadRef(envId, homeThreadId);
    const key = `${envId}:${homeThreadId}`;
    useRightPanelStore.getState().openProactive(ref, { kind: "bot-work", key: "auto" }, 0);
    expect(useRightPanelStore.getState().byThreadKey[key]?.isOpen).toBe(true);

    await using screen = await render(<AutoOpenHarness shouldAutoOpen={false} />);
    expect(useRightPanelStore.getState().byThreadKey[key]?.isOpen).toBe(false);

    // Manually opening clears proactiveBotWorkKey so idle never closes it.
    await act(() => {
      useRightPanelStore.getState().open(ref, "bot-work");
    });
    expect(useRightPanelStore.getState().byThreadKey[key]?.isOpen).toBe(true);
    expect(useRightPanelStore.getState().byThreadKey[key]?.proactiveBotWorkKey).toBeUndefined();

    await screen.rerender(<AutoOpenHarness shouldAutoOpen={true} />);
    await screen.rerender(<AutoOpenHarness shouldAutoOpen={false} />);
    expect(useRightPanelStore.getState().byThreadKey[key]?.isOpen).toBe(true);
  });
});
