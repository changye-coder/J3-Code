import { EMPTY_COMPOSER_FILE_MENTIONS_STATE } from "@t3tools/client-runtime/state/composer-file-mentions";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ProjectEntry, ProjectSearchEntriesInput, ProjectSearchEntriesResult } from "@t3tools/contracts/project";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { expect, it, vi } from "vite-plus/test";

import { act, fakeTimers, render } from "../../../test/render";
import {
  COMPOSER_FILE_MENTIONS_STORAGE_KEY,
  useComposerFileMentionsStore,
} from "../../composerFileMentionsStore";
import type { ComposerTrigger } from "../../composer-logic";

type SearchRequestCall = {
  readonly environmentId: EnvironmentId;
  readonly input: ProjectSearchEntriesInput;
};

type ResponseEntry = {
  readonly data: ProjectSearchEntriesResult | null;
  readonly isPending: boolean;
  readonly error: string | null;
};

const mocks = vi.hoisted(() => ({
  searchCalls: [] as SearchRequestCall[],
  responseCache: new Map<string, ResponseEntry>(),
  responseFor: (_call: SearchRequestCall): ResponseEntry => ({
    data: { entries: [], truncated: false },
    isPending: false,
    error: null,
  }),
  shells: [] as Array<{
    readonly environmentId: EnvironmentId;
    readonly id: ThreadId;
    readonly projectId: ProjectId;
    readonly title: string;
    readonly archivedAt: null;
    readonly latestUserMessageAt: string | null;
    readonly createdAt: string;
    readonly updatedAt: string;
    readonly lineage: { readonly sideChat: false; readonly subagent: false };
  }>,
  emptyProjects: [] as ReadonlyArray<never>,
  emptyIdentities: [] as ReadonlyArray<never>,
  emptyMachines: new Map(),
  noopRefresh: () => {},
  noopRelease: () => {},
}));

vi.mock("~/state/filesystem", () => ({
  useFilesystemReadAccess: () => ({
    canReadFiles: true,
    isPending: false,
    error: null,
  }),
}));

vi.mock("~/state/projects", () => ({
  projectEnvironment: {
    searchEntries: (target: SearchRequestCall) => {
      mocks.searchCalls.push(target);
      return target;
    },
  },
  projectContentSearch: vi.fn(),
}));

vi.mock("~/state/query", () => ({
  useEnvironmentQuery: (target: SearchRequestCall | null) => {
    if (target === null) {
      return { data: null, error: null, isPending: false, refresh: mocks.noopRefresh };
    }
    const cacheKey = JSON.stringify(target);
    let response = mocks.responseCache.get(cacheKey);
    if (!response) {
      response = mocks.responseFor(target);
      mocks.responseCache.set(cacheKey, response);
    }
    return {
      data: response.data,
      error: response.error,
      isPending: response.isPending,
      refresh: mocks.noopRefresh,
    };
  },
}));

vi.mock("~/state/entities", () => ({
  useProjects: () => mocks.emptyProjects,
  useVisibleThreadShells: () => mocks.shells,
}));

vi.mock("~/state/environments", () => ({
  useEnvironmentIdentities: () => mocks.emptyIdentities,
  useEnvironmentMachines: () => mocks.emptyMachines,
}));

vi.mock("~/state/peerLinks", async () => {
  const { Atom: EffectAtom } = await import("effect/reactivity");
  const stable = EffectAtom.make(false);
  return {
    offersLinkedEnvironmentsAtom: () => stable,
  };
});

vi.mock("~/state/pullRequests", () => ({
  pullRequestEnvironment: { detail: () => null },
  usePullRequestList: () => ({ data: null, error: null, isPending: false }),
}));

vi.mock("~/state/threads", async () => {
  const { AsyncResult: EffectAsyncResult, Atom: EffectAtom } = await import("effect/reactivity");
  const olderSettled = EffectAtom.make(null);
  const initialSearch = EffectAtom.make(EffectAsyncResult.initial(false));
  return {
    olderSettledThreads: {
      olderSettledAtom: () => olderSettled,
      searchAtom: () => initialSearch,
    },
    threadFamilies: { mountRows: () => mocks.noopRelease },
  };
});

vi.mock("~/state/orchestration", async () => {
  const { AsyncResult: EffectAsyncResult, Atom: EffectAtom } = await import("effect/reactivity");
  const initialSearch = EffectAtom.make(EffectAsyncResult.initial(false));
  return {
    orchestrationEnvironment: {
      threadSearch: () => initialSearch,
    },
  };
});

vi.mock("~/state/vcs", async () => {
  const { AsyncResult: EffectAsyncResult, Atom: EffectAtom } = await import("effect/reactivity");
  const initialRefs = EffectAtom.make(EffectAsyncResult.initial(false));
  return {
    vcsEnvironment: { listRefs: () => initialRefs },
  };
});

vi.mock("~/rpc/atomRegistry", () => ({
  appAtomRegistry: { refresh: vi.fn() },
}));

import { useComposerMenuItems } from "./useComposerMenuItems";

const ENV_A = EnvironmentId.make("env-a");
const ENV_B = EnvironmentId.make("env-b");
const CWD_A = "/workspace/project-a";
const CWD_B = "/workspace/project-b";
const EMPTY_LINKED = new Map<EnvironmentId, string>();
const EMPTY_MODELS = {
  instanceEntries: [],
  modelOptionsByInstance: new Map(),
};

function setup() {
  window.localStorage.removeItem(COMPOSER_FILE_MENTIONS_STORAGE_KEY);
  useComposerFileMentionsStore.setState({ ...EMPTY_COMPOSER_FILE_MENTIONS_STATE });
  mocks.searchCalls.length = 0;
  mocks.responseCache.clear();
  mocks.shells = [];
  mocks.responseFor = () => ({
    data: { entries: [], truncated: false },
    isPending: false,
    error: null,
  });
}

function MenuItemsProbe(props: {
  readonly environmentId: EnvironmentId;
  readonly gitCwd: string | null;
  readonly trigger: ComposerTrigger | null;
}) {
  const { items, isLoading } = useComposerMenuItems({
    composerTrigger: props.trigger,
    environmentId: props.environmentId,
    linkedEnvironments: EMPTY_LINKED,
    gitCwd: props.gitCwd,
    activeThreadId: null,
    pullRequestProjectId: null,
    pullRequestRepository: null,
    threadPullRequests: undefined,
    sideChatAvailable: false,
    sideChatDisabledReason: null,
    forkAvailable: false,
    secretAvailable: false,
    freshSessionAvailable: false,
    compactSlashCommandAvailable: false,
    selectedProvider: ProviderDriverKind.make("claudeAgent"),
    selectedProviderSkills: [],
    selectedProviderSlashCommands: [],
    slashCommandAtPromptStart: true,
    showSkillsInSlashMenu: false,
    workspaceSkillsScanning: false,
    questionAttachmentTarget: null,
    modelMentions: EMPTY_MODELS,
  });

  return (
    <div>
      <output data-testid="loading">{String(isLoading)}</output>
      <output data-testid="item-ids">{items.map((item) => item.id).join(",")}</output>
    </div>
  );
}

it("never sends new scope priorityPaths to old env/cwd or prunes new scope pins across cwd and environment switches", async () => {
  setup();

  // Seed distinct pins in (ENV_A, CWD_A), (ENV_A, CWD_B), and (ENV_B, CWD_B).
  const store = useComposerFileMentionsStore.getState();
  store.togglePin({ environmentId: ENV_A, cwd: CWD_A }, { path: "a-only.md", kind: "file" });
  store.togglePin({ environmentId: ENV_A, cwd: CWD_B }, { path: "b-cwd-only.md", kind: "file" });
  store.togglePin({ environmentId: ENV_B, cwd: CWD_B }, { path: "b-env-only.md", kind: "file" });

  let bQueryPending = true;
  mocks.responseFor = (call) => {
    if (call.environmentId === ENV_A && call.input.cwd === CWD_A) {
      return {
        data: {
          entries: [{ path: "a-live.md", kind: "file" }],
          truncated: false,
          // Simulate server reporting missing paths on A (including any wrongly leaked path!).
          missingPriorityPaths: [...(call.input.priorityPaths ?? [])],
        },
        isPending: false,
        error: null,
      };
    }
    if (call.environmentId === ENV_A && call.input.cwd === CWD_B) {
      return {
        data: bQueryPending
          ? null
          : {
              entries: [{ path: "b-cwd-only.md", kind: "file" }],
              truncated: false,
            },
        isPending: bQueryPending,
        error: null,
      };
    }
    return {
      data: {
        entries: [{ path: "b-env-only.md", kind: "file" }],
        truncated: false,
      },
      isPending: false,
      error: null,
    };
  };

  using _timers = fakeTimers();
  const trigger: ComposerTrigger = { kind: "path", query: "", rangeStart: 0, rangeEnd: 1 };

  await using screen = await render(
    <MenuItemsProbe environmentId={ENV_A} gitCwd={CWD_A} trigger={trigger} />,
  );
  await act(async () => {
    vi.advanceTimersByTime(150);
  });

  // Scope A settled and pruned only A's own missing pin.
  await expect.element(screen.getByTestId("item-ids")).toHaveTextContent("path:file:a-live.md");
  expect(
    useComposerFileMentionsStore.getState().workspaces[JSON.stringify([ENV_A, CWD_A])],
  ).toBeUndefined();

  // Immediately switch cwd from CWD_A -> CWD_B within the 120ms debounce window.
  mocks.searchCalls.length = 0;
  await screen.rerender(<MenuItemsProbe environmentId={ENV_A} gitCwd={CWD_B} trigger={trigger} />);

  // Before debounce settles: MUST NOT send CWD_B's priorityPaths to CWD_A, MUST NOT show A's entries!
  expect(mocks.searchCalls).toEqual([]);
  await expect.element(screen.getByTestId("item-ids")).toHaveTextContent("");
  expect(
    useComposerFileMentionsStore
      .getState()
      .workspaces[JSON.stringify([ENV_A, CWD_B])]?.pinned.map((entry) => entry.path),
  ).toEqual(["b-cwd-only.md"]);

  // Advance debounce while CWD_B is still pending: request targets CWD_B only, pin stays intact.
  await act(async () => {
    vi.advanceTimersByTime(125);
  });
  expect(mocks.searchCalls.length).toBeGreaterThan(0);
  for (const call of mocks.searchCalls) {
    expect(call.environmentId).toBe(ENV_A);
    expect(call.input.cwd).toBe(CWD_B);
    expect(call.input.priorityPaths).toEqual(["b-cwd-only.md"]);
  }
  expect(
    useComposerFileMentionsStore
      .getState()
      .workspaces[JSON.stringify([ENV_A, CWD_B])]?.pinned.map((entry) => entry.path),
  ).toEqual(["b-cwd-only.md"]);

  // Switch environment from ENV_A -> ENV_B within debounce window: no cross-env leak or prune!
  bQueryPending = false;
  mocks.searchCalls.length = 0;
  await screen.rerender(<MenuItemsProbe environmentId={ENV_B} gitCwd={CWD_B} trigger={trigger} />);
  expect(mocks.searchCalls).toEqual([]);
  await expect.element(screen.getByTestId("item-ids")).toHaveTextContent("");
  expect(
    useComposerFileMentionsStore
      .getState()
      .workspaces[JSON.stringify([ENV_B, CWD_B])]?.pinned.map((entry) => entry.path),
  ).toEqual(["b-env-only.md"]);

  await act(async () => {
    vi.advanceTimersByTime(125);
  });
  expect(mocks.searchCalls.length).toBeGreaterThan(0);
  for (const call of mocks.searchCalls) {
    expect(call.environmentId).toBe(ENV_B);
    expect(call.input.cwd).toBe(CWD_B);
    expect(call.input.priorityPaths).toEqual(["b-env-only.md"]);
  }
  await expect.element(screen.getByTestId("item-ids")).toHaveTextContent("path:file:b-env-only.md");
});

it("keeps exact filename matches ahead of matching threads while preserving access to threads and other candidates", async () => {
  setup();
  const projectId = ProjectId.make("proj-1");
  const nowIso = "2026-12-12T10:00:00.000Z";
  mocks.shells = [
    {
      environmentId: ENV_A,
      id: ThreadId.make("thread-1"),
      projectId,
      title: "Review j3-progress.md notes",
      archivedAt: null,
      latestUserMessageAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
      lineage: { sideChat: false, subagent: false },
    },
    {
      environmentId: ENV_A,
      id: ThreadId.make("thread-2"),
      projectId,
      title: "j3-progress follow-up",
      archivedAt: null,
      latestUserMessageAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
      lineage: { sideChat: false, subagent: false },
    },
    {
      environmentId: ENV_A,
      id: ThreadId.make("thread-3"),
      projectId,
      title: "Release planning",
      archivedAt: null,
      latestUserMessageAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
      lineage: { sideChat: false, subagent: false },
    },
  ];

  const fixtureFiles: ReadonlyArray<ProjectEntry> = [
    { path: ".plans/j3-progress.md", kind: "file", ignored: true, modifiedAtMs: 1_750_000_000_000 },
    { path: "docs/release-notes.md", kind: "file", modifiedAtMs: 1_750_000_000_000 },
  ];
  mocks.responseFor = () => ({
    data: { entries: fixtureFiles, truncated: false },
    isPending: false,
    error: null,
  });

  using _timers = fakeTimers();
  await using screen = await render(
    <MenuItemsProbe
      environmentId={ENV_A}
      gitCwd={CWD_A}
      trigger={{ kind: "path", query: "j3-progress.md", rangeStart: 0, rangeEnd: 15 }}
    />,
  );
  await act(async () => {
    vi.advanceTimersByTime(150);
  });

  // Exact filename match comes FIRST ahead of threads whose titles contain `j3-progress.md`,
  // while both matching threads remain accessible right after it.
  const exactIds = screen.getByTestId("item-ids").element().textContent?.split(",") ?? [];
  expect(exactIds[0]).toBe("path:file:.plans/j3-progress.md");
  expect(exactIds).toContain(`thread:${ENV_A}:thread-1`);

  // Non-exact query like `release` keeps matching thread reachable at the top.
  await screen.rerender(
    <MenuItemsProbe
      environmentId={ENV_A}
      gitCwd={CWD_A}
      trigger={{ kind: "path", query: "release", rangeStart: 0, rangeEnd: 8 }}
    />,
  );
  await act(async () => {
    vi.advanceTimersByTime(150);
  });
  const releaseIds = screen.getByTestId("item-ids").element().textContent?.split(",") ?? [];
  expect(releaseIds[0]).toBe(`thread:${ENV_A}:thread-3`);
  expect(releaseIds).toContain("path:file:docs/release-notes.md");
});
