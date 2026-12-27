import { RegistryContext } from "@effect/atom-react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import type { EnvironmentServerConfig } from "@t3tools/client-runtime/connection";
import { isBotHomeChatThread } from "@t3tools/client-runtime/state/bot-home-work-view";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { presentThreadShell } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ProjectId, RunId, RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { BotId, CollaborationBotProfile } from "@t3tools/contracts/bot";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import * as DateTime from "effect/DateTime";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import "~/index.css";
import { botHomeEnvironment, botHomeResetKey, useBotHomeResetStore } from "../../state/botHome";
import { makeThreadFixture } from "../../test-fixtures";
import { SidebarBotsSection } from "./SidebarBotsSection";
import type { SidebarProviderEntry } from "./sidebarProviderEntries";

const envId = EnvironmentId.make("env-1");
const projectId = ProjectId.make("proj-1");
const scratchProjectId = ProjectId.make("proj-scratch");
const instanceId = ProviderInstanceId.make("codex");
const existingHomeThreadId = ThreadId.make("home-alice");

const formalAlice: CollaborationBotProfile = {
  id: "alice" as BotId,
  name: "Alice",
  role: "Lead",
  roleKind: "lead",
  enabled: true,
  favorited: true,
  modelBinding: "fixed",
  modelSelection: { instanceId, model: "gpt-5.4" },
  memoryMode: "persistent",
  avatar: { mode: "preset", presetId: "claude" },
  specialties: [],
  mountedSkills: [],
  updatedAt: "2026-12-19T00:00:00.000Z",
};

const formalBob: CollaborationBotProfile = {
  ...formalAlice,
  id: "bob" as BotId,
  name: "Bob",
  favorited: false,
};

const ephemeralHelper: CollaborationBotProfile = {
  ...formalAlice,
  id: "temp" as BotId,
  name: "Temp Helper",
  memoryMode: "ephemeral",
};

const disabledBot: CollaborationBotProfile = {
  ...formalAlice,
  id: "disabled" as BotId,
  name: "Disabled Bot",
  enabled: false,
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
  makeProject(projectId, "Alpha", "/repo/alpha", false),
];

const providerEntriesByEnvironment = new Map<string, ReadonlyMap<string, SidebarProviderEntry>>([
  [
    envId,
    new Map([
      [
        instanceId,
        {
          instanceId,
          driverKind: ProviderDriverKind.make("codex"),
          enabled: true,
          displayName: "Codex",
          models: [],
        },
      ],
    ]),
  ],
]);

function makeConfig(
  botModeEnabled: boolean,
  bots: Record<string, CollaborationBotProfile>,
): ReadonlyMap<EnvironmentId, EnvironmentServerConfig> {
  return new Map([
    [
      envId,
      {
        settings: {
          ...DEFAULT_SERVER_SETTINGS,
          botModeEnabled,
          collaboration: {
            ...DEFAULT_SERVER_SETTINGS.collaboration,
            bots,
          },
        },
      } as unknown as EnvironmentServerConfig,
    ],
  ]);
}

function resetBotsCollapseStorage(): Disposable {
  window.localStorage.removeItem("t3code:sidebar:bots-expanded");
  return {
    [Symbol.dispose]() {
      window.localStorage.removeItem("t3code:sidebar:bots-expanded");
    },
  };
}

function makeRegistry(permissions = { open: true, reset: true }) {
  return AtomRegistry.make({
    initialValues: [
      Atom.initialValue(botHomeEnvironment.openHomeThread.permissionAtom(envId), permissions.open),
      Atom.initialValue(
        botHomeEnvironment.resetHomeThread.permissionAtom(envId),
        permissions.reset,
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
    history: createMemoryHistory({ initialEntries: ["/"] }),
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

describe("SidebarBotsSection", () => {
  it("renders nothing when botModeEnabled is false", async () => {
    using _storage = resetBotsCollapseStorage();
    const { element } = renderWithRouterAndRegistry(
      makeRegistry(),
      <SidebarBotsSection
        connectedEnvironmentIds={[envId]}
        serverConfigs={makeConfig(false, { [formalAlice.id]: formalAlice })}
        environmentLabelById={new Map()}
        providerEntriesByEnvironment={providerEntriesByEnvironment}
        threads={[]}
        projects={projects}
        routeThreadRef={null}
      />,
    );
    await using _screen = await render(element);
    expect(page.getByTestId("sidebar-bots-section").query()).toBeNull();
  });

  it("shows only enabled formal bots, persists collapse state, and badges attention/working counts", async () => {
    using _storage = resetBotsCollapseStorage();
    const homeBase = makeThreadFixture({ environmentId: envId, projectId: scratchProjectId });
    const homeShell = presentThreadShell(
      envId,
      {
        ...homeBase.source,
        id: existingHomeThreadId,
        botId: formalAlice.id,
        botHomeChat: true,
      },
      null,
    );
    const workBase = makeThreadFixture({ environmentId: envId, projectId });
    const attnShell = presentThreadShell(
      envId,
      {
        ...workBase.source,
        id: ThreadId.make("t-attn"),
        botId: formalAlice.id,
        pendingRuntimeRequest: {
          id: RuntimeRequestId.make("req-1"),
          kind: "command",
          createdAt: DateTime.makeUnsafe("2026-12-19T00:05:00.000Z"),
        },
      },
      null,
    );
    const workShell = presentThreadShell(
      envId,
      {
        ...workBase.source,
        id: ThreadId.make("t-work"),
        botId: formalAlice.id,
        latestRunId: RunId.make("run-1"),
        activeRunId: RunId.make("run-1"),
        status: "running",
        activityRunStatus: "running",
        activityRunStartedAt: DateTime.makeUnsafe("2026-12-19T00:04:00.000Z"),
      },
      null,
    );

    expect(isBotHomeChatThread(homeShell)).toBe(true);
    expect(isBotHomeChatThread(attnShell)).toBe(false);

    const { router, element } = renderWithRouterAndRegistry(
      makeRegistry(),
      <SidebarBotsSection
        connectedEnvironmentIds={[envId]}
        serverConfigs={makeConfig(true, {
          [formalAlice.id]: formalAlice,
          [formalBob.id]: formalBob,
          [ephemeralHelper.id]: ephemeralHelper,
          [disabledBot.id]: disabledBot,
        })}
        environmentLabelById={new Map()}
        providerEntriesByEnvironment={providerEntriesByEnvironment}
        threads={[homeShell, attnShell, workShell]}
        projects={projects}
        routeThreadRef={null}
      />,
    );
    await using _screen = await render(element);

    await expect.element(page.getByTestId("sidebar-bots-section")).toBeVisible();
    await expect.element(page.getByTestId("sidebar-bot-row-alice")).toBeVisible();
    await expect.element(page.getByTestId("sidebar-bot-row-bob")).toBeVisible();
    expect(page.getByTestId("sidebar-bot-row-temp").query()).toBeNull();
    expect(page.getByTestId("sidebar-bot-row-disabled").query()).toBeNull();
    await expect.element(page.getByTestId("sidebar-bot-attention-alice")).toBeVisible();
    await expect.element(page.getByTestId("sidebar-bot-active-count-alice")).toHaveTextContent("2");

    // Clicking existing Home Chat navigates directly.
    await page.getByTestId("sidebar-bot-row-alice").getByRole("button").first().click();
    await vi.waitFor(() =>
      expect(router.state.location.pathname).toBe(`/${envId}/${existingHomeThreadId}`),
    );

    // Collapse toggle persists to localStorage.
    await page.getByTestId("sidebar-bots-toggle").click();
    expect(page.getByTestId("sidebar-bot-row-alice").query()).toBeNull();
    expect(window.localStorage.getItem("t3code:sidebar:bots-expanded")).toBe("false");
  });

  it("shows empty state hint when botModeEnabled is true with no formal bots", async () => {
    using _storage = resetBotsCollapseStorage();
    const { router, element } = renderWithRouterAndRegistry(
      makeRegistry(),
      <SidebarBotsSection
        connectedEnvironmentIds={[envId]}
        serverConfigs={makeConfig(true, { [ephemeralHelper.id]: ephemeralHelper })}
        environmentLabelById={new Map()}
        providerEntriesByEnvironment={providerEntriesByEnvironment}
        threads={[]}
        projects={projects}
        routeThreadRef={null}
      />,
    );
    await using _screen = await render(element);

    const empty = page.getByTestId("sidebar-bots-empty");
    await expect.element(empty).toBeVisible();
    await empty.click();
    await vi.waitFor(() => expect(router.state.location.pathname).toBe("/settings/collaboration"));
  });

  it("disables lazy Home Chat creation when openHomeThread permission is false", async () => {
    using _storage = resetBotsCollapseStorage();
    const { element } = renderWithRouterAndRegistry(
      makeRegistry({ open: false, reset: false }),
      <SidebarBotsSection
        connectedEnvironmentIds={[envId]}
        serverConfigs={makeConfig(true, { [formalBob.id]: formalBob })}
        environmentLabelById={new Map()}
        providerEntriesByEnvironment={providerEntriesByEnvironment}
        threads={[]}
        projects={projects}
        routeThreadRef={null}
      />,
    );
    await using _screen = await render(element);

    const button = page.getByTestId("sidebar-bot-row-bob").getByRole("button").first();
    await expect.element(button).toBeDisabled();
  });

  it("disables a Bot row while another surface holds the shared reset lock", async () => {
    using _storage = resetBotsCollapseStorage();
    const resetKey = botHomeResetKey(envId, formalBob.id);
    useBotHomeResetStore.getState().tryAcquire(resetKey);
    using _release = {
      [Symbol.dispose]() {
        useBotHomeResetStore.getState().release(resetKey);
      },
    };
    const { element } = renderWithRouterAndRegistry(
      makeRegistry(),
      <SidebarBotsSection
        connectedEnvironmentIds={[envId]}
        serverConfigs={makeConfig(true, { [formalBob.id]: formalBob })}
        environmentLabelById={new Map()}
        providerEntriesByEnvironment={providerEntriesByEnvironment}
        threads={[]}
        projects={projects}
        routeThreadRef={null}
      />,
    );
    await using _screen = await render(element);

    const button = page.getByTestId("sidebar-bot-row-bob").getByRole("button").first();
    await expect.element(button).toBeDisabled();
  });

  it("prompts for confirmation before resetting a Bot Home Chat from the row menu", async () => {
    using _storage = resetBotsCollapseStorage();
    const { element } = renderWithRouterAndRegistry(
      makeRegistry(),
      <SidebarBotsSection
        connectedEnvironmentIds={[envId]}
        serverConfigs={makeConfig(true, { [formalAlice.id]: formalAlice })}
        environmentLabelById={new Map()}
        providerEntriesByEnvironment={providerEntriesByEnvironment}
        threads={[]}
        projects={projects}
        routeThreadRef={null}
      />,
    );
    await using _screen = await render(element);

    await page.getByRole("button", { name: /Bot actions for Alice/i }).click();
    await page.getByRole("menuitem", { name: /Reset conversation/i }).click();
    await expect.element(page.getByTestId("bot-home-reset-dialog")).toBeVisible();
    await expect.element(page.getByText(/Active and queued work/i)).toBeVisible();
    await expect.element(page.getByText(/SOUL and memory are kept/i)).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect.element(page.getByTestId("bot-home-reset-dialog")).not.toBeInTheDocument();
  });
});
