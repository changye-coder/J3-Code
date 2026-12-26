import "~/index.css";
import { EnvironmentId, NodeId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadFamily } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

const state = vi.hoisted(() => {
  let revision = 0;
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  const snapshot = () => revision;
  const bump = () => {
    revision += 1;
    for (const listener of listeners) listener();
  };
  return {
    subscribe,
    snapshot,
    bump,
    projection: null as unknown,
    commandSucceeds: false,
    relatedShells: [] as unknown[],
    remoteShells: new Map<
      string,
      {
        title: string;
        source?: unknown;
        pendingSubagentRequest?: string | null;
        remoteWorking?: boolean;
      }
    >(),
    connectedEnvironment: null as EnvironmentId | null,
    family: null as OrchestrationV2ThreadFamily | null,
    familyQuery: {},
    dispatchHistoryQuery: {},
    dispatchHistoryError: null as string | null,
    dispatchHistoryRetries: 0,
    familyRequests: 0,
    familyAtom: {},
    descendantShells: [] as unknown[],
    reopenedRemoteTasks: new Set<NodeId>(),
    providers: new Map<EnvironmentId, ReadonlyArray<ServerProvider>>(),
    threadTitles: {} as Record<string, string>,
    threadTitlesLookup: "settled" as "settled" | "pending" | "failed",
    archivedThreads: [] as unknown[],
    serverSettings: null as {
      readonly botModeEnabled?: boolean;
      readonly collaboration?: { readonly bots?: Record<string, unknown> };
    } | null,
  };
});

vi.mock(import("../../state/query"), async (original) => ({
  ...(await original()),
  useEnvironmentQuery: ((atom: unknown) => {
    if (atom === state.dispatchHistoryQuery) {
      return {
        data: null,
        isSuccess: state.dispatchHistoryError === null,
        isPending: false,
        error: state.dispatchHistoryError,
        refresh: () => {
          state.dispatchHistoryRetries += 1;
        },
      };
    }
    if (atom === state.familyQuery) {
      state.familyRequests += 1;
    }
    return atom === null
      ? { data: null, isSuccess: false, isPending: false }
      : atom === state.familyQuery || state.threadTitlesLookup === "settled"
        ? {
            data: atom === state.familyQuery ? state.family : state.threadTitles,
            isSuccess: true,
            isPending: false,
            error: null,
          }
        : {
            data: null,
            isSuccess: false,
            isPending: state.threadTitlesLookup === "pending",
            error: state.threadTitlesLookup === "failed" ? "Lookup failed" : null,
          };
  }) as never,
}));

vi.mock(import("../../state/orchestration"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    orchestrationEnvironment: {
      ...actual.orchestrationEnvironment,
      threadFamily: () => state.familyQuery as never,
      subagentDispatchSummaries: () => state.dispatchHistoryQuery as never,
    },
  };
});

vi.mock(import("@effect/atom-react"), async (original) => ({
  ...(await original()),
  useAtomValue: ((atom: unknown) =>
    atom === state.familyAtom
      ? state.family !== null
        ? AsyncResult.success(state.family)
        : state.descendantShells.length > 0
          ? AsyncResult.success({ threads: state.descendantShells })
          : AsyncResult.initial()
      : false) as never,
}));

vi.mock(import("../../state/entities"), async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useReopenedRemoteTasks: () => {
      useSyncExternalStore(state.subscribe, state.snapshot);
      return state.reopenedRemoteTasks;
    },
    useQuietThreadShell: ((ref: { environmentId: EnvironmentId; threadId: ThreadId } | null) => {
      useSyncExternalStore(state.subscribe, state.snapshot);
      return ref ? (state.remoteShells.get(`${ref.environmentId}/${ref.threadId}`) ?? null) : null;
    }) as never,
    useQuietThreadShellSelector: ((
      ref: { environmentId: EnvironmentId; threadId: ThreadId } | null,
      select: (shell: { title: string } | null) => unknown,
    ) => {
      useSyncExternalStore(state.subscribe, state.snapshot);
      return select(
        ref ? (state.remoteShells.get(`${ref.environmentId}/${ref.threadId}`) ?? null) : null,
      );
    }) as never,
    useQuietThreadProjection: ((ref: unknown) => {
      useSyncExternalStore(state.subscribe, state.snapshot);
      return ref === null ? null : { projection: state.projection };
    }) as never,
    useThreadRelationshipShells: (() => {
      useSyncExternalStore(state.subscribe, state.snapshot);
      return state.projection === null
        ? []
        : [(state.projection as { thread: unknown }).thread, ...state.relatedShells];
    }) as never,
    useDescendantSubagentShells: (() => {
      useSyncExternalStore(state.subscribe, state.snapshot);
      return state.descendantShells;
    }) as never,
    useRemoteSubagentShells: (() => {
      useSyncExternalStore(state.subscribe, state.snapshot);
      const map = new Map<string, unknown>();
      for (const [key, shell] of state.remoteShells.entries()) {
        const [remoteEnvId, remoteThreadId] = key.split("/");
        if (
          remoteEnvId &&
          remoteThreadId &&
          remoteEnvId === state.connectedEnvironment &&
          shell.source !== undefined
        ) {
          map.set(`remote:${remoteEnvId}:${remoteThreadId}`, shell);
        }
      }
      return map;
    }) as never,
    useServerConfigs: (() => {
      const config = state.serverSettings === null ? {} : { settings: state.serverSettings };
      return new Map([
        [EnvironmentId.make("environment"), config],
        [EnvironmentId.make("local"), config],
      ]);
    }) as never,
    useServerConfig: ((envId: EnvironmentId | null | undefined) => {
      if (envId !== EnvironmentId.make("environment") && envId !== EnvironmentId.make("local")) {
        return undefined;
      }
      return state.serverSettings === null ? {} : { settings: state.serverSettings };
    }) as never,
    readThreadShell: (() => null) as never,
    useProjects: (() => []) as never,
    useHiddenThreadKeys: (() => new Set()) as never,
    useAnyEnvironmentHiding: (() => false) as never,
    useThreadHasSubagents: (() => false) as never,
  };
});
vi.mock(import("../ThreadRouteView"), () => ({
  useOpenThreadFamily: () => {},
}));
vi.mock(import("../../state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: () => true,
}));
vi.mock(import("../../state/threads"), () => ({
  threadEnvironment: {
    mergeBack: {},
    stopSession: {},
    interruptTurn: {},
  } as never,
  threadFamilies: {
    familyAtom: () => state.familyAtom as never,
    refresh: () => {},
  } as never,
}));
vi.mock(import("../../state/environments"), () => ({
  // The click rule reads the client setting, whose module asks for these.
  useEnvironments: (() => []) as never,
  usePrimaryEnvironment: (() => null) as never,
  useEnvironmentLabel: ((id: EnvironmentId | null) =>
    id !== null && id === state.connectedEnvironment ? "Linked machine" : null) as never,
  useEnvironmentConnected: ((id: EnvironmentId | null) =>
    id !== null && id === state.connectedEnvironment) as never,
  useEnvironmentProvidersIgnoringCheckedAt: () => state.providers,
}));
vi.mock(import("../../state/peerLinks"), () => ({
  peerLinkEnvironment: { readThread: {} } as never,
  useLinkedEnvironments: (() => new Map()) as never,
}));
vi.mock(import("../../lib/archivedThreadsState"), () => ({
  useArchivedThreadSnapshots: (() => ({
    snapshots: [{ environmentId: "environment", snapshot: { threads: state.archivedThreads } }],
  })) as never,
}));
vi.mock(import("../../state/use-atom-command"), () => ({
  useAtomCommand: (() => async () =>
    state.commandSucceeds
      ? AsyncResult.success(undefined)
      : AsyncResult.failure(Cause.fail(new Error("Connection lost")))) as never,
}));

import { scopeThreadRef } from "@t3tools/client-runtime/environment";

import { render } from "../../../test/render";
import {
  ARCHIVED_SUBAGENTS_STORAGE_KEY,
  useArchivedSubagentsStore,
} from "../../archivedSubagentsStore";
import { isMacPlatform } from "../../lib/utils";
import { selectThreadRightPanelState, useRightPanelStore } from "../../rightPanelStore";
import { makeThreadProjectionFixture } from "../../test-fixtures";
import { ToastProvider } from "../ui/toast";
import { ThreadRelationshipsPanel } from "./ThreadRelationshipsControl";
import { SubagentsFlowTab } from "./SubagentsFlowTab";
import { ThreadSubagentsPanel } from "./ThreadSubagentsPanel";

const environmentId = EnvironmentId.make("environment");
const threadId = ThreadId.make("fork");

function setup() {
  localStorage.removeItem(ARCHIVED_SUBAGENTS_STORAGE_KEY);
  useArchivedSubagentsStore.setState({ byThreadKey: {} });
  useRightPanelStore.setState(useRightPanelStore.getInitialState());
  state.commandSucceeds = false;
  state.relatedShells = [];
  state.descendantShells = [];
  state.reopenedRemoteTasks = new Set();
  state.remoteShells.clear();
  state.connectedEnvironment = null;
  state.family = null;
  state.familyRequests = 0;
  state.dispatchHistoryError = null;
  state.dispatchHistoryRetries = 0;
  state.providers = new Map();
  state.threadTitles = { source: "Source" };
  state.threadTitlesLookup = "settled";
  state.archivedThreads = [];
  state.serverSettings = null;
  state.projection = {
    thread: {
      id: threadId,
      title: "Fork",
      activeProviderThreadId: null,
      lineage: { parentThreadId: ThreadId.make("source"), relationshipToParent: "fork" },
      forkedFrom: null,
    },
    runs: [{ id: "run", ordinal: 1, status: "completed" }],
    subagents: [],
    contextTransfers: [],
    providerThreads: [],
    providerSessions: [{ id: "session", status: "ready" }],
  };
}

it.each([["merge", "Could not merge back"]])(
  "clears the previous %s error after a successful retry",
  async (action, title) => {
    setup();
    await using screen = await render(
      <ToastProvider timeout={0}>
        <ThreadRelationshipsPanel
          environmentId={environmentId}
          threadId={threadId}
          showLineage
          showSideChats
        />
      </ToastProvider>,
      { router: "/environment/fork" },
    );

    const runAction = async () => {
      if (action === "merge") {
        await screen.getByRole("button", { name: "Merge back to source conversation" }).click();
      } else {
        await screen.getByRole("button", { name: "More thread actions" }).click();
        await page.getByRole("menuitem", { name: "Disconnect agent session" }).click();
      }
    };

    await runAction();
    await expect.element(page.getByText(title, { exact: true })).toBeVisible();
    expect(screen.router?.state.location.pathname).toBe("/environment/fork");

    state.commandSucceeds = true;
    await runAction();

    await expect.element(page.getByText(title, { exact: true })).not.toBeInTheDocument();
    await vi.waitFor(() => {
      expect(screen.router?.state.location.pathname).toBe(
        action === "merge" ? "/environment/source" : "/environment/fork",
      );
    });
    if (action === "disconnect") {
      await expect
        .element(screen.getByRole("button", { name: "More thread actions" }))
        .toBeEnabled();
    }
  },
);

it("waits for the title lookup before showing a transfer whose thread has no shell", async () => {
  setup();
  const deletedSideChat = "deleted-side-chat";
  state.projection = {
    ...(state.projection as object),
    contextTransfers: [
      {
        sourceThreadId: threadId,
        targetThreadId: ThreadId.make(deletedSideChat),
        status: "completed",
      },
    ],
  };
  const panel = (
    <ThreadRelationshipsPanel
      environmentId={environmentId}
      threadId={threadId}
      showLineage
      showSideChats
    />
  );

  state.threadTitlesLookup = "pending";
  const pending = await render(panel);
  await expect.element(pending.getByText("source", { exact: true })).toBeVisible();
  expect(pending.container.textContent).not.toContain(deletedSideChat);
  await pending[Symbol.asyncDispose]();

  state.threadTitlesLookup = "failed";
  await using failed = await render(panel);
  await expect.element(failed.getByText(deletedSideChat, { exact: true })).toBeVisible();
});

it("opens an idle child beside the thread, and in its place with the modifier", async () => {
  setup();
  const projection = makeThreadProjectionFixture();
  const childId = ThreadId.make("omitted-child");
  const environmentId = EnvironmentId.make("local");
  state.projection = {
    ...projection,
    subagents: [
      {
        id: NodeId.make("agent"),
        threadId: projection.thread.id,
        runId: null,
        parentNodeId: NodeId.make("parent"),
        origin: "app_owned",
        createdBy: "agent",
        driver: "codex",
        providerInstanceId: projection.thread.providerInstanceId,
        providerThreadId: null,
        childThreadId: childId,
        nativeTaskRef: null,
        prompt: "Inspect the change",
        title: "Idle child",
        model: null,
        status: "completed",
        result: null,
        startedAt: null,
        completedAt: projection.thread.updatedAt,
        updatedAt: projection.thread.updatedAt,
      },
    ],
  };
  await using screen = await render(
    <ThreadRelationshipsPanel
      environmentId={environmentId}
      threadId={projection.thread.id}
      showLineage
      showSideChats
    />,
  );
  await screen.getByRole("button", { name: /Previous agents/ }).click();
  const child = screen.getByRole("button", { name: /^Idle child/ });
  await expect.element(child).toBeEnabled();
  const panelRef = scopeThreadRef(environmentId, projection.thread.id);
  const panel = () =>
    selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, panelRef);
  await child.click();
  expect(panel()).toMatchObject({
    isOpen: true,
    activeSurfaceId: "thread:omitted-child",
    surfaces: [{ kind: "thread", threadId: childId }],
  });
  expect(screen.router?.state.location.pathname).toBe("/");
  // Idle children can be omitted from the shell; the route loads the child's own detail.
  await child.click({ modifiers: [isMacPlatform(navigator.platform) ? "Meta" : "Control"] });
  await vi.waitFor(() =>
    expect(screen.router?.state.location.pathname).toBe("/local/omitted-child"),
  );
  expect(panel().surfaces).toHaveLength(1);
});

it("archives and restores finished subagents across Previous agents and Subagents panel with persistence and new-round recovery", async () => {
  setup();
  const projection = makeThreadProjectionFixture();
  const envId = EnvironmentId.make("local");
  const doneChild = ThreadId.make("child-done");
  const failedChild = ThreadId.make("child-failed");
  const runningChild = ThreadId.make("child-running");

  const makeAgent = (overrides: {
    id: string;
    childThreadId: ThreadId;
    title: string;
    status: "completed" | "failed" | "running";
    result?: string | null;
    updatedAt?: typeof projection.thread.updatedAt;
  }) => ({
    id: NodeId.make(overrides.id),
    threadId: projection.thread.id,
    runId: null,
    parentNodeId: NodeId.make("parent"),
    origin: "app_owned" as const,
    createdBy: "agent" as const,
    driver: "codex" as const,
    providerInstanceId: projection.thread.providerInstanceId,
    providerThreadId: null,
    childThreadId: overrides.childThreadId,
    nativeTaskRef: null,
    prompt: "Run task",
    title: overrides.title,
    model: null,
    status: overrides.status,
    result: overrides.result ?? null,
    startedAt: projection.thread.createdAt,
    completedAt:
      overrides.status === "running" ? null : (overrides.updatedAt ?? projection.thread.updatedAt),
    updatedAt: overrides.updatedAt ?? projection.thread.updatedAt,
  });

  state.projection = {
    ...projection,
    subagents: [
      makeAgent({
        id: "a-done",
        childThreadId: doneChild,
        title: "Done worker",
        status: "completed",
      }),
      makeAgent({
        id: "a-failed",
        childThreadId: failedChild,
        title: "Quota failed worker",
        status: "failed",
        result: "You have reached your Antigravity quota for this period.",
      }),
      makeAgent({
        id: "a-running",
        childThreadId: runningChild,
        title: "Active worker",
        status: "running",
      }),
    ],
  };

  const ui = () => {
    state.bump();
    return (
      <div>
        <section data-testid="relationships-host">
          <ThreadRelationshipsPanel
            environmentId={envId}
            threadId={projection.thread.id}
            showLineage
            showSideChats
          />
        </section>
        <section data-testid="subagents-host">
          <ThreadSubagentsPanel threadRef={scopeThreadRef(envId, projection.thread.id)} />
        </section>
      </div>
    );
  };

  await using screen = await render(ui());
  const rel = screen.getByTestId("relationships-host");
  const panel = screen.getByTestId("subagents-host");

  // Running worker never gets an Archive button.
  await expect
    .element(rel.getByRole("button", { name: "Archive subagent Active worker" }))
    .not.toBeInTheDocument();
  await expect
    .element(panel.getByRole("button", { name: "Archive subagent Active worker" }))
    .not.toBeInTheDocument();

  // Initial failure markers and summary counts reflect the failed worker.
  await expect
    .element(rel.getByRole("button", { name: /Previous agents.*1 failed/ }))
    .toBeVisible();
  await expect
    .element(panel.getByText(/1 working · 1 done · 1 failed · 3 subagents/))
    .toBeVisible();

  // Archive the failed worker from Previous agents.
  await rel.getByRole("button", { name: /Previous agents/ }).click();
  await rel.getByText("Quota failed worker", { exact: true }).hover();
  await rel.getByRole("button", { name: "Archive subagent Quota failed worker" }).click();

  // Both surfaces remove the failed worker from default lists, failure markers, and summary counts.
  await expect.element(rel.getByText("1 failed")).not.toBeInTheDocument();
  await expect.element(rel.getByRole("button", { name: /Archived agents/ })).toBeVisible();
  await expect.element(panel.getByText(/1 working · 1 done · 2 subagents/)).toBeVisible();
  await expect.element(panel.getByRole("button", { name: /1 archived/ })).toBeVisible();

  // Persisted to localStorage, survives store rehydration (reload), and stays isolated per thread/environment.
  const persistedRaw = localStorage.getItem(ARCHIVED_SUBAGENTS_STORAGE_KEY);
  expect(persistedRaw).toContain(failedChild);
  useArchivedSubagentsStore.setState({ byThreadKey: {} });
  localStorage.setItem(ARCHIVED_SUBAGENTS_STORAGE_KEY, persistedRaw!);
  await useArchivedSubagentsStore.persist.rehydrate();
  await expect.element(rel.getByText("1 failed")).not.toBeInTheDocument();
  await expect.element(panel.getByRole("button", { name: /1 archived/ })).toBeVisible();
  const otherThreadArchived =
    useArchivedSubagentsStore.getState().byThreadKey[`${envId}:other-thread`];
  expect(otherThreadArchived).toBeUndefined();

  // Archive the remaining finished worker from the right-side Subagents panel, then drop the running one
  // to verify the "all subagents archived" recovery path.
  await panel.getByText("Done worker", { exact: true }).hover();
  await panel.getByRole("button", { name: "Archive subagent Done worker" }).click();
  state.projection = {
    ...projection,
    subagents: [
      makeAgent({
        id: "a-done",
        childThreadId: doneChild,
        title: "Done worker",
        status: "completed",
      }),
      makeAgent({
        id: "a-failed",
        childThreadId: failedChild,
        title: "Quota failed worker",
        status: "failed",
      }),
    ],
  };
  await screen.rerender(ui());

  await expect
    .element(rel.getByRole("button", { name: /Previous agents/ }))
    .not.toBeInTheDocument();
  await expect.element(rel.getByRole("button", { name: /Archived agents/ })).toBeVisible();
  await expect.element(panel.getByText("All subagents are archived")).toBeVisible();
  await expect.element(panel.getByText("0 subagents")).toBeVisible();

  // Restore Done worker via Subagents panel's Show archived entry.
  await panel.getByRole("button", { name: "Show archived" }).click();
  await panel.getByText("Done worker", { exact: true }).hover();
  await panel.getByRole("button", { name: "Restore subagent Done worker" }).click();
  await expect.element(panel.getByText(/1 done · 1 subagent/)).toBeVisible();
  await expect.element(rel.getByRole("button", { name: /Previous agents/ })).toBeVisible();

  // A new round of activity on the still-archived failedChild makes it visible again automatically.
  state.projection = {
    ...projection,
    subagents: [
      makeAgent({
        id: "a-done",
        childThreadId: doneChild,
        title: "Done worker",
        status: "completed",
      }),
      makeAgent({
        id: "a-failed",
        childThreadId: failedChild,
        title: "Quota failed worker",
        status: "failed",
      }),
      makeAgent({
        id: "a-retried",
        childThreadId: failedChild,
        title: "Quota failed worker",
        status: "completed",
      }),
    ],
  };
  await screen.rerender(ui());

  await expect.element(panel.getByText(/2 done · 2 subagents/)).toBeVisible();
  await expect
    .element(rel.getByRole("button", { name: /Archived agents/ }))
    .not.toBeInTheDocument();
});

it("keeps both surfaces aligned when an archived parent gets a pending/running grandchild, on remote retries, and on connected remote approval", async () => {
  setup();
  const projection = makeThreadProjectionFixture();
  const envId = EnvironmentId.make("local");
  const remoteEnvId = EnvironmentId.make("remote-box");
  const childA = ThreadId.make("child-a");
  const grandchildB = ThreadId.make("grandchild-b");
  const remoteThreadId = ThreadId.make("remote-worker-1");
  const t0 = DateTime.makeUnsafe("2026-06-20T00:00:00.000Z");
  const t1 = DateTime.makeUnsafe("2026-06-20T00:01:00.000Z");
  const t2 = DateTime.makeUnsafe("2026-06-20T00:02:00.000Z");
  const t3 = DateTime.makeUnsafe("2026-06-20T00:03:00.000Z");

  const shellA = {
    ...projection.thread,
    id: childA,
    title: "Parent worker",
    lineage: {
      rootThreadId: projection.thread.id,
      parentThreadId: projection.thread.id,
      relationshipToParent: "subagent" as const,
    },
    latestRunId: RunId.make("child-a-run-1"),
    latestRunRequestedAt: t0,
    latestRunStartedAt: t0,
    latestRunCompletedAt: t1,
    activeRunId: null,
    activityRunStartedAt: null,
    activityRunStatus: null,
    status: "idle" as const,
    pendingRuntimeRequest: null,
    pendingBackgroundTasks: [],
    updatedAt: t1,
  };
  const agentA = {
    id: NodeId.make("agent-a"),
    threadId: projection.thread.id,
    runId: null,
    parentNodeId: NodeId.make("parent"),
    origin: "app_owned" as const,
    createdBy: "agent" as const,
    driver: "codex" as const,
    providerInstanceId: projection.thread.providerInstanceId,
    providerThreadId: null,
    childThreadId: childA,
    nativeTaskRef: null,
    prompt: "Coordinate work",
    title: "Parent worker",
    model: null,
    status: "completed" as const,
    result: null,
    startedAt: t0,
    completedAt: t1,
    updatedAt: t1,
  };
  const remoteChild = {
    environmentId: remoteEnvId,
    threadId: remoteThreadId,
    label: "Build box",
  };
  const remoteR1 = {
    id: NodeId.make("remote-r1"),
    threadId: projection.thread.id,
    runId: null,
    parentNodeId: NodeId.make("parent"),
    origin: "app_owned" as const,
    createdBy: "agent" as const,
    driver: "codex" as const,
    providerInstanceId: projection.thread.providerInstanceId,
    providerThreadId: null,
    childThreadId: null,
    remoteChild,
    nativeTaskRef: null,
    prompt: "Run remote build",
    title: "Remote builder",
    model: null,
    status: "failed" as const,
    result: "Quota reached",
    startedAt: t0,
    completedAt: t1,
    updatedAt: t1,
  };

  state.relatedShells = [shellA];
  state.descendantShells = [shellA];
  state.projection = {
    ...projection,
    subagents: [agentA, remoteR1],
  };

  const ui = () => {
    state.bump();
    return (
      <div>
        <section data-testid="relationships-host">
          <ThreadRelationshipsPanel
            environmentId={envId}
            threadId={projection.thread.id}
            showLineage
            showSideChats
          />
        </section>
        <section data-testid="subagents-host">
          <ThreadSubagentsPanel threadRef={scopeThreadRef(envId, projection.thread.id)} />
        </section>
      </div>
    );
  };

  await using screen = await render(ui());
  const rel = screen.getByTestId("relationships-host");
  const panel = screen.getByTestId("subagents-host");

  // Archive both Parent worker and failed Remote builder from Previous agents.
  await rel.getByRole("button", { name: /Previous agents/ }).click();
  await rel.getByText("Parent worker", { exact: true }).hover();
  await rel.getByRole("button", { name: "Archive subagent Parent worker" }).click();
  await rel.getByText("Remote builder", { exact: true }).hover();
  await rel.getByRole("button", { name: "Archive subagent Remote builder" }).click();

  await expect.element(rel.getByRole("button", { name: /Archived agents/ })).toBeVisible();
  await expect.element(panel.getByRole("button", { name: /2 archived/ })).toBeVisible();

  // Grandchild B under archived Parent worker requests approval -> both surfaces restore Parent worker
  // and block archiving it.
  const grandchildPending = {
    ...shellA,
    id: grandchildB,
    title: "Grandchild helper",
    lineage: {
      rootThreadId: projection.thread.id,
      parentThreadId: childA,
      relationshipToParent: "subagent" as const,
    },
    pendingRuntimeRequest: {
      id: "req-gc" as never,
      kind: "approval" as const,
      title: "Approve shell command",
    },
  };
  state.descendantShells = [shellA, grandchildPending];
  await screen.rerender(ui());

  await expect.element(rel.getByText("Parent worker", { exact: true })).toBeVisible();
  await expect
    .element(rel.getByRole("button", { name: "Archive subagent Parent worker" }))
    .not.toBeInTheDocument();
  await expect
    .element(panel.getByRole("button", { name: "Archive subagent Parent worker" }))
    .not.toBeInTheDocument();
  await expect.element(panel.getByRole("button", { name: /1 archived/ })).toBeVisible();

  // Remote retry r2 on the same remoteChild deduplicates r1 on both surfaces (no stale archived r1 or duplicate counts).
  const remoteR2 = {
    ...remoteR1,
    id: NodeId.make("remote-r2"),
    status: "completed" as const,
    result: "Build green",
    startedAt: t2,
    completedAt: t3,
    updatedAt: t3,
  };
  state.projection = {
    ...projection,
    subagents: [agentA, remoteR1, remoteR2],
  };
  await screen.rerender(ui());

  await expect
    .element(rel.getByRole("button", { name: /Archived agents/ }))
    .not.toBeInTheDocument();
  await expect.element(panel.getByRole("button", { name: /archived/ })).not.toBeInTheDocument();
  await expect.element(panel.getByText(/2 done · 1 idle · 3 subagents/)).toBeVisible();
  await expect
    .element(rel.getByRole("button", { name: "Archive subagent Remote builder" }))
    .toBeInTheDocument();

  // Connected remote thread asks for approval -> neither surface allows archiving it.
  state.connectedEnvironment = remoteEnvId;
  state.remoteShells.set(`${remoteEnvId}/${remoteThreadId}`, {
    title: "Remote builder",
    source: {
      ...shellA,
      id: remoteThreadId,
      title: "Remote builder",
      lineage: {
        rootThreadId: remoteThreadId,
        parentThreadId: null,
        relationshipToParent: null,
      },
      pendingRuntimeRequest: {
        id: "req-remote-approval" as never,
        kind: "approval" as const,
        title: "Approve remote deploy",
      },
    },
  });
  await screen.rerender(ui());

  await expect
    .element(rel.getByRole("button", { name: "Archive subagent Remote builder" }))
    .not.toBeInTheDocument();
  await expect
    .element(panel.getByRole("button", { name: "Archive subagent Remote builder" }))
    .not.toBeInTheDocument();
  await expect.element(rel.getByText(/Needs approval/)).toBeVisible();
  await expect.element(panel.getByText("Needs approval").nth(0)).toBeVisible();
  await expect.element(panel.getByText("Needs approval").nth(1)).toBeVisible();
  expect(
    panel.element().querySelector(`[data-subagent-panel-row="${grandchildB}"]`)?.textContent,
  ).toContain("Needs approval");
  expect(
    panel
      .element()
      .querySelector(`[data-subagent-panel-row="remote:${remoteEnvId}:${remoteThreadId}"]`)
      ?.textContent,
  ).toContain("Needs approval");
  await expect.element(panel.getByText(/1 working · 1 done · 1 idle · 3 subagents/)).toBeVisible();
});

it("loads family while collapsed only for archived omitted children so direct follow-ups exit archived immediately", async () => {
  setup();
  const projection = makeThreadProjectionFixture();
  const envId = EnvironmentId.make("local");
  const childId = ThreadId.make("omitted-idle-child");
  const t0 = DateTime.makeUnsafe("2026-06-20T00:00:00.000Z");
  const t1 = DateTime.makeUnsafe("2026-06-20T00:01:00.000Z");
  const t2 = DateTime.makeUnsafe("2026-06-20T00:02:00.000Z");
  const t3 = DateTime.makeUnsafe("2026-06-20T00:03:00.000Z");

  state.projection = {
    ...projection,
    subagents: [
      {
        id: NodeId.make("a-omitted"),
        threadId: projection.thread.id,
        runId: null,
        parentNodeId: NodeId.make("parent"),
        origin: "app_owned",
        createdBy: "agent",
        driver: "codex",
        providerInstanceId: projection.thread.providerInstanceId,
        providerThreadId: null,
        childThreadId: childId,
        nativeTaskRef: null,
        prompt: "Inspect code",
        title: "Omitted child",
        model: null,
        status: "completed",
        result: null,
        startedAt: t0,
        completedAt: t1,
        updatedAt: t1,
      },
    ],
  };

  // Without archive history, keeping Previous agents collapsed must NOT query threadFamily.
  await using unarchivedScreen = await render(
    <ThreadRelationshipsPanel
      environmentId={envId}
      threadId={projection.thread.id}
      showLineage
      showSideChats
    />,
  );
  await expect
    .element(unarchivedScreen.getByRole("button", { name: /Previous agents/ }))
    .toBeVisible();
  expect(state.familyRequests).toBe(0);

  // With archive history for the omitted child, a direct follow-up run in family restores it while collapsed.
  state.family = {
    snapshotSequence: 1,
    threads: [
      {
        ...projection.thread,
        id: childId,
        title: "Omitted child",
        lineage: {
          rootThreadId: projection.thread.id,
          parentThreadId: projection.thread.id,
          relationshipToParent: "subagent",
        },
        latestRunId: RunId.make("direct-run-2"),
        latestRunRequestedAt: t2,
        latestRunStartedAt: t2,
        latestRunCompletedAt: t3,
        activeRunId: null,
        activityRunStartedAt: null,
        activityRunStatus: null,
        status: "idle",
        pendingRuntimeRequest: null,
        latestVisibleMessage: null,
        latestUserMessageAt: null,
        hasActionableProposedPlan: false,
        pendingBackgroundTasks: [],
        itemCount: 1,
        visibleItemCount: 1,
        updatedAt: t3,
      },
    ],
  };
  useArchivedSubagentsStore
    .getState()
    .archiveSubagent(scopeThreadRef(envId, projection.thread.id), `thread:${childId}`, {
      activityAtMs: DateTime.toEpochMillis(t1),
      subagentId: "a-omitted",
      latestRunId: "direct-run-1",
    });
  await unarchivedScreen.rerender(
    <ThreadRelationshipsPanel
      environmentId={envId}
      threadId={projection.thread.id}
      showLineage
      showSideChats
    />,
  );

  expect(state.familyRequests).toBeGreaterThan(0);
  await expect
    .element(unarchivedScreen.getByRole("button", { name: /Archived agents/ }))
    .not.toBeInTheDocument();
  await expect
    .element(unarchivedScreen.getByRole("button", { name: /Previous agents.*1/ }))
    .toBeVisible();
});

it("preserves archived subagents across concurrent window writes and syncs on storage events", async () => {
  setup();
  const envId = EnvironmentId.make("local");
  const parentRef = scopeThreadRef(envId, ThreadId.make("parent-sync"));
  const parentKey = `${envId}:parent-sync`;
  const entryA = { activityAtMs: 1000, subagentId: "a1", latestRunId: "r1" };
  const entryB = { activityAtMs: 2000, subagentId: "b1", latestRunId: "r2" };

  // Window A archives item A.
  useArchivedSubagentsStore.getState().archiveSubagent(parentRef, "thread:a", entryA);
  const persistedAfterA = window.localStorage.getItem(ARCHIVED_SUBAGENTS_STORAGE_KEY);
  expect(persistedAfterA).toContain("thread:a");

  // Simulate Window B still holding a stale empty in-memory state when archiving item B.
  useArchivedSubagentsStore.setState({ byThreadKey: {} });
  window.localStorage.setItem(ARCHIVED_SUBAGENTS_STORAGE_KEY, persistedAfterA!);
  useArchivedSubagentsStore.getState().archiveSubagent(parentRef, "thread:b", entryB);

  expect(useArchivedSubagentsStore.getState().byThreadKey[parentKey]).toEqual({
    "thread:a": entryA,
    "thread:b": entryB,
  });

  // Simulate another tab restoring item A and firing a storage event.
  window.localStorage.setItem(
    ARCHIVED_SUBAGENTS_STORAGE_KEY,
    JSON.stringify({
      state: { byThreadKey: { [parentKey]: { "thread:b": entryB } } },
      version: 1,
    }),
  );
  window.dispatchEvent(new StorageEvent("storage", { key: ARCHIVED_SUBAGENTS_STORAGE_KEY }));
  await expect
    .poll(() => useArchivedSubagentsStore.getState().byThreadKey[parentKey])
    .toEqual({ "thread:b": entryB });
});

it("lays a right-to-left parent thread title out right to left", async () => {
  setup();
  const parentTitle = "مراجعة صفحة الإعدادات قبل إطلاق النسخة الجديدة";
  state.threadTitles = { source: parentTitle };
  await using screen = await render(
    <ThreadRelationshipsPanel
      environmentId={environmentId}
      threadId={threadId}
      showLineage
      showSideChats
    />,
  );
  const title = screen.getByText(parentTitle, { exact: true });
  await expect.element(title).toBeVisible();
  expect(title.element().getAttribute("dir")).toBe("rtl");
});

it("lays a right-to-left title out right to left in the Lineage row tooltip", async () => {
  setup();
  const parentTitle = "مراجعة صفحة الإعدادات قبل إطلاق النسخة الجديدة (v2)";
  state.threadTitles = { source: parentTitle };
  await using screen = await render(
    <ThreadRelationshipsPanel
      environmentId={environmentId}
      threadId={threadId}
      showLineage
      showSideChats
    />,
  );
  await screen.getByText(parentTitle, { exact: true }).hover();
  const tooltipTitle = page.getByText(parentTitle, { exact: true }).last();
  await vi.waitFor(() => {
    expect(page.getByText(parentTitle, { exact: true }).all()).toHaveLength(2);
  });
  await expect.element(tooltipTitle).toBeVisible();
  expect(tooltipTitle.element().closest("button")).toBeNull();
  expect(tooltipTitle.element().getAttribute("dir")).toBe("rtl");
});

it("renders Overview, Feed, and Flow tabs in ThreadSubagentsPanel with filtering and node navigation", async () => {
  setup();
  const envId = EnvironmentId.make("local");
  const projection = makeThreadProjectionFixture();
  const codexId = projection.thread.providerInstanceId;
  const workerA = ThreadId.make("worker-a");
  const workerB = ThreadId.make("worker-b");
  const t0 = DateTime.makeUnsafe("2026-06-20T00:00:00.000Z");
  const t1 = DateTime.makeUnsafe("2026-06-20T00:01:00.000Z");
  const t2 = DateTime.makeUnsafe("2026-06-20T00:02:00.000Z");
  using _now = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-06-20T00:05:00.000Z"));

  state.providers = new Map([
    [
      envId,
      [
        {
          instanceId: codexId,
          driver: ProviderDriverKind.make("codex"),
          displayName: "Codex Main",
          enabled: true,
          models: [{ slug: "gpt-5.4", name: "GPT-5.4", shortName: "GPT-5.4" }],
          usageLimits: {
            checkedAt: "2026-06-20T00:04:00.000Z",
            needsUsageAccess: false,
            unavailable: false,
            windows: [
              {
                id: "primary",
                label: "5h",
                usedPercent: 42,
                resetsAt: "2026-06-20T03:00:00.000Z",
              },
            ],
          },
        } as unknown as ServerProvider,
      ],
    ],
  ]);

  const longPrompt =
    "Line one of prompt\nLine two of prompt\nLine three of prompt\nLine four hidden until expanded";
  state.projection = {
    ...projection,
    thread: {
      ...projection.thread,
      title: "Ship 3-tab collaboration panel",
    },
    runs: [
      {
        id: RunId.make("run-1"),
        ordinal: 1,
        status: "running",
        requestedAt: t0,
        startedAt: t0,
        completedAt: null,
      },
    ],
    subagents: [
      {
        id: NodeId.make("a-turn-1"),
        threadId: projection.thread.id,
        runId: RunId.make("run-1"),
        parentNodeId: NodeId.make("root"),
        origin: "app_owned",
        createdBy: "agent",
        driver: "codex",
        providerInstanceId: codexId,
        providerThreadId: null,
        childThreadId: workerA,
        nativeTaskRef: null,
        prompt: longPrompt,
        title: "Researcher",
        model: "gpt-5.4",
        status: "completed",
        result: "Found existing store",
        startedAt: t0,
        completedAt: t1,
        updatedAt: t1,
      },
      {
        id: NodeId.make("a-turn-2"),
        threadId: projection.thread.id,
        runId: RunId.make("run-1"),
        parentNodeId: NodeId.make("root"),
        origin: "app_owned",
        createdBy: "agent",
        driver: "codex",
        providerInstanceId: codexId,
        providerThreadId: null,
        childThreadId: workerA,
        nativeTaskRef: null,
        prompt: "Verify layout",
        title: "Researcher",
        model: "gpt-5.4",
        status: "running",
        progress: "Inspecting SVG edges",
        result: null,
        startedAt: t1,
        completedAt: null,
        updatedAt: t2,
      },
      {
        id: NodeId.make("b-turn-1"),
        threadId: projection.thread.id,
        runId: RunId.make("run-1"),
        parentNodeId: NodeId.make("root"),
        origin: "app_owned",
        createdBy: "agent",
        driver: "codex",
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerThreadId: null,
        childThreadId: workerB,
        nativeTaskRef: null,
        prompt: "Check docs",
        title: "Docs check",
        model: "gpt-5.4",
        status: "completed",
        result: "Docs clean",
        startedAt: t0,
        completedAt: t1,
        updatedAt: t1,
      },
    ],
  };

  const panelRef = scopeThreadRef(envId, projection.thread.id);
  await using screen = await render(<ThreadSubagentsPanel threadRef={panelRef} />);

  // Overview tab assertions: goal, status counts, quota bar, coordinator card, turn count badge.
  await expect.element(screen.getByText("Ship 3-tab collaboration panel")).toBeVisible();
  await expect.element(screen.getByText("1 working")).toBeVisible();
  await expect.element(screen.getByText("1 completed")).toBeVisible();
  await expect.element(screen.getByText("Codex Main")).toBeVisible();
  await expect.element(screen.getByText("58%")).toBeVisible();
  await expect.element(screen.getByText("Coordinator").first()).toBeVisible();
  expect(screen.container.querySelector('[data-coordinator="true"]')).not.toBeNull();
  await expect.element(screen.getByText("2 turns")).toBeVisible();

  // Switch to Feed tab: check Turn 1, New/Resume turn 2 badges, expand prompt, and filter Active & errors.
  await screen.getByRole("button", { name: "Feed" }).click();
  await expect.element(screen.getByText("Turn 1")).toBeVisible();
  await expect.element(screen.getByText("Resume turn 2")).toBeVisible();
  await expect.element(screen.getByText("Docs check").first()).toBeVisible();
  await expect.element(screen.getByText("4m 00s")).toBeVisible();

  await screen.getByRole("button", { name: "Show full prompt" }).click();
  await expect.element(screen.getByText(/Line four hidden until expanded/)).toBeVisible();

  await screen.getByRole("button", { name: "Active & errors" }).click();
  await expect.element(screen.getByText("Docs check")).not.toBeInTheDocument();
  await expect.element(screen.getByText("Researcher").first()).toBeVisible();

  await screen.getByRole("button", { name: "Flow" }).click();
  const svg = screen.container.querySelector('[data-slot="subagents-flow-graph"]');
  expect(svg).not.toBeNull();
  expect(svg!.getAttribute("role")).toBe("group");
  const flowRoot = screen.container.querySelector('[data-testid="subagents-flow-tab"]')!;
  expect(flowRoot.querySelector('[data-flow-coordinator="true"]')?.textContent).toContain(
    "Coordinator",
  );
  expect(flowRoot.textContent).toContain("#2/2");
  const flowItems = [...flowRoot.querySelectorAll("[data-flow-dispatch]")];
  expect(flowItems.map((el) => el.getAttribute("data-flow-dispatch"))).toContain("a-turn-2");
  expect(flowItems.map((el) => el.getAttribute("data-flow-dispatch"))).toContain("b-turn-1");
  expect(
    flowRoot.querySelector('[data-flow-dispatch="a-turn-2"]')?.getAttribute("data-flow-status"),
  ).toBe("working");
  expect(
    flowRoot.querySelector('[data-flow-dispatch="b-turn-1"]')?.getAttribute("data-flow-status"),
  ).toBe("done");

  const chip = page.elementLocator(flowRoot.querySelector('[data-flow-chip="thread:worker-b"]')!);
  await chip.click();
  await expect.element(chip).toHaveAttribute("aria-pressed", "true");
  const trace = () =>
    svg!.querySelector(".layer-traced [data-flow-strand]")?.getAttribute("data-flow-strand");
  expect(trace()).toBe("thread:worker-b");
  await screen.getByRole("button", { name: "Open Researcher" }).first().hover();
  await vi.waitFor(() => expect(trace()).toBe("thread:worker-a"));
  await chip.hover();
  await vi.waitFor(() => expect(trace()).toBe("thread:worker-b"));
  await chip.click();
  expect(trace()).toBeUndefined();
  await screen.getByRole("button", { name: "Replay", exact: true }).click();
  await screen.getByRole("button", { name: "Previous step" }).click();
  expect(flowRoot.querySelectorAll("[data-flow-dispatch]")).toHaveLength(2);
  expect(
    flowRoot.querySelector('[data-flow-dispatch="b-turn-1"]')?.getAttribute("data-flow-status"),
  ).toBe("working");
  await screen.getByRole("button", { name: "Previous step" }).click();
  await expect.element(chip).toBeDisabled();
  await screen.getByRole("button", { name: "Next step" }).click();
  await expect.element(chip).toBeEnabled();
  await screen.getByRole("button", { name: "Live", exact: true }).click();
  expect(flowRoot.querySelectorAll("[data-flow-dispatch]")).toHaveLength(3);
  await screen.getByRole("button", { name: "Open Researcher" }).last().click();
  expect(
    selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, panelRef),
  ).toMatchObject({
    isOpen: true,
    activeSurfaceId: `thread:${workerA}`,
  });
});

it("supports workflow descendant controls/archive restore, remote Feed/Flow navigation, footer archive tab switching, attention edge priority, and narrow Feed expansion", async () => {
  setup();
  const envId = EnvironmentId.make("local");
  const remoteEnvId = EnvironmentId.make("remote-box");
  const remoteThreadId = ThreadId.make("remote-worker-nav");
  const projection = makeThreadProjectionFixture();
  const codexId = projection.thread.providerInstanceId;
  const wfMemberThreadId = ThreadId.make("wf-member-1");
  const wfDescendantThreadId = ThreadId.make("wf-descendant-1");
  const attentionThreadId = ThreadId.make("worker-attention");
  const t0 = DateTime.makeUnsafe("2026-06-20T00:00:00.000Z");
  const t1 = DateTime.makeUnsafe("2026-06-20T00:01:00.000Z");
  using _now = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-06-20T00:05:00.000Z"));

  const remoteChild = {
    environmentId: remoteEnvId,
    threadId: remoteThreadId,
    label: "Build box",
  };
  const wfDescendantShell = {
    ...projection.thread,
    id: wfDescendantThreadId,
    title: "Nested helper",
    lineage: {
      rootThreadId: projection.thread.id,
      parentThreadId: wfMemberThreadId,
      relationshipToParent: "subagent" as const,
    },
    latestRunId: RunId.make("wf-desc-run-1"),
    latestRunRequestedAt: t0,
    latestRunStartedAt: t0,
    latestRunCompletedAt: t1,
    activeRunId: null,
    activityRunStartedAt: null,
    activityRunStatus: null,
    status: "idle" as const,
    pendingRuntimeRequest: null,
    pendingBackgroundTasks: [],
    updatedAt: t1,
  };
  const attentionShell = {
    ...projection.thread,
    id: attentionThreadId,
    title: "Approval worker",
    lineage: {
      rootThreadId: projection.thread.id,
      parentThreadId: projection.thread.id,
      relationshipToParent: "subagent" as const,
    },
    status: "waiting" as const,
    activityRunStatus: "waiting" as const,
    activityRunStartedAt: t0,
    pendingRuntimeRequest: {
      id: "req-attn" as never,
      kind: "approval" as const,
      title: "Approve command",
    },
    pendingBackgroundTasks: [],
    updatedAt: t1,
  };
  state.descendantShells = [
    {
      ...projection.thread,
      id: wfMemberThreadId,
      title: "Phase Alpha",
      lineage: {
        rootThreadId: projection.thread.id,
        parentThreadId: projection.thread.id,
        relationshipToParent: "subagent" as const,
      },
      status: "idle" as const,
      pendingRuntimeRequest: null,
      pendingBackgroundTasks: [],
      updatedAt: t1,
    },
    wfDescendantShell,
    attentionShell,
  ];
  state.reopenedRemoteTasks = new Set([NodeId.make("remote-compacted")]);
  state.projection = {
    ...projection,
    runs: [
      {
        id: RunId.make("run-1"),
        ordinal: 1,
        status: "running",
        requestedAt: t0,
        startedAt: t0,
        completedAt: null,
      },
    ],
    subagents: [
      {
        id: NodeId.make("wf-root"),
        threadId: projection.thread.id,
        runId: RunId.make("run-1"),
        parentNodeId: NodeId.make("root"),
        origin: "provider_native",
        createdBy: "agent",
        driver: "claudeAgent",
        providerInstanceId: codexId,
        providerThreadId: null,
        childThreadId: null,
        nativeTaskRef: null,
        prompt: "Run workflow",
        title: "Plan workflow",
        model: null,
        status: "completed",
        result: "Workflow done",
        startedAt: t0,
        completedAt: t1,
        updatedAt: t1,
        workflow: {
          name: "Plan workflow",
          phases: [{ index: 0, title: "Phase 1" }],
          agents: [
            {
              index: 0,
              label: "Alpha",
              childThreadId: wfMemberThreadId,
              state: "completed",
              phaseIndex: 0,
              phaseTitle: "Phase 1",
            },
          ],
        },
      },
      {
        id: NodeId.make("remote-compacted"),
        threadId: projection.thread.id,
        runId: RunId.make("run-1"),
        parentNodeId: NodeId.make("root"),
        origin: "app_owned",
        createdBy: "agent",
        driver: "codex",
        providerInstanceId: codexId,
        providerThreadId: null,
        childThreadId: null,
        remoteChild,
        nativeTaskRef: null,
        prompt: "",
        promptOmitted: true,
        title: "Remote runner",
        model: null,
        status: "completed",
        result: "Remote finished",
        startedAt: t0,
        completedAt: t1,
        updatedAt: t1,
      },
      {
        id: NodeId.make("attn-worker"),
        threadId: projection.thread.id,
        runId: RunId.make("run-1"),
        parentNodeId: NodeId.make("root"),
        origin: "app_owned",
        createdBy: "agent",
        driver: "codex",
        providerInstanceId: codexId,
        providerThreadId: null,
        childThreadId: attentionThreadId,
        nativeTaskRef: null,
        prompt:
          "Single-paragraph prompt that exceeds ninety characters so narrow sidebars can expand its clamped body cleanly",
        title: "Approval worker",
        model: null,
        status: "waiting",
        result: null,
        startedAt: t0,
        completedAt: null,
        updatedAt: t1,
      },
    ],
  };

  const panelRef = scopeThreadRef(envId, projection.thread.id);
  await using screen = await render(<ThreadSubagentsPanel threadRef={panelRef} />);

  // Workflow members and descendants stay nested inside the workflow card (not duplicated top-level).
  await expect.element(screen.getByText("Nested helper")).not.toBeInTheDocument();

  // Expand workflow and Phase 1, archive Nested helper via its WorkflowDescendantRow action, then check footer count.
  await screen.getByRole("button", { name: "Expand Plan workflow" }).click();
  await screen.getByRole("button", { name: /Phase 1/ }).click();
  await expect.element(screen.getByText("Nested helper")).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Open in main view" }).first())
    .toBeInTheDocument();
  await screen.getByText("Nested helper", { exact: true }).hover();
  await screen.getByRole("button", { name: "Archive subagent Nested helper" }).click();
  await expect.element(screen.getByRole("button", { name: /1 archived/ })).toBeVisible();

  // Switch to Feed: verify reopened remote status aligns, narrow prompt (>90 chars) expands, and remote navigation works.
  await screen.getByRole("button", { name: "Feed" }).click();
  await expect.element(screen.getByText("Working").first()).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Show full prompt" })).toBeVisible();
  await expect.element(screen.getByText("Prompt compacted in history")).toBeVisible();

  // Open remote thread from Feed (directive & report both navigate via linked-thread opener).
  await screen.getByRole("button", { name: "Remote runner" }).first().click();
  expect(
    selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, panelRef),
  ).toMatchObject({
    isOpen: true,
    surfaces: expect.arrayContaining([
      expect.objectContaining({ kind: "linked-thread", threadId: remoteThreadId }),
    ]),
  });

  // Switch to Flow: attention strand uses warning amber stroke, remote dispatch is dashed and clickable.
  useRightPanelStore.setState(useRightPanelStore.getInitialState());
  await screen.getByRole("button", { name: "Flow" }).click();
  const svg = screen.container.querySelector('[data-slot="subagents-flow-graph"]')!;
  const attentionStrand = svg.querySelector(`[data-flow-strand="thread:${attentionThreadId}"]`);
  expect(attentionStrand?.getAttribute("color")).toBe("var(--warning)");
  expect(svg.querySelector("[data-rail][stroke-dasharray]")).not.toBeNull();
  const remoteItem = screen.container.querySelector('[data-flow-dispatch="remote-compacted"]');
  expect(remoteItem?.getAttribute("data-flow-remote")).toBe("true");

  await screen.getByRole("button", { name: "Open Remote runner" }).click();
  expect(
    selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, panelRef),
  ).toMatchObject({
    isOpen: true,
    surfaces: expect.arrayContaining([
      expect.objectContaining({ kind: "linked-thread", threadId: remoteThreadId }),
    ]),
  });

  // Clicking footer "1 archived" while on Flow switches to Overview, reveals Archived section with Nested helper, and allows restoring it.
  await screen.getByRole("button", { name: /1 archived/ }).click();
  await expect.element(screen.getByRole("list", { name: "Archived subagents" })).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Restore subagent Nested helper" }))
    .toBeInTheDocument();
  await screen.getByText("Nested helper", { exact: true }).hover();
  await screen.getByRole("button", { name: "Restore subagent Nested helper" }).click();
  await expect.element(screen.getByRole("button", { name: /archived/ })).not.toBeInTheDocument();
});

function botSubagent(input: {
  readonly id: string;
  readonly childThreadId: ThreadId;
  readonly providerInstanceId: ProviderInstanceId;
  readonly botId?: string;
  readonly botSnapshot?: Record<string, unknown>;
  readonly startedAt: DateTime.Utc;
  readonly completedAt: DateTime.Utc;
}) {
  return {
    id: NodeId.make(input.id),
    threadId: ThreadId.make("fork"),
    runId: RunId.make("run-1"),
    parentNodeId: NodeId.make("root"),
    origin: "app_owned",
    createdBy: "agent",
    driver: "codex",
    providerInstanceId: input.providerInstanceId,
    providerThreadId: null,
    childThreadId: input.childThreadId,
    nativeTaskRef: null,
    prompt: "Check the change",
    title: "Reviewer",
    model: "gpt-5.4",
    ...(input.botId === undefined ? {} : { botId: input.botId }),
    ...(input.botSnapshot === undefined ? {} : { botSnapshot: input.botSnapshot }),
    status: "completed",
    result: "Looks good",
    startedAt: input.startedAt,
    completedAt: input.completedAt,
    updatedAt: input.completedAt,
  };
}

it("shows Bot avatars and auto-numbered badges from snapshots while Labs is OFF", async () => {
  setup();
  const envId = EnvironmentId.make("local");
  const projection = makeThreadProjectionFixture();
  const workerThreadId = ThreadId.make("worker-bot-flow");
  const t0 = DateTime.makeUnsafe("2026-06-20T00:00:00.000Z");
  const t1 = DateTime.makeUnsafe("2026-06-20T00:01:00.000Z");
  state.projection = {
    ...projection,
    thread: {
      ...projection.thread,
      title: "Bot team",
      botId: "lead-bot",
      botSnapshot: {
        name: "Lead",
        role: "Project lead",
        avatarPresetId: "claude",
        accentColor: "#123456",
      },
    },
    runs: [
      {
        id: RunId.make("run-1"),
        ordinal: 1,
        status: "completed",
        requestedAt: t0,
        startedAt: t0,
        completedAt: t1,
      },
    ],
    subagents: [
      botSubagent({
        id: "agent-reviewer",
        childThreadId: workerThreadId,
        providerInstanceId: projection.thread.providerInstanceId,
        botId: "reviewer-bot",
        botSnapshot: {
          name: "Reviewer",
          role: "Independent reviewer",
          avatarPresetId: "claude",
        },
        startedAt: t0,
        completedAt: t1,
      }),
    ],
  };
  state.serverSettings = { botModeEnabled: false, collaboration: { bots: {} } };
  const panelRef = scopeThreadRef(envId, projection.thread.id);
  await using screen = await render(<ThreadSubagentsPanel threadRef={panelRef} />);

  const coordinatorCard = screen.container.querySelector('[data-coordinator="true"]');
  expect(coordinatorCard?.textContent).toContain("Lead");
  expect(coordinatorCard?.querySelector('[data-bot-avatar="true"]')).not.toBeNull();

  await screen.getByRole("button", { name: "Flow" }).click();
  const flowRoot = screen.container.querySelector('[data-testid="subagents-flow-tab"]')!;
  const coordinatorStrip = flowRoot.querySelector('[data-flow-coordinator="true"]')!;
  expect(coordinatorStrip.textContent).toContain("Lead");
  expect(
    coordinatorStrip.querySelector('[data-flow-bot-avatar="true"] img')?.getAttribute("src"),
  ).toContain("claude");

  const reviewerItem = flowRoot.querySelector('[data-flow-dispatch="agent-reviewer"]')!;
  expect(reviewerItem.getAttribute("data-flow-bot")).toBe("true");
  expect(reviewerItem.textContent).toContain("Reviewer");
  expect(reviewerItem.textContent).toContain("Open thread ↗");
  expect(
    reviewerItem.querySelector('[data-flow-bot-avatar="true"] img')?.getAttribute("src"),
  ).toContain("claude");

  expect(flowRoot.querySelector(".metro-beam")).toBeNull();
});

it("offers a history retry while live subagents remain visible", async () => {
  setup();
  const projection = makeThreadProjectionFixture();
  const startedAt = DateTime.makeUnsafe("2026-06-20T00:00:00.000Z");
  state.projection = {
    ...projection,
    subagents: [
      botSubagent({
        id: "visible-agent",
        childThreadId: ThreadId.make("visible-worker"),
        providerInstanceId: projection.thread.providerInstanceId,
        startedAt,
        completedAt: startedAt,
      }),
    ],
  };
  state.dispatchHistoryError = "Disconnected";
  const panelRef = scopeThreadRef(EnvironmentId.make("local"), projection.thread.id);
  await using screen = await render(<ThreadSubagentsPanel threadRef={panelRef} />);
  await expect.element(screen.getByRole("button", { name: "Overview" })).toBeVisible();
  await expect.element(screen.getByText("Could not load subagents")).toBeVisible();
  await screen.getByRole("button", { name: "Retry" }).click();
  expect(state.dispatchHistoryRetries).toBe(1);
});

it("renders historical Bot coordinator labels in Feed without attributing plain turns to the current Bot", async () => {
  setup();
  const envId = EnvironmentId.make("local");
  const projection = makeThreadProjectionFixture();
  const t0 = DateTime.makeUnsafe("2026-06-20T00:00:00.000Z");
  const t1 = DateTime.makeUnsafe("2026-06-20T00:01:00.000Z");
  state.projection = {
    ...projection,
    thread: {
      ...projection.thread,
      title: "Historical Bot thread",
      botId: "current-bot",
      botSnapshot: { name: "Current Lead", role: "Project lead", avatarPresetId: "claude" },
    },
    runs: [
      {
        id: RunId.make("run-1"),
        ordinal: 1,
        status: "completed",
        requestedAt: t0,
        startedAt: t0,
        completedAt: t1,
      },
    ],
    subagents: [
      {
        ...botSubagent({
          id: "agent-historical-coordinator",
          childThreadId: ThreadId.make("worker-history-bot"),
          providerInstanceId: projection.thread.providerInstanceId,
          startedAt: t0,
          completedAt: t1,
        }),
        coordinatorBotSnapshot: {
          name: "Historical Lead",
          role: "Project lead",
          avatarPresetId: "gemini",
        },
      },
      botSubagent({
        id: "agent-plain-coordinator",
        childThreadId: ThreadId.make("worker-history-plain"),
        providerInstanceId: projection.thread.providerInstanceId,
        startedAt: t0,
        completedAt: t1,
      }),
    ],
  };
  state.serverSettings = { botModeEnabled: false, collaboration: { bots: {} } };
  const panelRef = scopeThreadRef(envId, projection.thread.id);
  await using screen = await render(<ThreadSubagentsPanel threadRef={panelRef} />);
  await screen.getByRole("button", { name: "Feed" }).click();
  await expect.element(screen.getByText("Historical Lead").first()).toBeVisible();
  await expect.element(screen.getByText("Coordinator").first()).toBeVisible();
  expect(screen.getByText("Current Lead").elements()).toHaveLength(0);
});

it("uses live Bot profiles when Labs is ON and a thread has no snapshot", async () => {
  setup();
  const envId = EnvironmentId.make("local");
  const projection = makeThreadProjectionFixture();
  const workerThreadId = ThreadId.make("worker-plain-flow");
  const t0 = DateTime.makeUnsafe("2026-06-20T00:00:00.000Z");
  const t1 = DateTime.makeUnsafe("2026-06-20T00:01:00.000Z");
  state.projection = {
    ...projection,
    thread: { ...projection.thread, title: "Live Bot thread", botId: "live-bot" },
    runs: [
      {
        id: RunId.make("run-1"),
        ordinal: 1,
        status: "completed",
        requestedAt: t0,
        startedAt: t0,
        completedAt: t1,
      },
    ],
    subagents: [
      botSubagent({
        id: "agent-plain",
        childThreadId: workerThreadId,
        providerInstanceId: projection.thread.providerInstanceId,
        startedAt: t0,
        completedAt: t1,
      }),
    ],
  };
  state.serverSettings = {
    botModeEnabled: true,
    collaboration: {
      bots: {
        "live-bot": {
          id: "live-bot",
          name: "Live Lead",
          role: "Project lead",
          roleKind: "lead",
          enabled: true,
          favorited: false,
          modelBinding: "fixed",
          modelSelection: { instanceId: projection.thread.providerInstanceId, model: "gpt-5.4" },
          memoryMode: "persistent",
          avatar: { mode: "preset", presetId: "gemini", badgeText: "L" },
          specialties: [],
          mountedSkills: [],
          updatedAt: "2026-12-14T00:00:00.000Z",
        },
      },
    },
  };
  const panelRef = scopeThreadRef(envId, projection.thread.id);
  await using screen = await render(<ThreadSubagentsPanel threadRef={panelRef} />);
  await screen.getByRole("button", { name: "Flow" }).click();
  const flowRoot = screen.container.querySelector('[data-testid="subagents-flow-tab"]')!;
  const coordinatorStrip = flowRoot.querySelector('[data-flow-coordinator="true"]')!;
  expect(coordinatorStrip.textContent).toContain("Live Lead");
  expect(
    coordinatorStrip.querySelector('[data-flow-bot-avatar="true"] img')?.getAttribute("src"),
  ).toContain("gemini");
});

it("renders chronological Bot and non-Bot metro flow items cleanly under reduced motion", async () => {
  setup();
  const envId = EnvironmentId.make("local");
  const projection = makeThreadProjectionFixture();
  const nonBotThreadId = ThreadId.make("worker-non-bot");
  const botThreadId = ThreadId.make("worker-bot-gemini");
  const t0 = DateTime.makeUnsafe("2026-06-20T00:00:00.000Z");
  const t1 = DateTime.makeUnsafe("2026-06-20T00:01:00.000Z");
  const t2 = DateTime.makeUnsafe("2026-06-20T00:02:00.000Z");

  const originalMatchMedia = window.matchMedia.bind(window);
  using _matchMedia = vi.spyOn(window, "matchMedia").mockImplementation((query: string) => {
    if (query === "(prefers-reduced-motion: reduce)") {
      return {
        matches: true,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      } as MediaQueryList;
    }
    return originalMatchMedia(query);
  });

  state.projection = {
    ...projection,
    thread: { ...projection.thread, title: "Metro timeline" },
    runs: [
      {
        id: RunId.make("run-1"),
        ordinal: 1,
        status: "running",
        requestedAt: t0,
        startedAt: t0,
        completedAt: null,
      },
    ],
    subagents: [
      {
        ...botSubagent({
          id: "dispatch-non-bot",
          childThreadId: nonBotThreadId,
          providerInstanceId: projection.thread.providerInstanceId,
          startedAt: t0,
          completedAt: t1,
        }),
        title: "Locate pagination bug",
        driver: "grok",
        model: "grok-4.2",
        status: "completed",
      },
      {
        ...botSubagent({
          id: "dispatch-bot-active",
          childThreadId: botThreadId,
          providerInstanceId: projection.thread.providerInstanceId,
          botId: "gemini-bot",
          botSnapshot: {
            name: "Astra",
            role: "Frontend engineer",
            avatarPresetId: "gemini",
          },
          startedAt: t1,
          completedAt: t2,
        }),
        title: "Polish metro flow",
        driver: "antigravity",
        model: "gemini-2.5-pro",
        status: "running",
        completedAt: null,
        updatedAt: t2,
      },
    ],
  };

  const panelRef = scopeThreadRef(envId, projection.thread.id);
  await using screen = await render(<ThreadSubagentsPanel threadRef={panelRef} />);
  await screen.getByRole("button", { name: "Flow" }).click();

  const flowRoot = screen.container.querySelector('[data-testid="subagents-flow-tab"]')!;
  const items = [...flowRoot.querySelectorAll("[data-flow-dispatch]")];
  expect(items.map((el) => el.getAttribute("data-flow-dispatch"))).toEqual([
    "dispatch-non-bot",
    "dispatch-bot-active",
  ]);

  const nonBotEl = items[0]!;
  expect(nonBotEl.getAttribute("data-flow-bot")).toBe("false");
  expect(nonBotEl.querySelector('[data-flow-bot-avatar="true"]')).toBeNull();

  const botEl = items[1]!;
  expect(botEl.getAttribute("data-flow-bot")).toBe("true");
  expect(botEl.querySelector('[data-flow-bot-avatar="true"] img')?.getAttribute("src")).toContain(
    "gemini",
  );
  expect(botEl.textContent).toContain("Astra");
  expect(botEl.textContent).toContain("Polish metro flow");

  const beam = flowRoot.querySelector(".metro-beam")!;
  expect(getComputedStyle(beam).animationPlayState).toBe("paused");

  await screen.getByRole("button", { name: "Open Polish metro flow" }).click();
  expect(
    selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, panelRef),
  ).toMatchObject({
    isOpen: true,
    activeSurfaceId: `thread:${botThreadId}`,
  });
});

it("keeps the Flow timeline empty when there are no workers", async () => {
  setup();
  const ref = scopeThreadRef(environmentId, threadId);
  await using screen = await render(
    <SubagentsFlowTab
      threadRef={ref}
      providers={undefined}
      openSurfaceIds={new Set()}
      remoteTitlesByKey={new Map()}
      onOpenSideThread={vi.fn()}
      flow={{
        nodes: [],
        edges: [],
        timeline: {
          dispatches: [],
          coordinator: {
            id: "coordinator",
            threadId,
            status: "completed",
            isActive: false,
            identity: {
              label: "Lead",
              kind: "coordinator",
              isBot: false,
              role: "lead",
              providerInstanceId: null,
              driverKind: null,
              model: null,
              effort: null,
            },
          },
        },
      }}
    />,
  );
  await expect.element(screen.getByText("No dispatches recorded yet")).toBeVisible();
  expect(screen.container.querySelector('[data-slot="subagents-flow-graph"]')).toBeNull();
});

it("shows a queued follow-up to a linked-environment thread in that thread's one row", async () => {
  setup();
  const projection = makeThreadProjectionFixture();
  const remoteChild = {
    environmentId: EnvironmentId.make("linked"),
    threadId: ThreadId.make("remote-thread"),
    label: "Linked machine",
  };
  const task = (id: string, status: string, startedAt: string, completedAt: string | null) => ({
    id: NodeId.make(id),
    threadId: projection.thread.id,
    runId: null,
    parentNodeId: NodeId.make("parent"),
    origin: "app_owned",
    createdBy: "agent",
    driver: "claudeAgent",
    providerInstanceId: projection.thread.providerInstanceId,
    providerThreadId: null,
    childThreadId: null,
    remoteChild,
    nativeTaskRef: null,
    prompt: id,
    title: "Remote work",
    model: null,
    status,
    result: null,
    startedAt: DateTime.makeUnsafe(startedAt),
    completedAt: completedAt === null ? null : DateTime.makeUnsafe(completedAt),
    updatedAt: DateTime.makeUnsafe(startedAt),
  });
  state.remoteShells.set("linked/remote-thread", { title: "Remote work" });
  state.projection = {
    ...projection,
    subagents: [
      task("delegate", "completed", "2026-12-17T12:45:00.000Z", "2026-12-17T13:10:59.000Z"),
      task("follow-up-1", "running", "2026-12-17T13:11:37.000Z", null),
      task("follow-up-2", "pending", "2026-12-17T13:15:09.000Z", null),
    ],
  };
  await using screen = await render(
    <ThreadRelationshipsPanel
      environmentId={environmentId}
      threadId={projection.thread.id}
      showLineage
      showSideChats
    />,
  );
  await expect.element(screen.getByText("Lineage · 1 running")).toBeVisible();
  // Previous agents stays collapsed, so every visible row is in the active group.
  expect(screen.getByRole("button", { name: /Remote work/ }).all()).toHaveLength(1);
});

it("formats subagent tooltip previews as plain text and hides completion placeholders", async () => {
  setup();
  const projection = makeThreadProjectionFixture();
  const completed = (id: string, title: string, result: string) => ({
    id: NodeId.make(id),
    threadId: projection.thread.id,
    runId: null,
    parentNodeId: NodeId.make("parent"),
    origin: "app_owned",
    createdBy: "agent",
    driver: "codex",
    providerInstanceId: projection.thread.providerInstanceId,
    providerThreadId: null,
    childThreadId: ThreadId.make(id),
    nativeTaskRef: null,
    prompt: title,
    title,
    model: null,
    status: "completed",
    result,
    startedAt: null,
    completedAt: projection.thread.updatedAt,
    updatedAt: projection.thread.updatedAt,
  });
  state.projection = {
    ...projection,
    subagents: [
      completed("md-child", "Markdown child", "## Heading\n**Result:** fixed `src/*.ts`"),
      completed("placeholder-child", "Placeholder child", "Child task ended with status completed"),
    ],
  };
  await using screen = await render(
    <ThreadRelationshipsPanel
      environmentId={environmentId}
      threadId={projection.thread.id}
      showLineage
      showSideChats
    />,
  );
  await screen.getByRole("button", { name: /Previous agents/ }).click();

  const waitForTooltip = async (title: string) => {
    let text = "";
    await vi.waitFor(() => {
      const popup = document.querySelector("[data-slot='tooltip-popup']");
      expect(popup?.textContent).toContain(title);
      text = popup?.textContent ?? "";
    });
    return text;
  };

  await screen.getByRole("button", { name: /^Markdown child/ }).hover();
  const markdownTooltip = await waitForTooltip("Markdown child");
  expect(markdownTooltip).toContain("Heading Result: fixed src/*.ts");
  expect(markdownTooltip).not.toContain("## Heading");
  expect(markdownTooltip).not.toContain("**Result:**");

  await screen.getByRole("button", { name: /^Placeholder child/ }).hover();
  const placeholderTooltip = await waitForTooltip("Placeholder child");
  expect(placeholderTooltip).not.toContain("Child task ended with status completed");
});
