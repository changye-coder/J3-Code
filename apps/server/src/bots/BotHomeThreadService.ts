import type { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { BotHomeThreadError, type BotHomeThreadErrorReason, type BotOpenHomeThreadInput, type BotOpenHomeThreadResult, type BotResetHomeThreadInput, type BotResetHomeThreadResult, type CollaborationBotProfile } from "@t3tools/contracts/bot";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import type { ServerSettings as ServerSettingsValue } from "@t3tools/contracts/settings";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";

import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { selectAutoBotModel } from "./botRouting.ts";

const ACTIVE_SHELL_STATUSES: ReadonlySet<string> = new Set([
  "queued",
  "preparing",
  "starting",
  "running",
  "waiting",
]);
const DELEGATED_STOP_POLL_INTERVAL = "100 millis";
const DELEGATED_STOP_TIMEOUT = "12 seconds";

const failure = (
  reason: BotHomeThreadErrorReason,
  message: string,
  cause?: unknown,
): BotHomeThreadError =>
  new BotHomeThreadError({
    reason,
    message,
    ...(cause === undefined ? {} : { cause }),
  });

const shellHasActiveWork = (shell: OrchestrationV2ThreadShell): boolean =>
  shell.activeRunId !== null ||
  shell.activityRunStatus != null ||
  ACTIVE_SHELL_STATUSES.has(shell.status) ||
  shell.pendingRuntimeRequest !== null ||
  (shell.pendingBackgroundTasks?.length ?? 0) > 0;

const compareHomeThreads = (
  left: OrchestrationV2ThreadShell,
  right: OrchestrationV2ThreadShell,
): number => {
  const byUpdated =
    DateTime.toEpochMillis(right.updatedAt) - DateTime.toEpochMillis(left.updatedAt);
  if (byUpdated !== 0) return byUpdated;
  const byCreated =
    DateTime.toEpochMillis(right.createdAt) - DateTime.toEpochMillis(left.createdAt);
  if (byCreated !== 0) return byCreated;
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
};

export class BotHomeThreadService extends Context.Service<
  BotHomeThreadService,
  {
    readonly openHomeThread: (
      input: BotOpenHomeThreadInput,
    ) => Effect.Effect<BotOpenHomeThreadResult, BotHomeThreadError>;
    readonly resetHomeThread: (
      input: BotResetHomeThreadInput,
    ) => Effect.Effect<BotResetHomeThreadResult, BotHomeThreadError>;
  }
>()("t3/bots/BotHomeThreadService") {}

const make = Effect.gen(function* () {
  const settings = yield* ServerSettings.ServerSettingsService;
  const managedFolders = yield* ManagedProjectFolders.ManagedProjectFolders;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const ids = yield* IdAllocator.IdAllocatorV2;
  const registry = Option.getOrUndefined(
    yield* Effect.serviceOption(ProviderRegistry.ProviderRegistry),
  );
  const adapters = Option.getOrUndefined(
    yield* Effect.serviceOption(ProviderAdapterRegistry.ProviderAdapterRegistryV2),
  );
  const fileSystem = Option.getOrUndefined(yield* Effect.serviceOption(FileSystem.FileSystem));

  const cleanupPreparedFolder = Effect.fn("BotHomeThreadService.cleanupPreparedFolder")(function* (
    worktreePath: string | null,
  ) {
    if (worktreePath === null || fileSystem === undefined) return;
    yield* fileSystem
      .remove(worktreePath, { recursive: true, force: true })
      .pipe(Effect.ignore({ log: true }));
  });

  const readSettings = settings.getSettings;
  const locks = new Map<string, { readonly mutex: Semaphore.Semaphore; users: number }>();
  const lock =
    (key: string) =>
    <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.acquireUseRelease(
        Effect.sync(() => {
          const entry = locks.get(key) ?? { mutex: Semaphore.makeUnsafe(1), users: 0 };
          entry.users++;
          locks.set(key, entry);
          return entry;
        }),
        (entry) => entry.mutex.withPermits(1)(effect),
        (entry) =>
          Effect.sync(() => {
            if (--entry.users === 0) locks.delete(key);
          }),
      );

  const allocateCommand = Effect.fn("BotHomeThreadService.allocateCommand")(function* (
    commandName: string,
  ) {
    return yield* ids.allocate
      .command({ fixtureName: "bot-home-thread", commandName })
      .pipe(
        Effect.mapError((cause) =>
          failure("unavailable", "Could not create the Bot Home Chat.", cause),
        ),
      );
  });

  const dispatch = Effect.fn("BotHomeThreadService.dispatch")(function* (
    command: Parameters<typeof threads.dispatch>[0],
    message: string,
  ) {
    return yield* threads
      .dispatch(command)
      .pipe(Effect.mapError((cause) => failure("unavailable", message, cause)));
  });

  const validateBot = Effect.fn("BotHomeThreadService.validateBot")(function* (botId: string) {
    const config = yield* readSettings.pipe(
      Effect.mapError((cause) => failure("unavailable", "Unable to read server settings.", cause)),
    );
    if (!config.botModeEnabled) {
      return yield* failure("bot_mode_disabled", "Bot mode is disabled.");
    }
    const bot = Object.hasOwn(config.collaboration.bots, botId)
      ? config.collaboration.bots[botId]
      : undefined;
    if (bot === undefined) return yield* failure("not_found", "Unknown Bot.");
    if (!bot.enabled) return yield* failure("bot_disabled", "This Bot is disabled.");
    if (bot.memoryMode !== "persistent") {
      return yield* failure("not_persistent", "Temporary Bots have no Home Chat.");
    }
    return { bot, config } as const;
  });

  const resolveInitialModel = Effect.fn("BotHomeThreadService.resolveInitialModel")(function* (
    bot: CollaborationBotProfile,
    projectId: ProjectId,
    config: ServerSettingsValue,
  ): Effect.fn.Return<ModelSelection, BotHomeThreadError> {
    if (bot.modelBinding === "fixed") {
      if (bot.modelSelection === null) {
        return yield* failure("unavailable", "This Bot has no bound model.");
      }
      return bot.modelSelection;
    }
    if (registry === undefined || adapters === undefined) {
      if (bot.modelSelection !== null) return bot.modelSelection;
      return yield* failure("unavailable", "No available model for this Bot.");
    }
    const providers = yield* registry.getProviders.pipe(
      Effect.mapError((cause) => failure("unavailable", "Unable to read providers.", cause)),
    );
    const registered = new Set(
      yield* adapters
        .list()
        .pipe(
          Effect.mapError((cause) => failure("unavailable", "Unable to read providers.", cause)),
        ),
    );
    const selected = selectAutoBotModel({
      providers,
      registered,
      settings: config,
      preferred: bot.modelSelection,
      projectId,
      task: "",
      nowMs: yield* Clock.currentTimeMillis,
    });
    if (selected === undefined) {
      return yield* failure("unavailable", "No available model for this Bot.");
    }
    return selected;
  });

  const activeHomeThreads = Effect.fn("BotHomeThreadService.activeHomeThreads")(
    function* (botId: string) {
      const index = yield* threads.listActiveShellIndex();
      const homeThreadIds = index
        .filter((entry) => entry.botHomeChat === true)
        .map((entry) => entry.id);
      if (homeThreadIds.length === 0) return [];
      const snapshot = yield* threads.getShellSnapshot({
        location: "active",
        threadIds: homeThreadIds,
      });
      return snapshot.threads
        .filter(
          (thread) =>
            thread.botHomeChat === true &&
            thread.botId === botId &&
            thread.deletedAt === null &&
            thread.archivedAt === null,
        )
        .toSorted(compareHomeThreads);
    },
    Effect.mapError((cause) => failure("unavailable", "Unable to read threads.", cause)),
  );

  const hasActiveDelegatedChildren = Effect.fn("BotHomeThreadService.hasActiveDelegatedChildren")(
    function* (threadId: ThreadId) {
      return yield* threads
        .getThreadRecords(threadId, ["subagents"], {
          subagentStatuses: ["pending", "running", "waiting"],
        })
        .pipe(
          Effect.map(({ subagents }) =>
            subagents.some(
              (task) =>
                task.origin === "app_owned" &&
                (task.childThreadId !== null || task.remoteChild !== undefined),
            ),
          ),
          Effect.catch((cause) =>
            Effect.logWarning("Could not read Bot Home Chat delegated children", {
              threadId,
              cause,
            }).pipe(Effect.as(false)),
          ),
        );
    },
  );

  const waitForDelegatedChildren = Effect.fn("BotHomeThreadService.waitForDelegatedChildren")(
    function* (threadIds: ReadonlyArray<ThreadId>) {
      if (threadIds.length === 0) return;
      const anyActive = Effect.forEach(threadIds, hasActiveDelegatedChildren).pipe(
        Effect.map((states) => states.some(Boolean)),
      );
      const remaining = yield* anyActive.pipe(
        Effect.repeat({
          while: (active) => active,
          schedule: Schedule.spaced(DELEGATED_STOP_POLL_INTERVAL),
        }),
        Effect.timeoutOption(DELEGATED_STOP_TIMEOUT),
      );
      if (Option.isNone(remaining)) {
        yield* Effect.logWarning("Timed out waiting for Bot Home Chat delegated children to stop", {
          threadCount: threadIds.length,
        });
      }
    },
  );

  const prepareHomeThread = Effect.fn("BotHomeThreadService.prepareHomeThread")(function* (
    bot: CollaborationBotProfile,
    config: ServerSettingsValue,
  ): Effect.fn.Return<
    {
      readonly threadId: ThreadId;
      readonly projectId: ProjectId;
      readonly selection: ModelSelection;
      readonly worktreePath: string | null;
    },
    BotHomeThreadError
  > {
    const scratch = yield* managedFolders.ensureScratchProject.pipe(
      Effect.mapError((cause) =>
        failure(
          "unavailable",
          cause.message.trim() || "Threads without a project are unavailable.",
          cause,
        ),
      ),
    );
    const selection = yield* resolveInitialModel(bot, scratch.projectId, config);
    const threadId = yield* ids.allocate
      .thread({ projectId: scratch.projectId })
      .pipe(
        Effect.mapError((cause) =>
          failure("unavailable", "Could not create the Bot Home Chat.", cause),
        ),
      );
    const worktreePath = yield* managedFolders
      .folderForThread({ projectId: scratch.projectId, threadId, text: bot.name })
      .pipe(
        Effect.map(Option.getOrNull),
        Effect.mapError((cause) =>
          failure("unavailable", "Could not create the folder for the Bot Home Chat.", cause),
        ),
      );
    return { threadId, projectId: scratch.projectId, selection, worktreePath };
  });

  const commitHomeThread = Effect.fn("BotHomeThreadService.commitHomeThread")(function* (
    bot: CollaborationBotProfile,
    prepared: Effect.Success<ReturnType<typeof prepareHomeThread>>,
  ): Effect.fn.Return<
    { readonly threadId: BotOpenHomeThreadResult["threadId"] },
    BotHomeThreadError
  > {
    const commandId = yield* allocateCommand("create");
    yield* dispatch(
      {
        type: "thread.create",
        commandId,
        threadId: prepared.threadId,
        projectId: prepared.projectId,
        title: bot.name,
        modelSelection: prepared.selection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: prepared.worktreePath,
        botId: bot.id,
        botHomeChat: true,
        createdBy: "user",
        creationSource: "server",
      },
      "Could not create the Bot Home Chat.",
    );
    return { threadId: prepared.threadId };
  });

  const threadAlreadyCommitted = Effect.fn("BotHomeThreadService.threadAlreadyCommitted")(
    function* (threadId: ThreadId) {
      return yield* threads.getShellSnapshot({ location: "active", threadIds: [threadId] }).pipe(
        Effect.map((snapshot) => snapshot.threads.some((thread) => thread.id === threadId)),
        // Conservative on lookup failure: assume committed so we never delete a live thread's folder.
        Effect.orElseSucceed(() => true),
      );
    },
  );

  const createHomeThread = Effect.fn("BotHomeThreadService.createHomeThread")(function* (
    bot: CollaborationBotProfile,
    config: ServerSettingsValue,
  ) {
    const prepared = yield* prepareHomeThread(bot, config);
    return yield* commitHomeThread(bot, prepared).pipe(
      Effect.onError(() =>
        threadAlreadyCommitted(prepared.threadId).pipe(
          Effect.flatMap((committed) =>
            committed ? Effect.void : cleanupPreparedFolder(prepared.worktreePath),
          ),
        ),
      ),
    );
  });

  const openHomeThread = Effect.fn("BotHomeThreadService.openHomeThread")(function* (
    input: BotOpenHomeThreadInput,
  ): Effect.fn.Return<BotOpenHomeThreadResult, BotHomeThreadError> {
    return yield* lock(input.botId)(
      Effect.gen(function* () {
        const { bot, config } = yield* validateBot(input.botId);
        const existing = (yield* activeHomeThreads(bot.id))[0];
        if (existing !== undefined) return { threadId: existing.id, created: false };
        const { threadId } = yield* createHomeThread(bot, config);
        return { threadId, created: true };
      }),
    );
  });

  const resetHomeThread = Effect.fn("BotHomeThreadService.resetHomeThread")(function* (
    input: BotResetHomeThreadInput,
  ): Effect.fn.Return<BotResetHomeThreadResult, BotHomeThreadError> {
    return yield* lock(input.botId)(
      Effect.gen(function* () {
        const { bot, config } = yield* validateBot(input.botId);
        const existing = yield* activeHomeThreads(bot.id);
        const currentActive = existing[0];
        if (
          input.expectedThreadId !== undefined &&
          currentActive !== undefined &&
          currentActive.id !== input.expectedThreadId
        ) {
          return { threadId: currentActive.id, previousThreadId: null };
        }
        // Preflight the replacement before stopping or archiving the current Home Chat.
        const prepared = yield* prepareHomeThread(bot, config);
        return yield* Effect.gen(function* () {
          const threadsToStop: Array<ThreadId> = [];
          for (const thread of existing) {
            if (shellHasActiveWork(thread) || (yield* hasActiveDelegatedChildren(thread.id))) {
              threadsToStop.push(thread.id);
            }
          }
          for (const threadId of threadsToStop) {
            yield* dispatch(
              {
                type: "thread.stop",
                commandId: yield* allocateCommand("reset-stop"),
                threadId,
                reason: "Bot Home Chat reset.",
                cancelQueued: true,
              },
              "Could not stop the previous Bot Home Chat.",
            );
          }
          yield* waitForDelegatedChildren(existing.map((thread) => thread.id));
          for (const thread of existing) {
            yield* dispatch(
              {
                type: "thread.archive",
                commandId: yield* allocateCommand("reset-archive"),
                threadId: thread.id,
              },
              "Could not archive the previous Bot Home Chat.",
            );
          }
          const previousThreadId = currentActive?.id ?? null;
          const created = yield* commitHomeThread(bot, prepared).pipe(
            Effect.onError(() =>
              threadAlreadyCommitted(prepared.threadId).pipe(
                Effect.flatMap((committed) =>
                  committed
                    ? Effect.void
                    : Effect.forEach(
                        existing,
                        (thread) =>
                          allocateCommand("reset-restore").pipe(
                            Effect.flatMap((commandId) =>
                              dispatch(
                                {
                                  type: "thread.unarchive",
                                  commandId,
                                  threadId: thread.id,
                                },
                                "Could not restore the previous Bot Home Chat.",
                              ),
                            ),
                            Effect.ignore,
                          ),
                        { discard: true },
                      ),
                ),
              ),
            ),
          );
          return { threadId: created.threadId, previousThreadId };
        }).pipe(
          Effect.onError(() =>
            threadAlreadyCommitted(prepared.threadId).pipe(
              Effect.flatMap((committed) =>
                committed ? Effect.void : cleanupPreparedFolder(prepared.worktreePath),
              ),
            ),
          ),
        );
      }),
    );
  });

  return BotHomeThreadService.of({
    openHomeThread,
    resetHomeThread,
  });
});

export const layer = Layer.effect(BotHomeThreadService, make);
