import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { CommandId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { BotId, CollaborationBotProfile } from "@t3tools/contracts/bot";
import type { OrchestrationV2ServerCommand, OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";

import * as ServerConfig from "../config.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as BotHomeThreadService from "./BotHomeThreadService.ts";
import * as BotMemoryService from "./BotMemoryService.ts";

const decodeBot = Schema.decodeSync(CollaborationBotProfile);
class FakeThreadDispatchError extends Schema.TaggedError<FakeThreadDispatchError>()(
  "FakeThreadDispatchError",
  { message: Schema.String },
) {}
const scratchProjectId = ProjectId.make("scratch-project");
const codexInstanceId = ProviderInstanceId.make("codex");

const fixedModel = { instanceId: codexInstanceId, model: "gpt-5.4" } as const;

const makeBot = (
  id: string,
  overrides: {
    readonly enabled?: boolean;
    readonly memoryMode?: "persistent" | "ephemeral";
    readonly modelBinding?: "fixed" | "auto";
    readonly modelSelection?: typeof fixedModel | null;
    readonly name?: string;
  } = {},
): CollaborationBotProfile =>
  decodeBot({
    id,
    name: overrides.name ?? id,
    role: "Reviewer",
    enabled: overrides.enabled ?? true,
    memoryMode: overrides.memoryMode ?? "persistent",
    modelBinding: overrides.modelBinding ?? "fixed",
    ...(overrides.modelBinding === "auto"
      ? { modelSelection: overrides.modelSelection ?? null }
      : { modelSelection: overrides.modelSelection ?? fixedModel }),
    updatedAt: "2026-01-01T00:00:00Z",
  });

const at = (iso: string) => DateTime.makeUnsafe(iso);

const makeShell = (
  id: string,
  overrides: Partial<{
    readonly projectId: ProjectId;
    readonly title: string;
    readonly botId: string | null;
    readonly botHomeChat: boolean;
    readonly status: OrchestrationV2ThreadShell["status"];
    readonly activeRunId: OrchestrationV2ThreadShell["activeRunId"];
    readonly activityRunStatus: OrchestrationV2ThreadShell["activityRunStatus"];
    readonly pendingRuntimeRequest: OrchestrationV2ThreadShell["pendingRuntimeRequest"];
    readonly archivedAt: OrchestrationV2ThreadShell["archivedAt"];
    readonly deletedAt: OrchestrationV2ThreadShell["deletedAt"];
    readonly createdAt: DateTime.Utc;
    readonly updatedAt: DateTime.Utc;
  }> = {},
): OrchestrationV2ThreadShell =>
  ({
    id: ThreadId.make(id),
    projectId: scratchProjectId,
    title: id,
    botId: "alpha",
    botHomeChat: true,
    status: "idle",
    activeRunId: null,
    activityRunStatus: null,
    pendingRuntimeRequest: null,
    archivedAt: null,
    deletedAt: null,
    createdAt: at("2026-01-01T00:00:00.000Z"),
    updatedAt: at("2026-01-01T00:00:00.000Z"),
    ...overrides,
  }) as unknown as OrchestrationV2ThreadShell;

interface FakeThreadState {
  readonly shells: Array<OrchestrationV2ThreadShell>;
  readonly commands: Array<OrchestrationV2ServerCommand>;
  readonly subagentsByThread: Map<string, Array<Record<string, unknown>>>;
  ensureScratchCalls: number;
  nextThread: number;
  nextCommand: number;
  ensureStarted?: Deferred.Deferred<void>;
  ensureGate?: Deferred.Deferred<void>;
  failCreate?: boolean;
  recordPolls?: number;
  activeChildPollBudget?: number;
  readonly threadIdPrefix?: string;
  readonly commandIdPrefix?: string;
}

const makeState = (): FakeThreadState => ({
  shells: [],
  commands: [],
  subagentsByThread: new Map(),
  ensureScratchCalls: 0,
  nextThread: 0,
  nextCommand: 0,
});

const makeFoldersLayer = (state: FakeThreadState) =>
  Layer.succeed(
    ManagedProjectFolders.ManagedProjectFolders,
    ManagedProjectFolders.ManagedProjectFolders.of({
      scratchRoot: Effect.succeedNone,
      settledScratchRoot: Effect.succeedNone,
      relocateScratchProject: Effect.void,
      ensureScratchProject: Effect.gen(function* () {
        state.ensureScratchCalls++;
        if (state.ensureStarted !== undefined) {
          yield* Deferred.succeed(state.ensureStarted, undefined);
        }
        if (state.ensureGate !== undefined) yield* Deferred.await(state.ensureGate);
        return { projectId: scratchProjectId };
      }),
      isScratchProject: (projectId) => Effect.succeed(projectId === scratchProjectId),
      folderForThread: (input: { readonly threadId: ThreadId }) =>
        Effect.succeedSome(`scratch/${input.threadId}`),
      namedProjectsRoot: "",
      createNamedProject: () => Effect.die("unused"),
    }),
  );

const makeThreadsLayer = (state: FakeThreadState) =>
  Layer.succeed(
    ThreadManagementService.ThreadManagementService,
    ThreadManagementService.ThreadManagementService.of({
      listActiveShellIndex: () =>
        Effect.sync(() =>
          state.shells
            .filter((shell) => shell.deletedAt === null && shell.archivedAt === null)
            .map((shell) => ({
              id: shell.id,
              projectId: shell.projectId,
              botHomeChat: shell.botHomeChat,
            })),
        ),
      getShellSnapshot: (options?: { readonly threadIds?: ReadonlyArray<ThreadId> }) =>
        Effect.sync(() => {
          const allowed = options?.threadIds ? new Set(options.threadIds) : null;
          return {
            schemaVersion: 1,
            snapshotSequence: 0,
            threads: allowed
              ? state.shells.filter((shell) => allowed.has(shell.id))
              : [...state.shells],
            archivedThreads: [],
          };
        }),
      getThreadRecords: (threadId: string) =>
        Effect.sync(() => {
          state.recordPolls = (state.recordPolls ?? 0) + 1;
          if ((state.activeChildPollBudget ?? 0) > 0) {
            state.activeChildPollBudget = (state.activeChildPollBudget ?? 0) - 1;
            return {
              subagents: [{ origin: "app_owned", childThreadId: "delegated-child-1" }],
            };
          }
          return { subagents: [...(state.subagentsByThread.get(threadId) ?? [])] };
        }),
      dispatch: (
        command: Parameters<
          ThreadManagementService.ThreadManagementService["Service"]["dispatch"]
        >[0],
      ) =>
        Effect.suspend(() => {
          if (command.type === "thread.create" && state.failCreate === true) {
            return Effect.fail(new FakeThreadDispatchError({ message: "create failed" })) as never;
          }
          return Effect.sync(() => {
            state.commands.push(command);
            if (command.type === "thread.create") {
              const now = at("2026-01-01T00:00:00.000Z");
              state.shells.push(
                makeShell(command.threadId, {
                  projectId: command.projectId,
                  title: command.title,
                  botId: command.botId ?? null,
                  botHomeChat: command.botHomeChat === true,
                  createdAt: now,
                  updatedAt: now,
                }),
              );
            } else if (command.type === "thread.archive") {
              const index = state.shells.findIndex((shell) => shell.id === command.threadId);
              if (index >= 0) {
                state.shells[index] = makeShell(command.threadId, {
                  ...state.shells[index],
                  archivedAt: at("2026-01-02T00:00:00.000Z"),
                });
              }
            } else if (command.type === "thread.unarchive") {
              const index = state.shells.findIndex((shell) => shell.id === command.threadId);
              if (index >= 0) {
                state.shells[index] = makeShell(command.threadId, {
                  ...state.shells[index],
                  archivedAt: null,
                });
              }
            } else if (command.type === "thread.stop") {
              const index = state.shells.findIndex((shell) => shell.id === command.threadId);
              if (index >= 0) {
                state.shells[index] = makeShell(command.threadId, {
                  ...state.shells[index],
                  status: "interrupted",
                  activeRunId: null,
                  activityRunStatus: null,
                });
              }
            }
            return { sequence: state.commands.length, storedEvents: [] } as never;
          });
        }),
    } as never),
  );

const makeIdsLayer = (state: FakeThreadState) =>
  Layer.succeed(
    IdAllocator.IdAllocatorV2,
    IdAllocator.IdAllocatorV2.of({
      allocate: {
        thread: () =>
          Effect.sync(() => {
            state.nextThread++;
            return ThreadId.make(`${state.threadIdPrefix ?? "home-thread"}-${state.nextThread}`);
          }),
        command: () =>
          Effect.sync(() => {
            state.nextCommand++;
            return CommandId.make(
              `${state.commandIdPrefix ?? "home-command"}-${state.nextCommand}`,
            );
          }),
      } as never,
      derive: {} as never,
    }),
  );

const makeServiceLayer = (input: {
  readonly state: FakeThreadState;
  readonly settings: Parameters<typeof ServerSettings.layerTest>[0];
  readonly extra?: Layer.Layer<
    ProviderRegistry.ProviderRegistry | ProviderAdapterRegistry.ProviderAdapterRegistryV2
  >;
}) => {
  const { state } = input;
  const deps = Layer.mergeAll(
    ServerSettings.layerTest(input.settings),
    makeFoldersLayer(state),
    makeThreadsLayer(state),
    makeIdsLayer(state),
  );
  return BotHomeThreadService.layer.pipe(
    Layer.provide(input.extra === undefined ? deps : Layer.merge(deps, input.extra)),
  );
};

const providerSnapshot = {
  instanceId: codexInstanceId,
  driver: ProviderDriverKind.make("codex"),
  enabled: true,
  installed: true,
  version: "test",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-01-01T00:00:00Z",
  models: [{ slug: "gpt-5.4", name: "gpt-5.4", isCustom: false, capabilities: null }],
  slashCommands: [],
  skills: [],
} as unknown as ServerProvider;

it.effect("opens one idempotent Home Chat in the scratch project with the Bot's fixed model", () =>
  Effect.gen(function* () {
    const state = makeState();
    const layer = makeServiceLayer({
      state,
      settings: {
        botModeEnabled: true,
        collaboration: { bots: { alpha: makeBot("alpha", { name: "Alpha" }) } },
      },
    });
    yield* Effect.gen(function* () {
      const service = yield* BotHomeThreadService.BotHomeThreadService;
      const first = yield* service.openHomeThread({ botId: BotId.make("alpha") });
      expect(first).toEqual({ threadId: "home-thread-1", created: true });
      const second = yield* service.openHomeThread({ botId: BotId.make("alpha") });
      expect(second).toEqual({ threadId: first.threadId, created: false });
      expect(state.ensureScratchCalls).toBe(1);
      const creates = state.commands.filter((command) => command.type === "thread.create");
      expect(creates).toHaveLength(1);
      expect(creates[0]).toMatchObject({
        type: "thread.create",
        threadId: first.threadId,
        projectId: scratchProjectId,
        title: "Alpha",
        modelSelection: fixedModel,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: "scratch/home-thread-1",
        botId: "alpha",
        botHomeChat: true,
        createdBy: "user",
        creationSource: "server",
      });
    }).pipe(Effect.provide(layer));
  }),
);

it.effect("reuses the most recent active Home Chat and ignores archived or deleted ones", () =>
  Effect.gen(function* () {
    const state = makeState();
    state.shells.push(
      makeShell("home-older", {
        updatedAt: at("2026-01-01T00:00:00.000Z"),
      }),
      makeShell("home-newer", {
        updatedAt: at("2026-01-03T00:00:00.000Z"),
      }),
      makeShell("home-archived", {
        updatedAt: at("2026-01-04T00:00:00.000Z"),
        archivedAt: at("2026-01-05T00:00:00.000Z"),
      }),
      makeShell("home-deleted", {
        updatedAt: at("2026-01-06T00:00:00.000Z"),
        deletedAt: at("2026-01-07T00:00:00.000Z"),
      }),
      makeShell("home-other-bot", {
        botId: "beta",
        updatedAt: at("2026-01-08T00:00:00.000Z"),
      }),
    );
    const layer = makeServiceLayer({
      state,
      settings: {
        botModeEnabled: true,
        collaboration: {
          bots: { alpha: makeBot("alpha"), beta: makeBot("beta") },
        },
      },
    });
    yield* Effect.gen(function* () {
      const service = yield* BotHomeThreadService.BotHomeThreadService;
      const result = yield* service.openHomeThread({ botId: BotId.make("alpha") });
      expect(result).toEqual({ threadId: "home-newer", created: false });
      expect(state.ensureScratchCalls).toBe(0);
      expect(state.commands).toEqual([]);
    }).pipe(Effect.provide(layer));
  }),
);

it.effect("rejects disabled Labs, unknown, disabled and ephemeral Bots", () =>
  Effect.gen(function* () {
    const bots = {
      alpha: makeBot("alpha"),
      disabled: makeBot("disabled", { enabled: false }),
      temp: makeBot("temp", { memoryMode: "ephemeral" }),
    };
    const expectFailure = (input: {
      readonly botId: string;
      readonly enabled: boolean;
      readonly reason: string;
    }) =>
      Effect.gen(function* () {
        const state = makeState();
        const layer = makeServiceLayer({
          state,
          settings: { botModeEnabled: input.enabled, collaboration: { bots } },
        });
        yield* Effect.gen(function* () {
          const service = yield* BotHomeThreadService.BotHomeThreadService;
          const error = yield* service
            .openHomeThread({ botId: BotId.make(input.botId) })
            .pipe(Effect.flip);
          expect(error.reason).toBe(input.reason);
          expect(state.ensureScratchCalls).toBe(0);
          expect(state.commands).toEqual([]);
          const resetError = yield* service
            .resetHomeThread({ botId: BotId.make(input.botId) })
            .pipe(Effect.flip);
          expect(resetError.reason).toBe(input.reason);
        }).pipe(Effect.provide(layer));
      });
    yield* expectFailure({ botId: "alpha", enabled: false, reason: "bot_mode_disabled" });
    yield* expectFailure({ botId: "missing", enabled: true, reason: "not_found" });
    yield* expectFailure({ botId: "disabled", enabled: true, reason: "bot_disabled" });
    yield* expectFailure({ botId: "temp", enabled: true, reason: "not_persistent" });
  }),
);

it.effect("serializes concurrent opens so only one Home Chat is ever created", () =>
  Effect.gen(function* () {
    const state = makeState();
    const started = yield* Deferred.make<void>();
    const gate = yield* Deferred.make<void>();
    state.ensureStarted = started;
    state.ensureGate = gate;
    const layer = makeServiceLayer({
      state,
      settings: {
        botModeEnabled: true,
        collaboration: { bots: { alpha: makeBot("alpha") } },
      },
    });
    yield* Effect.gen(function* () {
      const service = yield* BotHomeThreadService.BotHomeThreadService;
      const first = yield* service
        .openHomeThread({ botId: BotId.make("alpha") })
        .pipe(Effect.forkChild);
      yield* Deferred.await(started);
      const second = yield* service
        .openHomeThread({ botId: BotId.make("alpha") })
        .pipe(Effect.forkChild);
      yield* Deferred.succeed(gate, undefined);
      const [firstResult, secondResult] = yield* Effect.all([
        Fiber.join(first),
        Fiber.join(second),
      ]);
      expect(firstResult.created).toBe(true);
      expect(secondResult.created).toBe(false);
      expect(secondResult.threadId).toBe(firstResult.threadId);
      expect(state.ensureScratchCalls).toBe(1);
      expect(state.commands.filter((command) => command.type === "thread.create")).toHaveLength(1);
    }).pipe(Effect.provide(layer));
  }),
);

it.effect("resolves an auto Bot's model once and reports unavailable when none is available", () =>
  Effect.gen(function* () {
    const autoBot = makeBot("auto", { modelBinding: "auto" });
    const state = makeState();
    const providerLayer = Layer.mergeAll(
      Layer.succeed(
        ProviderRegistry.ProviderRegistry,
        ProviderRegistry.ProviderRegistry.of({
          getProviders: Effect.succeed([providerSnapshot]),
        } as never),
      ),
      Layer.succeed(
        ProviderAdapterRegistry.ProviderAdapterRegistryV2,
        ProviderAdapterRegistry.ProviderAdapterRegistryV2.of({
          list: () => Effect.succeed([codexInstanceId]),
        } as never),
      ),
    );
    const layer = makeServiceLayer({
      state,
      settings: {
        botModeEnabled: true,
        collaboration: { bots: { auto: autoBot } },
      },
      extra: providerLayer,
    });
    yield* Effect.gen(function* () {
      const service = yield* BotHomeThreadService.BotHomeThreadService;
      const result = yield* service.openHomeThread({ botId: BotId.make("auto") });
      expect(result.created).toBe(true);
      const create = state.commands.find((command) => command.type === "thread.create");
      expect(create).toMatchObject({
        modelSelection: { instanceId: codexInstanceId, model: "gpt-5.4" },
      });
    }).pipe(Effect.provide(layer));

    const noModelState = makeState();
    const noModelLayer = makeServiceLayer({
      state: noModelState,
      settings: {
        botModeEnabled: true,
        collaboration: { bots: { auto: autoBot } },
      },
    });
    yield* Effect.gen(function* () {
      const service = yield* BotHomeThreadService.BotHomeThreadService;
      const error = yield* service.openHomeThread({ botId: BotId.make("auto") }).pipe(Effect.flip);
      expect(error.reason).toBe("unavailable");
    }).pipe(Effect.provide(noModelLayer));
  }),
);

it.effect(
  "reset stops an active Home Chat, archives it, creates a fresh one and keeps memory",
  () =>
    Effect.gen(function* () {
      const state = makeState();
      state.shells.push(
        makeShell("home-active", {
          status: "running",
          activeRunId: "run-1" as never,
          activityRunStatus: "running",
          updatedAt: at("2026-01-02T00:00:00.000Z"),
        }),
      );
      const bot = makeBot("alpha");
      const settings = {
        botModeEnabled: true,
        collaboration: { bots: { alpha: bot } },
      };
      const serviceLayer = makeServiceLayer({ state, settings });
      const memoryLayer = BotMemoryService.layer.pipe(
        Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "bot-home-memory-" })),
        Layer.provideMerge(Layer.merge(ServerSettings.layerTest(settings), NodeServices.layer)),
      );
      const layer = Layer.merge(serviceLayer, memoryLayer);
      yield* Effect.gen(function* () {
        const service = yield* BotHomeThreadService.BotHomeThreadService;
        const memory = yield* BotMemoryService.BotMemoryService;
        const projectId = ProjectId.make("project-one");
        yield* memory.updateProfileContent({
          botId: "alpha",
          soul: "keep soul",
          globalMemory: "keep global",
          projectId,
          projectMemory: "keep project",
        });
        yield* memory.updateProjectMemory({
          projectId,
          mode: "replace",
          content: "keep shared",
        });
        const before = yield* memory.getProfileContent({
          botId: "alpha",
          projectId,
        });
        const beforeShared = yield* memory.getProjectMemory({ projectId });

        const result = yield* service.resetHomeThread({ botId: BotId.make("alpha") });
        expect(result.previousThreadId).toBe("home-active");
        expect(result.threadId).toBe("home-thread-1");
        expect(state.commands.map((command) => command.type)).toEqual([
          "thread.stop",
          "thread.archive",
          "thread.create",
        ]);
        const stop = state.commands.find((command) => command.type === "thread.stop");
        expect(stop).toMatchObject({
          threadId: "home-active",
          reason: "Bot Home Chat reset.",
          cancelQueued: true,
        });
        const create = state.commands.find((command) => command.type === "thread.create");
        expect(create).toMatchObject({
          threadId: result.threadId,
          botId: "alpha",
          botHomeChat: true,
          title: "alpha",
          projectId: scratchProjectId,
        });

        expect(
          yield* memory.getProfileContent({
            botId: "alpha",
            projectId,
          }),
        ).toEqual(before);
        expect(yield* memory.getProjectMemory({ projectId })).toEqual(beforeShared);
      }).pipe(Effect.provide(layer));
    }),
);

it.effect("reset without an existing Home Chat only creates a fresh one", () =>
  Effect.gen(function* () {
    const state = makeState();
    const layer = makeServiceLayer({
      state,
      settings: {
        botModeEnabled: true,
        collaboration: { bots: { alpha: makeBot("alpha") } },
      },
    });
    yield* Effect.gen(function* () {
      const service = yield* BotHomeThreadService.BotHomeThreadService;
      const result = yield* service.resetHomeThread({ botId: BotId.make("alpha") });
      expect(result).toEqual({ threadId: "home-thread-1", previousThreadId: null });
      expect(state.commands.map((command) => command.type)).toEqual(["thread.create"]);
    }).pipe(Effect.provide(layer));
  }),
);

it.effect("reset archives every active Home Chat and reports the newest as previous", () =>
  Effect.gen(function* () {
    const state = makeState();
    state.shells.push(
      makeShell("home-old", {
        status: "idle",
        updatedAt: at("2026-01-01T00:00:00.000Z"),
      }),
      makeShell("home-new", {
        status: "idle",
        updatedAt: at("2026-01-02T00:00:00.000Z"),
      }),
    );
    const layer = makeServiceLayer({
      state,
      settings: {
        botModeEnabled: true,
        collaboration: { bots: { alpha: makeBot("alpha") } },
      },
    });
    yield* Effect.gen(function* () {
      const service = yield* BotHomeThreadService.BotHomeThreadService;
      const result = yield* service.resetHomeThread({ botId: BotId.make("alpha") });
      expect(result.previousThreadId).toBe("home-new");
      const types = state.commands.map((command) =>
        command.type === "thread.archive" ? `archive:${command.threadId}` : command.type,
      );
      expect(types).toEqual(["archive:home-new", "archive:home-old", "thread.create"]);
      expect(state.commands.some((command) => command.type === "thread.stop")).toBe(false);
    }).pipe(Effect.provide(layer));
  }),
);

it.effect(
  "reset returns the current Home Chat without side effects when expectedThreadId is stale",
  () =>
    Effect.gen(function* () {
      const state = makeState();
      state.shells.push(
        makeShell("home-current", {
          status: "running",
          activeRunId: "run-1" as never,
          updatedAt: at("2026-01-02T00:00:00.000Z"),
        }),
      );
      const layer = makeServiceLayer({
        state,
        settings: {
          botModeEnabled: true,
          collaboration: { bots: { alpha: makeBot("alpha") } },
        },
      });
      yield* Effect.gen(function* () {
        const service = yield* BotHomeThreadService.BotHomeThreadService;
        const result = yield* service.resetHomeThread({
          botId: BotId.make("alpha"),
          expectedThreadId: ThreadId.make("home-stale"),
        });
        expect(result).toEqual({ threadId: "home-current", previousThreadId: null });
        expect(state.commands).toEqual([]);
      }).pipe(Effect.provide(layer));
    }),
);

it.effect("reset with a matching expectedThreadId replaces the current Home Chat", () =>
  Effect.gen(function* () {
    const state = makeState();
    state.shells.push(
      makeShell("home-current", {
        status: "idle",
        updatedAt: at("2026-01-02T00:00:00.000Z"),
      }),
    );
    const layer = makeServiceLayer({
      state,
      settings: {
        botModeEnabled: true,
        collaboration: { bots: { alpha: makeBot("alpha") } },
      },
    });
    yield* Effect.gen(function* () {
      const service = yield* BotHomeThreadService.BotHomeThreadService;
      const result = yield* service.resetHomeThread({
        botId: BotId.make("alpha"),
        expectedThreadId: ThreadId.make("home-current"),
      });
      expect(result).toEqual({ threadId: "home-thread-1", previousThreadId: "home-current" });
      expect(state.commands.map((command) => command.type)).toEqual([
        "thread.archive",
        "thread.create",
      ]);
    }).pipe(Effect.provide(layer));
  }),
);

it.effect(
  "reset preflights the replacement before stopping or archiving the current Home Chat",
  () =>
    Effect.gen(function* () {
      const autoBot = makeBot("auto", { modelBinding: "auto" });
      const state = makeState();
      state.shells.push(
        makeShell("home-current", {
          botId: "auto",
          status: "running",
          activeRunId: "run-1" as never,
          updatedAt: at("2026-01-02T00:00:00.000Z"),
        }),
      );
      const layer = makeServiceLayer({
        state,
        settings: {
          botModeEnabled: true,
          collaboration: { bots: { auto: autoBot } },
        },
      });
      yield* Effect.gen(function* () {
        const service = yield* BotHomeThreadService.BotHomeThreadService;
        const error = yield* service
          .resetHomeThread({ botId: BotId.make("auto") })
          .pipe(Effect.flip);
        expect(error.reason).toBe("unavailable");
        expect(state.commands).toEqual([]);
      }).pipe(Effect.provide(layer));
    }),
);

it.effect("reset waits for active delegated children to finish before archiving", () =>
  Effect.gen(function* () {
    const state = makeState();
    state.shells.push(
      makeShell("home-current", {
        status: "idle",
        updatedAt: at("2026-01-02T00:00:00.000Z"),
      }),
    );
    state.activeChildPollBudget = 3;
    const layer = makeServiceLayer({
      state,
      settings: {
        botModeEnabled: true,
        collaboration: { bots: { alpha: makeBot("alpha") } },
      },
    });
    yield* Effect.gen(function* () {
      const service = yield* BotHomeThreadService.BotHomeThreadService;
      const fiber = yield* service
        .resetHomeThread({ botId: BotId.make("alpha") })
        .pipe(Effect.forkChild);
      for (let attempt = 0; attempt < 3; attempt += 1) {
        yield* TestClock.adjust("100 millis");
      }
      const result = yield* Fiber.join(fiber);
      expect(result.previousThreadId).toBe("home-current");
      expect(state.recordPolls).toBeGreaterThanOrEqual(4);
      const stopIndex = state.commands.findIndex((command) => command.type === "thread.stop");
      expect(stopIndex).toBeGreaterThanOrEqual(0);
      expect(state.commands[stopIndex]).toMatchObject({
        threadId: "home-current",
        cancelQueued: true,
      });
      expect(state.commands.map((command) => command.type)).toEqual([
        "thread.stop",
        "thread.archive",
        "thread.create",
      ]);
    }).pipe(Effect.provide(layer));
  }),
);

it.effect("reset unarchives the previous Home Chat when creating its replacement fails", () =>
  Effect.gen(function* () {
    const state = makeState();
    state.shells.push(
      makeShell("home-current", {
        status: "idle",
        updatedAt: at("2026-01-02T00:00:00.000Z"),
      }),
    );
    state.failCreate = true;
    const layer = makeServiceLayer({
      state,
      settings: {
        botModeEnabled: true,
        collaboration: { bots: { alpha: makeBot("alpha") } },
      },
    });
    yield* Effect.gen(function* () {
      const service = yield* BotHomeThreadService.BotHomeThreadService;
      const error = yield* service
        .resetHomeThread({ botId: BotId.make("alpha") })
        .pipe(Effect.flip);
      expect(error.reason).toBe("unavailable");
      expect(state.commands.map((command) => command.type)).toEqual([
        "thread.archive",
        "thread.unarchive",
      ]);
      const restored = state.shells.find((shell) => shell.id === "home-current");
      expect(restored?.archivedAt).toBeNull();
    }).pipe(Effect.provide(layer));
  }),
);
