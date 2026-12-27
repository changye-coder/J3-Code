import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { CollaborationBotProfile } from "@t3tools/contracts/bot";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { DEFAULT_UNIFIED_SETTINGS, type UnifiedSettings } from "@t3tools/contracts/settings";
import { createModelSelection } from "@t3tools/shared/model";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

const mocks = vi.hoisted(() => ({
  setModelSelection: null as ((value: unknown) => Promise<AtomCommandResult<void, unknown>>) | null,
}));

vi.mock(import("../../state/use-orchestration-command"), async (importOriginal) => ({
  ...(await importOriginal()),
  useOrchestrationCommand: (() => (value: unknown) => mocks.setModelSelection?.(value)) as never,
}));

vi.mock(import("../../state/threads"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    environmentThreadShells: {
      ...actual.environmentThreadShells,
      threadShellAtom: ((ref: { threadId: string }) => shellAtom(ref.threadId)) as never,
    },
  };
});

import { render } from "../../../test/render";
import { queuedRunEditDraftId, useComposerDraftStore } from "../../composerDraftStore";
import { AppAtomRegistryProvider, appAtomRegistry } from "../../rpc/atomRegistry";
import { useComposerSelection } from "./useComposerSelection";

// Kept alive so a shell set before the hook mounts is still there when it saves a pick.
const shellAtom = Atom.family((_threadId: string) => Atom.make<unknown>(null).pipe(Atom.keepAlive));

function setup() {
  const setModelSelection = vi.fn<(value: unknown) => Promise<AtomCommandResult<void, unknown>>>();
  mocks.setModelSelection = setModelSelection;
  return { setModelSelection };
}

const environmentId = EnvironmentId.make("environment-local");
const cursor = ProviderInstanceId.make("cursor");
const stored = createModelSelection(cursor, "claude-opus-5-5", [{ id: "effort", value: "medium" }]);

const providers: ReadonlyArray<ServerProvider> = [
  {
    instanceId: cursor,
    driver: ProviderDriverKind.make("cursor"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: [{ slug: "auto-smart", name: "Auto", isCustom: false, capabilities: {} }],
    slashCommands: [],
    skills: [],
  },
];

// The hook reads only the thread's identity and stored selection.
function cursorThread(id: string) {
  return { environmentId, id: ThreadId.make(id), modelSelection: stored } as EnvironmentThreadShell;
}

function Picker(props: {
  thread: EnvironmentThreadShell;
  runtime: Parameters<typeof useComposerSelection>[0]["activeRuntime"];
  model?: string;
  settings?: UnifiedSettings;
  providers?: ReadonlyArray<ServerProvider>;
  draftTarget?: Parameters<typeof useComposerSelection>[0]["composerDraftTarget"];
}) {
  const { onProviderModelSelectStable } = useComposerSelection({
    environmentId,
    composerDraftTarget: props.draftTarget ?? scopeThreadRef(environmentId, props.thread.id),
    draftThread: null,
    activeThread: props.thread,
    activeRuntime: props.runtime,
    activeProjectSettings: { settings: { newWorktreesStartFromOrigin: false } },
    settings: props.settings ?? DEFAULT_UNIFIED_SETTINGS,
    providerStatuses: props.providers ?? providers,
    lockedProvider: null,
    supportsProviderSwitchingViaHandoff: true,
    multipleModelSelections: null,
    runtimeMode: "full-access",
    isLocalDraftThread: false,
    canOverrideServerThreadEnvMode: false,
    setPendingServerThreadEnvModeEntry: () => {},
    setPendingServerThreadStartFromOriginByThreadId: () => {},
    scheduleComposerFocus: () => {},
  });
  return (
    <button
      type="button"
      onClick={() =>
        onProviderModelSelectStable(
          props.thread.modelSelection.instanceId,
          props.model ?? stored.model,
        )
      }
    >
      Pick the model
    </button>
  );
}

it("saves a re-picked model again when its first save failed", async () => {
  const { setModelSelection } = setup();
  setModelSelection
    .mockResolvedValueOnce(AsyncResult.failure(Cause.fail(new Error("offline"))))
    .mockResolvedValue(AsyncResult.success(undefined));
  const thread = cursorThread("thread-cursor-retry");
  appAtomRegistry.set(shellAtom(thread.id), thread);
  await using _screen = await render(
    <AppAtomRegistryProvider>
      <Picker thread={thread} runtime={null} model="auto-smart" />
    </AppAtomRegistryProvider>,
  );
  const pick = page.getByRole("button", { name: "Pick the model" });
  await pick.click();
  await vi.waitFor(() => expect(setModelSelection).toHaveBeenCalledTimes(1));
  await pick.click();

  const autoSave = expect.objectContaining({
    input: {
      threadId: thread.id,
      modelSelection: expect.objectContaining({ instanceId: cursor, model: "auto-smart" }),
    },
  });
  await vi.waitFor(() => expect(setModelSelection.mock.calls).toEqual([[autoSave], [autoSave]]));
});

it("keeps a queued edit's model pick in its own draft", async () => {
  const { setModelSelection } = setup();
  const thread = cursorThread("thread-queued-edit");
  const threadRef = scopeThreadRef(environmentId, thread.id);
  const draftTarget = queuedRunEditDraftId(threadRef, RunId.make("queued-run"));
  await using _screen = await render(
    <Picker thread={thread} runtime={null} model="auto-smart" draftTarget={draftTarget} />,
  );
  await page.getByRole("button", { name: "Pick the model" }).click();
  const store = useComposerDraftStore.getState();
  expect(store.getComposerDraft(draftTarget)?.modelSelectionByProvider[cursor]?.model).toBe(
    "auto-smart",
  );
  expect(store.getComposerDraft(threadRef)).toBeNull();
  expect(setModelSelection).not.toHaveBeenCalled();
});

it("keeps a started thread's hidden model when its checked row is picked again", async () => {
  const { setModelSelection } = setup();
  setModelSelection.mockResolvedValue(AsyncResult.success(undefined));
  const codex = ProviderInstanceId.make("codex");
  const sol = createModelSelection(codex, "gpt-6.1-sol", [{ id: "effort", value: "xhigh" }]);
  const thread = {
    environmentId,
    id: ThreadId.make("thread-hidden-model"),
    modelSelection: sol,
  } as EnvironmentThreadShell;
  const codexProviders: ReadonlyArray<ServerProvider> = [
    {
      ...providers[0]!,
      instanceId: codex,
      driver: ProviderDriverKind.make("codex"),
      models: [
        { slug: "gpt-6.1-sol", name: "Sol", isCustom: false, capabilities: {} },
        { slug: "gpt-6-astra", name: "Astra", isCustom: false, isDefault: true, capabilities: {} },
      ],
    },
  ];
  const settings: UnifiedSettings = {
    ...DEFAULT_UNIFIED_SETTINGS,
    providerModelPreferences: { [codex]: { hiddenModels: ["gpt-6.1-sol"], modelOrder: [] } },
  };
  appAtomRegistry.set(shellAtom(thread.id), thread);
  await using _screen = await render(
    <AppAtomRegistryProvider>
      <Picker
        thread={thread}
        runtime={null}
        model="gpt-6.1-sol"
        settings={settings}
        providers={codexProviders}
      />
    </AppAtomRegistryProvider>,
  );
  await page.getByRole("button", { name: "Pick the model" }).click();

  const draft = useComposerDraftStore
    .getState()
    .getComposerDraft(scopeThreadRef(environmentId, thread.id));
  expect(draft?.modelSelectionByProvider[codex]?.model).not.toBe("gpt-6-astra");
  for (const [call] of setModelSelection.mock.calls) {
    expect(call).not.toMatchObject({ input: { modelSelection: { model: "gpt-6-astra" } } });
  }
});

const botUpdatedAt = "2026-12-14T00:00:00.000Z";
function botProfile(
  overrides: Partial<CollaborationBotProfile> & { readonly id: string },
): CollaborationBotProfile {
  return {
    name: "Lead",
    role: "Project lead",
    roleKind: "lead",
    enabled: true,
    favorited: false,
    modelBinding: "fixed",
    modelSelection: { instanceId: cursor, model: "auto-smart" },
    memoryMode: "persistent",
    avatar: { mode: "model" },
    specialties: [],
    mountedSkills: [],
    updatedAt: botUpdatedAt,
    ...overrides,
  };
}

const botSettings: UnifiedSettings = {
  ...DEFAULT_UNIFIED_SETTINGS,
  botModeEnabled: true,
  collaboration: {
    ...DEFAULT_UNIFIED_SETTINGS.collaboration,
    bots: {
      "lead-bot": botProfile({ id: "lead-bot" }),
      "helper-bot": botProfile({
        id: "helper-bot",
        name: "Helper",
        role: "Ephemeral helper",
        roleKind: "both",
        modelBinding: "auto",
        modelSelection: null,
        memoryMode: "ephemeral",
      }),
    },
  },
};

function botThread(id: string, botId: string | null) {
  return {
    ...cursorThread(id),
    botId,
  } as EnvironmentThreadShell;
}

function BotMenu(props: {
  readonly thread: EnvironmentThreadShell;
  readonly settings?: UnifiedSettings;
  readonly providers?: ReadonlyArray<ServerProvider>;
}) {
  const { onProviderModelSelectStable, onBotSelectStable } = useComposerSelection({
    environmentId,
    composerDraftTarget: scopeThreadRef(environmentId, props.thread.id),
    draftThread: null,
    activeThread: props.thread,
    activeRuntime: null,
    activeProjectSettings: { settings: { newWorktreesStartFromOrigin: false } },
    settings: props.settings ?? botSettings,
    providerStatuses: props.providers ?? providers,
    lockedProvider: null,
    supportsProviderSwitchingViaHandoff: true,
    multipleModelSelections: null,
    runtimeMode: "full-access",
    isLocalDraftThread: false,
    canOverrideServerThreadEnvMode: false,
    setPendingServerThreadEnvModeEntry: () => {},
    setPendingServerThreadStartFromOriginByThreadId: () => {},
    scheduleComposerFocus: () => {},
  });
  return (
    <>
      <button type="button" onClick={() => onBotSelectStable("lead-bot")}>
        Select lead Bot
      </button>
      <button type="button" onClick={() => onBotSelectStable("helper-bot")}>
        Select helper Bot
      </button>
      <button type="button" onClick={() => onProviderModelSelectStable(cursor, "auto-smart")}>
        Pick plain model
      </button>
    </>
  );
}

it("selecting a fixed-model Bot applies its bound model and Bot binding", async () => {
  const { setModelSelection } = setup();
  setModelSelection.mockResolvedValue(AsyncResult.success(undefined));
  const thread = botThread("thread-bot-fixed", null);
  await using _screen = await render(
    <AppAtomRegistryProvider>
      <BotMenu thread={thread} />
    </AppAtomRegistryProvider>,
  );
  await page.getByRole("button", { name: "Select lead Bot" }).click();
  await vi.waitFor(() => expect(setModelSelection).toHaveBeenCalledTimes(1));
  expect(setModelSelection.mock.calls[0]?.[0]).toMatchObject({
    environmentId,
    input: {
      threadId: thread.id,
      botId: "lead-bot",
      modelSelection: { instanceId: cursor, model: "auto-smart" },
    },
  });
});

it("selecting an auto-dispatch Bot keeps the current model and only binds the Bot", async () => {
  const { setModelSelection } = setup();
  setModelSelection.mockResolvedValue(AsyncResult.success(undefined));
  const thread = botThread("thread-bot-auto", null);
  await using _screen = await render(
    <AppAtomRegistryProvider>
      <BotMenu thread={thread} />
    </AppAtomRegistryProvider>,
  );
  await page.getByRole("button", { name: "Select helper Bot" }).click();
  await vi.waitFor(() => expect(setModelSelection).toHaveBeenCalledTimes(1));
  const call = setModelSelection.mock.calls[0]?.[0] as {
    readonly input: Record<string, unknown>;
  };
  expect(call.input).toMatchObject({ threadId: thread.id, botId: "helper-bot" });
  expect(call.input).not.toHaveProperty("modelSelection");
});

it("applies a fixed Bot's options when its bound model matches the current model", async () => {
  const { setModelSelection } = setup();
  setModelSelection.mockResolvedValue(AsyncResult.success(undefined));
  const reasoningProviders: ReadonlyArray<ServerProvider> = providers.map((provider) => ({
    ...provider,
    models: provider.models.map((model) => ({
      ...model,
      capabilities: {
        optionDescriptors: [
          {
            id: "reasoningEffort",
            label: "Reasoning",
            type: "select" as const,
            options: [
              { id: "medium", label: "Medium", isDefault: true },
              { id: "high", label: "High" },
            ],
            currentValue: "medium",
          },
        ],
      },
    })),
  }));
  const thread = {
    ...botThread("thread-bot-same-model-options", null),
    modelSelection: createModelSelection(cursor, "auto-smart", [
      { id: "reasoningEffort", value: "medium" },
    ]),
  } as EnvironmentThreadShell;
  const settings: UnifiedSettings = {
    ...botSettings,
    collaboration: {
      ...botSettings.collaboration,
      bots: {
        ...botSettings.collaboration.bots,
        "lead-bot": botProfile({
          id: "lead-bot",
          modelSelection: {
            instanceId: cursor,
            model: "auto-smart",
            options: [{ id: "reasoningEffort", value: "high" }],
          },
        }),
      },
    },
  };
  await using _screen = await render(
    <AppAtomRegistryProvider>
      <BotMenu thread={thread} settings={settings} providers={reasoningProviders} />
    </AppAtomRegistryProvider>,
  );
  await page.getByRole("button", { name: "Select lead Bot" }).click();
  await vi.waitFor(() => expect(setModelSelection).toHaveBeenCalledTimes(1));
  expect(setModelSelection.mock.calls[0]?.[0]).toMatchObject({
    environmentId,
    input: {
      threadId: thread.id,
      botId: "lead-bot",
      modelSelection: {
        instanceId: cursor,
        model: "auto-smart",
        options: [{ id: "reasoningEffort", value: "high" }],
      },
    },
  });
});

it("picking a plain model while a Bot is active clears the Bot binding", async () => {
  const { setModelSelection } = setup();
  setModelSelection.mockResolvedValue(AsyncResult.success(undefined));
  const thread = botThread("thread-bot-clear", "lead-bot");
  await using _screen = await render(
    <AppAtomRegistryProvider>
      <BotMenu thread={thread} />
    </AppAtomRegistryProvider>,
  );
  await page.getByRole("button", { name: "Pick plain model" }).click();
  await vi.waitFor(() => expect(setModelSelection).toHaveBeenCalledTimes(1));
  expect(setModelSelection.mock.calls[0]?.[0]).toMatchObject({
    environmentId,
    input: {
      threadId: thread.id,
      botId: null,
      modelSelection: { instanceId: cursor, model: "auto-smart" },
    },
  });
});

it("ignores Bot selection while Bot mode is disabled", async () => {
  const { setModelSelection } = setup();
  const thread = botThread("thread-bot-off", null);
  await using _screen = await render(
    <AppAtomRegistryProvider>
      <BotMenu thread={thread} settings={{ ...botSettings, botModeEnabled: false }} />
    </AppAtomRegistryProvider>,
  );
  await page.getByRole("button", { name: "Select lead Bot" }).click();
  expect(setModelSelection).not.toHaveBeenCalled();
});

it("rolls back the optimistic model override when a Bot pick fails", async () => {
  const { setModelSelection } = setup();
  setModelSelection.mockResolvedValue(AsyncResult.failure(Cause.fail(new Error("offline"))));
  const thread = botThread("thread-bot-rollback", null);
  appAtomRegistry.set(shellAtom(thread.id), thread);
  await using _screen = await render(
    <AppAtomRegistryProvider>
      <BotMenu thread={thread} />
    </AppAtomRegistryProvider>,
  );
  await page.getByRole("button", { name: "Select lead Bot" }).click();
  await vi.waitFor(() => expect(setModelSelection).toHaveBeenCalledTimes(1));
  expect(setModelSelection.mock.calls[0]?.[0]).toMatchObject({
    environmentId,
    input: {
      threadId: thread.id,
      botId: "lead-bot",
      modelSelection: { instanceId: cursor, model: "auto-smart" },
    },
  });
  await vi.waitFor(() => {
    const draft = useComposerDraftStore
      .getState()
      .getComposerDraft(scopeThreadRef(environmentId, thread.id));
    expect(draft?.modelSelectionByProvider[cursor]).toBeUndefined();
    expect(draft?.activeProvider ?? null).toBeNull();
  });
});
