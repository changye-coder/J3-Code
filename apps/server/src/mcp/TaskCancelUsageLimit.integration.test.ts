import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EnvironmentId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderThreadId,
  ProviderTurnId,
  ThreadId,
  WORKSPACE_MISSING_ERROR_CODE,
  type OrchestrationV2DomainEvent,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Layer from "effect/Layer";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import * as Queue from "effect/Queue";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { ClaudeProviderCapabilitiesV2 } from "../orchestration-v2/Adapters/ClaudeAdapterV2.ts";
import * as CommandReceiptStore from "../orchestration-v2/CommandReceiptStore.ts";
import * as EffectOutbox from "../orchestration-v2/EffectOutbox.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as EffectWorker from "../orchestration-v2/EffectWorker.ts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderRuntimeRecoveryService from "../orchestration-v2/ProviderRuntimeRecoveryService.ts";
import { continueRestartedRun } from "../orchestration-v2/RestartContinuation.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as UsageLimitRecoveryWorker from "../orchestration-v2/UsageLimitRecoveryWorker.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ProviderReplayHarness from "../orchestration-v2/testkit/ProviderReplayHarness.ts";
import { checkpointWorkspace } from "@t3tools/provider-testing/replayWorkspace";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as SecretRequests from "../secrets/SecretRequests.ts";
import * as RemoteDelegation from "../peer/RemoteDelegation.ts";
import type { McpInvocationScope } from "./McpInvocationContext.ts";
import * as OrchestratorMcpService from "./OrchestratorMcpService.ts";

const driver = ProviderDriverKind.make("claudeAgent");
const instanceId = ProviderInstanceId.make("claudeAgent");
const modelSelection = { instanceId, model: "claude-test" };

type StartedTurn = {
  readonly turn: ProviderAdapter.ProviderAdapterV2TurnInput;
  readonly events: Queue.Queue<ProviderAdapter.ProviderAdapterV2Event>;
};

const makeAdapter = (
  cwd: string,
  turns: Array<StartedTurn>,
  interrupt: (input: ProviderAdapter.ProviderAdapterV2InterruptInput) => Effect.Effect<void>,
  steer: () => Effect.Effect<void> = () => Effect.die("unexpected steer"),
) => {
  const adapter: ProviderAdapter.ProviderAdapterV2["Service"] = {
    instanceId,
    driver,
    getCapabilities: () => Effect.succeed(ClaudeProviderCapabilitiesV2),
    planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
    openSession: (input) =>
      Effect.gen(function* () {
        const now = yield* DateTime.now;
        const events = yield* Queue.unbounded<ProviderAdapter.ProviderAdapterV2Event>();
        return {
          instanceId,
          driver,
          providerSessionId: input.providerSessionId,
          providerSession: {
            id: input.providerSessionId,
            driver,
            providerInstanceId: instanceId,
            status: "ready",
            cwd,
            model: modelSelection.model,
            capabilities: ClaudeProviderCapabilitiesV2,
            createdAt: now,
            updatedAt: now,
            lastError: null,
          },
          events: Stream.fromQueue(events),
          ensureThread: ({ threadId }) =>
            Effect.succeed({
              id: ProviderThreadId.make(`provider-thread:${threadId}`),
              driver,
              providerInstanceId: instanceId,
              providerSessionId: input.providerSessionId,
              appThreadId: threadId,
              ownerNodeId: null,
              nativeThreadRef: { driver, nativeId: `native:${threadId}`, strength: "strong" },
              nativeConversationHeadRef: null,
              status: "idle",
              firstRunOrdinal: null,
              lastRunOrdinal: null,
              handoffIds: [],
              forkedFrom: null,
              createdAt: now,
              updatedAt: now,
            }),
          resumeThread: ({ providerThread }) => Effect.succeed(providerThread),
          startTurn: (turn) =>
            Effect.gen(function* () {
              turns.push({ turn, events });
              yield* Queue.offer(events, {
                type: "provider_turn.updated",
                driver,
                providerTurn: {
                  id: ProviderTurnId.make(`provider-turn:${turn.attemptId}`),
                  providerThreadId: turn.providerThread.id,
                  nodeId: turn.rootNodeId,
                  runAttemptId: turn.attemptId,
                  nativeTurnRef: null,
                  ordinal: turn.providerTurnOrdinal,
                  status: "running",
                  startedAt: now,
                  completedAt: null,
                },
              });
            }),
          steerTurn: steer,
          interruptTurn: (input) => Effect.suspend(() => interrupt(input)),
          respondToRuntimeRequest: () => Effect.die("unused"),
          readThreadSnapshot: () => Effect.die("unused"),
          rollbackThread: () => Effect.die("unused"),
          forkThread: () => Effect.die("unused"),
        };
      }),
  };
  return adapter;
};

const makeLayer = (
  adapter: ProviderAdapter.ProviderAdapterV2["Service"],
  sweeps: Map<string, Effect.Effect<void>>,
  options: Pick<
    NonNullable<Parameters<typeof ProviderReplayHarness.layerWithRegistry>[2]>,
    | "databaseLayer"
    | "runContinuationWorker"
    | "recoverOnStartup"
    | "continueThreadsAfterServerUpdate"
  > = {},
) => {
  const databaseLayer = options.databaseLayer ?? SqlitePersistence.layerMemory;
  const layerAdapters = ProviderAdapterRegistry.layerSingle(adapter);
  const layerOrchestrator = ProviderReplayHarness.layerWithRegistry(
    { name: "task-cancel-usage-limit" },
    layerAdapters,
    { runEffectWorker: false, ...options },
  );
  const layerOrchestration = Layer.merge(
    layerOrchestrator,
    ThreadManagementService.layer.pipe(
      Layer.provide(layerOrchestrator),
      Layer.provide(ServerSettings.layerTest()),
      Layer.provide(CommandReceiptStore.layer.pipe(Layer.provide(databaseLayer))),
    ),
  );
  const layerRecovery = UsageLimitRecoveryWorker.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(Scheduler.Scheduler, {
          register: <E, R>(name: string, work: Effect.Effect<void, E, R>) =>
            Effect.gen(function* () {
              const context = yield* Effect.context<R>();
              sweeps.set(name, work.pipe(Effect.provideContext(context), Effect.orDie));
            }),
        }),
        ProjectionStore.layer.pipe(Layer.provide(databaseLayer)),
        ServerSettings.layerTest({ autoResumeLimitedThreads: true }),
      ),
    ),
  );
  const layerTest = Layer.merge(
    OrchestratorMcpService.layer.pipe(
      Layer.provide(Layer.mock(ThreadLaunchService.ThreadLaunchService)({})),
      Layer.provide(Layer.mock(GitVcsDriver.GitVcsDriver)({})),
    ),
    layerRecovery,
  ).pipe(
    Layer.provideMerge(layerOrchestration),
    Layer.provide(
      Layer.mergeAll(
        layerAdapters,
        Layer.mock(ProviderRegistry.ProviderRegistry)({
          getProviders: Effect.succeed([
            {
              instanceId,
              driver,
              enabled: true,
              installed: true,
              version: "test",
              status: "ready",
              auth: { status: "authenticated" },
              checkedAt: "2026-01-01T00:00:00.000Z",
              slashCommands: [],
              skills: [],
              models: [
                {
                  slug: modelSelection.model,
                  name: modelSelection.model,
                  isCustom: false,
                  capabilities: {
                    optionDescriptors: [
                      {
                        id: "effort",
                        label: "Effort",
                        type: "select",
                        options: [
                          { id: "low", label: "Low" },
                          { id: "high", label: "High" },
                        ],
                      },
                    ],
                  },
                },
              ],
            },
          ]),
        }),
        Layer.mock(ProjectService.ProjectService)({}),
        Layer.mock(SecretRequests.SecretRequests)({}),
        Layer.mock(RemoteDelegation.RemoteDelegation)({}),
        ServerSettings.layerTest(),
        Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
        NodeServices.layer,
        NodeCrypto.layer,
      ),
    ),
  );
  return layerTest;
};

const parentId = ThreadId.make("thread:resumable-parent");
const scopeFor = (threadId: ThreadId): McpInvocationScope => ({
  environmentId: EnvironmentId.make("environment:resumable"),
  requestNamespace: `session:${threadId}`,
  thread: { threadId, providerSessionId: `session:${threadId}`, providerInstanceId: instanceId },
  client: undefined,
  capabilities: new Set(["orchestration"]),
  issuedAt: 1,
});

const workerScenario = (cwd: string, turns: StartedTurn[], branch: string | null = null) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
    const service = yield* OrchestratorMcpService.OrchestratorMcpService;
    const sink = yield* EventSink.EventSinkV2;
    const scope = scopeFor(parentId);
    const watch = (matches: (event: OrchestrationV2DomainEvent) => boolean) =>
      sink.latestSequence().pipe(
        Effect.flatMap((afterSequence) =>
          sink.stream({ afterSequence }).pipe(
            Stream.filter(({ event }) => matches(event)),
            Stream.take(1),
            Stream.runDrain,
            Effect.forkScoped,
          ),
        ),
      );
    const running = () =>
      watch(
        (event) => event.type === "provider-turn.updated" && event.payload.status === "running",
      );
    const finish = Effect.fn("test.finishWorker")(function* (
      threadId: ThreadId,
      status: "completed" | "interrupted" = "completed",
    ) {
      const entry = turns.findLast(({ turn }) => turn.threadId === threadId)!;
      const turn = (yield* orchestrator.getThreadProjection(threadId)).providerTurns.find(
        (row) => row.runAttemptId === entry.turn.attemptId,
      )!;
      const ended = yield* watch(
        (event) =>
          event.type === "run.updated" &&
          event.payload.id === entry.turn.runId &&
          event.payload.status === status,
      );
      yield* Queue.offer(entry.events, {
        type: "provider_turn.updated",
        driver,
        providerTurn: { ...turn, status, completedAt: yield* DateTime.now },
      });
      yield* Queue.offer(entry.events, {
        type: "turn.terminal",
        driver,
        providerThreadId: turn.providerThreadId,
        providerTurnId: turn.id,
        runOrdinal: entry.turn.runOrdinal,
        status,
        failure: null,
        threadDisposition: "reusable",
      });
      yield* Fiber.join(ended);
      yield* worker.drain();
      yield* orchestrator.recoverDelegatedTasks;
    });
    const firstTurn = Effect.gen(function* () {
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("create-parent"),
        threadId: parentId,
        projectId: ProjectId.make("project:resumable"),
        title: "Parent",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch,
        worktreePath: cwd,
        createdBy: "user",
        creationSource: "web",
      });
      const parentRunning = yield* running();
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("start-parent"),
        threadId: parentId,
        messageId: MessageId.make("start"),
        text: "Delegate",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        createdBy: "user",
        creationSource: "web",
      });
      yield* worker.drain();
      yield* Fiber.join(parentRunning);
      const started = yield* running();
      const accepted = yield* watch(
        (event) => event.type === "subagent.updated" && event.threadId === parentId,
      );
      const call = yield* service
        .delegateTask(scope, {
          task: "First",
          mode: "wait",
          target: { options: [{ id: "effort", value: "low" }] },
        })
        .pipe(Effect.forkScoped);
      yield* Fiber.join(accepted);
      yield* worker.drain();
      yield* Fiber.join(started);
      yield* finish(
        (yield* orchestrator.getThreadProjection(parentId)).subagents[0]!.childThreadId!,
      );
      const first = yield* Fiber.join(call);
      assert.equal(first.status, "completed");
      return first;
    });
    return { orchestrator, worker, service, scope, running, finish, firstTurn, watch };
  });

it.effect(
  "resumes one worker after a service reload and scopes cancellation to its turn tree",
  () =>
    Effect.gen(function* () {
      const cwd = yield* checkpointWorkspace("resume-child");
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const db = yield* fs.makeTempDirectoryScoped();
      const database = SqlitePersistence.layerFromPath(path.join(db, "state.sqlite")).pipe(
        Layer.provide(NodeServices.layer),
      );
      const turns: StartedTurn[] = [];
      const interrupts: ThreadId[] = [];
      const server = () =>
        makeLayer(
          makeAdapter(cwd, turns, ({ providerThread, providerTurnId }) =>
            Effect.gen(function* () {
              const { turn, events } = turns.findLast(
                (row) => row.turn.threadId === providerThread.appThreadId,
              )!;
              interrupts.push(turn.threadId);
              const now = yield* DateTime.now;
              yield* Queue.offer(events, {
                type: "provider_turn.updated",
                driver,
                providerTurn: {
                  id: providerTurnId,
                  providerThreadId: providerThread.id,
                  nodeId: turn.rootNodeId,
                  runAttemptId: turn.attemptId,
                  nativeTurnRef: null,
                  ordinal: turn.providerTurnOrdinal,
                  status: "interrupted",
                  startedAt: now,
                  completedAt: now,
                },
              });
              yield* Queue.offer(events, {
                type: "turn.terminal",
                driver,
                providerThreadId: providerThread.id,
                providerTurnId,
                runOrdinal: turn.runOrdinal,
                status: "interrupted",
                failure: null,
                threadDisposition: "reusable",
              });
            }),
          ),
          new Map(),
          { databaseLayer: database },
        );
      const scenario = workerScenario(cwd, turns);
      const file = path.join(cwd, "pending.txt");
      const first = yield* scenario.pipe(
        Effect.flatMap(({ firstTurn }) => firstTurn),
        Effect.tap(() => fs.writeFileString(file, "uncommitted")),
        Effect.provide(server()),
      );
      const workerThreadId = first.childThreadId!;
      yield* Effect.gen(function* () {
        const { orchestrator, service, scope, running, worker, watch } = yield* scenario;
        const request = {
          task: "Second",
          workerThreadId,
          isolation: "shared",
          target: { options: [{ id: "effort", value: "high" }] },
        } as const;
        const badOptions = yield* service
          .delegateTask(scope, {
            ...request,
            target: { options: [{ id: "effort", value: "invalid" }] },
          })
          .pipe(Effect.flip);
        assert.equal(badOptions.code, "invalid_request");
        const attempts = yield* Effect.forEach(
          ["second-a", "second-b"],
          (clientRequestId) =>
            service.delegateTask(scope, { ...request, clientRequestId }).pipe(Effect.result),
          { concurrency: "unbounded" },
        );
        assert.deepEqual(
          attempts.filter(Result.isFailure).map((r) => r.failure.code),
          ["worker_busy"],
        );
        const second = attempts.find(Result.isSuccess)!.success;
        const clientRequestId = Result.isSuccess(attempts[0]!) ? "second-a" : "second-b";
        assert.equal(
          (yield* service.delegateTask(scope, { ...request, clientRequestId })).taskId,
          second.taskId,
        );
        assert.equal(second.childThreadId, workerThreadId);
        assert.notEqual(second.taskId, first.taskId);
        assert.notEqual(second.childRunId, first.childRunId);
        assert.deepEqual(second.options, request.target.options);
        const state = yield* orchestrator.getThreadProjection(workerThreadId);
        assert.equal(state.runs.length, 2);
        assert.equal(state.runs[1]?.delegatedTaskId, second.taskId);
        assert.equal(state.thread.worktreePath, cwd);
        assert.equal(yield* fs.readFileString(file), "uncommitted");
        assert.equal(
          (yield* service.delegateTask(scope, request).pipe(Effect.flip)).code,
          "worker_busy",
        );
        const startNested = Effect.gen(function* () {
          const started = yield* running();
          yield* worker.drain();
          yield* Fiber.join(started);
          const nestedStarted = yield* running();
          const nested = yield* service.delegateTask(scopeFor(workerThreadId), { task: "Nested" });
          yield* worker.drain();
          yield* Fiber.join(nestedStarted);
          return nested.childThreadId!;
        });
        const nestedId = yield* startNested;
        for (const input of [
          { taskId: first.taskId },
          { taskId: first.taskId, scope: "turn" as const },
        ]) {
          assert.equal((yield* service.cancelTask(scope, input)).status, "completed");
        }
        yield* worker.drain();
        assert.deepEqual(interrupts, []);
        for (const id of [workerThreadId, nestedId]) {
          assert.equal(
            (yield* orchestrator.getThreadProjection(id)).runs.at(-1)?.status,
            "running",
          );
        }
        const interrupted = yield* watch(
          (event) =>
            event.type === "run.updated" &&
            event.payload.id === second.childRunId &&
            event.payload.status === "interrupted",
        );
        yield* service.cancelTask(scope, { taskId: second.taskId, scope: "turn" });
        yield* worker.drain();
        assert.sameMembers(interrupts, [workerThreadId, nestedId]);
        yield* Fiber.join(interrupted);
        yield* orchestrator.recoverDelegatedTasks;
        const third = yield* service.delegateTask(scope, { task: "Third", workerThreadId });
        assert.equal(third.childThreadId, workerThreadId);
        assert.deepEqual(third.options, first.options);
        const thirdNested = yield* startNested;
        const queuedTurn = yield* service.sendToThread(scope, {
          threadId: workerThreadId,
          message: "separate task",
          mode: "queue",
        });
        const queuedTaskId = (yield* orchestrator.getThreadProjection(workerThreadId)).runs.find(
          (run) => run.id === queuedTurn.runId,
        )?.delegatedTaskId;
        assert.isDefined(queuedTaskId);
        yield* service.cancelTask(scope, { taskId: queuedTaskId! });
        yield* worker.drain();
        assert.equal(interrupts.length, 2);
        assert.equal(
          (yield* orchestrator.getThreadProjection(workerThreadId)).runs.find(
            (run) => run.id === queuedTurn.runId,
          )?.status,
          "cancelled",
        );
        const queued = yield* service.sendToThread(scope, {
          threadId: workerThreadId,
          message: "queued",
          mode: "queue",
        });
        yield* service.cancelTask(scope, { taskId: first.taskId, scope: "worker" });
        yield* worker.drain();
        assert.sameMembers(interrupts.slice(2), [workerThreadId, thirdNested]);
        assert.equal(
          (yield* orchestrator.getThreadProjection(workerThreadId)).runs.find(
            (run) => run.id === queued.runId,
          )?.status,
          "cancelled",
        );
      }).pipe(Effect.provide(server()));
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("never recreates a worker checkout removed between acceptance and provider start", () =>
  Effect.gen(function* () {
    const cwd = yield* checkpointWorkspace("resume-removed");
    const turns: StartedTurn[] = [];
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const moved = path.join(yield* fs.makeTempDirectoryScoped(), "saved");
    yield* Effect.gen(function* () {
      const { service, scope, worker, firstTurn, orchestrator } = yield* workerScenario(cwd, turns);
      const workerThreadId = (yield* firstTurn).childThreadId!;
      const task = yield* service.delegateTask(scope, { workerThreadId, task: "Review the edits" });
      yield* Effect.acquireUseRelease(
        fs.rename(cwd, moved),
        () =>
          Effect.gen(function* () {
            yield* worker.drain();
            const child = yield* orchestrator.getThreadProjection(workerThreadId);
            assert.equal(child.runs.find((run) => run.id === task.childRunId)?.status, "failed");
            assert.isFalse(yield* fs.exists(cwd));
            assert.equal(turns.filter((row) => row.turn.threadId === workerThreadId).length, 1);
          }),
        () => fs.rename(moved, cwd).pipe(Effect.orDie),
      );
    }).pipe(
      Effect.provide(
        makeLayer(
          makeAdapter(cwd, turns, () => Effect.void),
          new Map(),
        ),
      ),
    );
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "rejects reclaimed managed Git worktrees (including leftover node_modules) on worker resume and restart continuation",
  () =>
    Effect.gen(function* () {
      const repo = yield* checkpointWorkspace("resume-managed-worktree");
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const git = (args: ReadonlyArray<string>) =>
        spawner
          .exitCode(ChildProcess.make("git", ["-C", repo, ...args], { stdin: "ignore" }))
          .pipe(
            Effect.tap((code) => Effect.sync(() => assert.equal(code, 0, `git ${args.join(" ")}`))),
          );
      const worktreeRoot = yield* fs.makeTempDirectoryScoped();
      const worktreePath = path.join(worktreeRoot, "worker-managed");
      const branch = "worker/managed";
      yield* git(["worktree", "add", "-b", branch, worktreePath]);
      const dbDir = yield* fs.makeTempDirectoryScoped();
      const database = SqlitePersistence.layerFromPath(path.join(dbDir, "state.sqlite")).pipe(
        Layer.provide(NodeServices.layer),
      );
      const turns: StartedTurn[] = [];
      const server = (
        options: Pick<
          NonNullable<Parameters<typeof ProviderReplayHarness.layerWithRegistry>[2]>,
          "recoverOnStartup" | "continueThreadsAfterServerUpdate"
        > = {},
      ) =>
        makeLayer(
          makeAdapter(worktreePath, turns, () => Effect.void),
          new Map(),
          { databaseLayer: database, ...options },
        );
      const reclaimToLeftover = Effect.gen(function* () {
        yield* git(["worktree", "remove", "--force", worktreePath]);
        yield* fs.makeDirectory(path.join(worktreePath, "node_modules", "pkg"), {
          recursive: true,
        });
      });
      const restoreGitWorktree = Effect.gen(function* () {
        yield* fs.remove(worktreePath, { recursive: true, force: true });
        yield* git(["worktree", "add", worktreePath, branch]);
      });
      const { workerThreadId, restartSourceRunId, restartSourceTaskId } = yield* Effect.gen(
        function* () {
          const { service, scope, worker, firstTurn, orchestrator, running } =
            yield* workerScenario(worktreePath, turns, branch);
          const workerThreadId = (yield* firstTurn).childThreadId!;

          // Preflight rejects a reclaimed worktree directory that still holds leftover node_modules.
          yield* reclaimToLeftover;
          const rejected = yield* service
            .delegateTask(scope, { workerThreadId, task: "Should fail preflight" })
            .pipe(Effect.flip);
          assert.equal(rejected.code, "invalid_request");
          assert.isFalse(yield* fs.exists(path.join(worktreePath, ".git")));
          assert.equal((yield* orchestrator.getThreadProjection(workerThreadId)).runs.length, 1);

          // Normal same-provider resume persists existing_worktree; reclaiming to leftover
          // node_modules before provider start settles as workspace_missing without recreating.
          yield* restoreGitWorktree;
          const second = yield* service.delegateTask(scope, {
            workerThreadId,
            task: "Reclaimed after accept",
          });
          const beforeDrain = yield* orchestrator.getThreadProjection(workerThreadId);
          const secondRun = beforeDrain.runs.find((run) => run.id === second.childRunId);
          assert.deepEqual(secondRun?.workspacePreparation, {
            type: "existing_worktree",
            worktreePath,
          });
          yield* reclaimToLeftover;
          yield* worker.drain();
          const afterDrain = yield* orchestrator.getThreadProjection(workerThreadId);
          assert.equal(
            afterDrain.runs.find((run) => run.id === second.childRunId)?.status,
            "failed",
          );
          assert.isTrue(
            afterDrain.turnItems.some(
              (item) =>
                item.runId === second.childRunId &&
                item.type === "error" &&
                item.failure.code === WORKSPACE_MISSING_ERROR_CODE,
            ),
          );
          assert.isFalse(yield* fs.exists(path.join(worktreePath, ".git")));
          assert.equal(turns.filter((row) => row.turn.threadId === workerThreadId).length, 1);

          // Start a third resumed turn that will be interrupted by a server restart.
          yield* restoreGitWorktree;
          const thirdStarted = yield* running();
          const third = yield* service.delegateTask(scope, {
            workerThreadId,
            task: "Interrupted by restart",
          });
          yield* worker.drain();
          yield* Fiber.join(thirdStarted);
          assert.equal(turns.filter((row) => row.turn.threadId === workerThreadId).length, 2);
          return {
            workerThreadId,
            restartSourceRunId: third.childRunId!,
            restartSourceTaskId: third.taskId,
          };
        },
      ).pipe(Effect.provide(server()));

      // Remove the real managed worktree while the server is down, then restart with continuation.
      yield* git(["worktree", "remove", "--force", worktreePath]);
      yield* Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService.use(
          (recovery) => recovery.recover,
        ).pipe(
          Effect.provide(
            ProviderRuntimeRecoveryService.layer.pipe(
              Layer.provide(
                Layer.mergeAll(
                  ProjectionStore.layer.pipe(
                    Layer.provide(Layer.merge(database, NodeCrypto.layer)),
                  ),
                  EffectOutbox.layer.pipe(Layer.provide(database)),
                  IdAllocator.layer.pipe(Layer.provide(NodeCrypto.layer)),
                  ServerSettings.layerTest({ continueThreadsAfterServerUpdate: true }),
                ),
              ),
            ),
          ),
        );
        yield* continueRestartedRun({
          threadId: workerThreadId,
          sourceRunId: restartSourceRunId,
        }).pipe(
          Effect.provide(ServerSettings.layerTest({ continueThreadsAfterServerUpdate: true })),
        );
        yield* worker.drain();
        const child = yield* orchestrator.getThreadProjection(workerThreadId);
        const continuation = child.runs.find(
          (run) => run.restartContinuationOfRunId === restartSourceRunId,
        );
        assert.isDefined(continuation);
        assert.equal(continuation?.delegatedTaskId, restartSourceTaskId);
        assert.deepEqual(continuation?.workspacePreparation, {
          type: "existing_worktree",
          worktreePath,
        });
        assert.equal(continuation?.status, "failed");
        assert.isTrue(
          child.turnItems.some(
            (item) =>
              item.runId === continuation?.id &&
              item.type === "error" &&
              item.failure.code === WORKSPACE_MISSING_ERROR_CODE,
          ),
        );
        assert.isFalse(yield* fs.exists(worktreePath));
        assert.equal(turns.filter((row) => row.turn.threadId === workerThreadId).length, 2);
      }).pipe(Effect.provide(server({ continueThreadsAfterServerUpdate: true })));
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "retrying a whole-worker cancellation with the same clientRequestId does not stop newly spawned descendants",
  () =>
    Effect.gen(function* () {
      const cwd = yield* checkpointWorkspace("retry-worker-cancel");
      const turns: StartedTurn[] = [];
      const interrupts: ThreadId[] = [];
      yield* Effect.gen(function* () {
        const { orchestrator, service, scope, running, worker, firstTurn } = yield* workerScenario(
          cwd,
          turns,
        );
        const first = yield* firstTurn;
        const workerThreadId = first.childThreadId!;

        // First whole-worker cancellation commits and records its receipt under clientRequestId "c1".
        yield* service.cancelTask(scope, {
          taskId: first.taskId,
          scope: "worker",
          clientRequestId: "c1",
        });
        yield* worker.drain();
        assert.deepEqual(interrupts, []);

        // Resume the worker and spawn a fresh nested delegated child.
        const resumedStarted = yield* running();
        yield* service.delegateTask(scope, { task: "Second", workerThreadId });
        yield* worker.drain();
        yield* Fiber.join(resumedStarted);
        const nestedStarted = yield* running();
        const nested = yield* service.delegateTask(scopeFor(workerThreadId), {
          task: "Fresh nested child",
        });
        yield* worker.drain();
        yield* Fiber.join(nestedStarted);
        const nestedThreadId = nested.childThreadId!;

        // Retrying the original whole-worker cancel replays its receipt without touching descendants.
        yield* service.cancelTask(scope, {
          taskId: first.taskId,
          scope: "worker",
          clientRequestId: "c1",
        });
        yield* worker.drain();
        assert.deepEqual(interrupts, []);
        for (const id of [workerThreadId, nestedThreadId]) {
          assert.equal(
            (yield* orchestrator.getThreadProjection(id)).runs.at(-1)?.status,
            "running",
          );
        }
      }).pipe(
        Effect.provide(
          makeLayer(
            makeAdapter(cwd, turns, ({ providerThread }) =>
              Effect.sync(() => {
                if (providerThread.appThreadId !== null)
                  interrupts.push(providerThread.appThreadId);
              }),
            ),
            new Map(),
          ),
        ),
      );
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect.each(["async", "wait", "timeout"] as const)("delivers a resumed %s turn once", (mode) =>
  Effect.gen(function* () {
    const cwd = yield* checkpointWorkspace("resume-delivery");
    let steers = 0;
    const turns: StartedTurn[] = [];
    yield* Effect.gen(function* () {
      const { service, orchestrator, worker, scope, running, finish, firstTurn, watch } =
        yield* workerScenario(cwd, turns);
      const first = yield* firstTurn;
      const workerThreadId = first.childThreadId!;
      const accepted = yield* watch(
        (event) => event.type === "run.created" && event.threadId === workerThreadId,
      );
      const started = yield* running();
      const call = yield* service
        .delegateTask(scope, {
          task: "Second",
          workerThreadId,
          mode: mode === "async" ? "async" : "wait",
          timeoutMs: 1000,
        })
        .pipe(Effect.forkScoped);
      yield* Fiber.join(accepted);
      yield* worker.drain();
      yield* Fiber.join(started);
      if (mode === "timeout") yield* TestClock.adjust("1 second");
      if (mode !== "wait") assert.equal((yield* Fiber.join(call)).waitTimedOut, mode === "timeout");
      const wake =
        mode === "wait"
          ? undefined
          : yield* watch(
              (event) =>
                event.type === "message.updated" &&
                event.threadId === parentId &&
                event.payload.delegatedCompletion !== undefined,
            );
      yield* finish(workerThreadId);
      if (wake !== undefined) yield* Fiber.join(wake);
      const result = yield* Fiber.join(call);
      if (mode === "wait") assert.equal(result.status, "completed");
      yield* orchestrator.recoverDelegatedTasks;
      yield* worker.drain();
      const parent = yield* orchestrator.getThreadProjection(parentId);
      const task = parent.subagents.find((row) => row.id === result.taskId)!;
      const wakes = parent.messages.flatMap(
        (message) => message.delegatedCompletion?.taskIds ?? [],
      );
      assert.equal(steers, mode === "wait" ? 0 : 1);
      assert.equal(wakes.filter((id) => id === result.taskId).length, mode === "wait" ? 0 : 1);
      assert.equal(task.completionDelivery?.state, mode === "wait" ? "acknowledged" : "delivered");
      assert.equal(parent.subagents.find((row) => row.id === first.taskId)?.status, "completed");
    }).pipe(
      Effect.provide(
        makeLayer(
          makeAdapter(
            cwd,
            turns,
            () => Effect.void,
            () =>
              Effect.sync(() => {
                steers += 1;
              }),
          ),
          new Map(),
          { runContinuationWorker: true },
        ),
      ),
    );
  }),
);

// A delegated child that fails on a usage limit is armed to continue at the reset.
// After the failure only a whole-worker stop may disarm the next turn.
it.effect.each([
  { cancel: "after its limit", cancelStatus: "failed", resumed: true },
  { cancel: "worker after its limit", cancelStatus: "failed", resumed: false },
  { cancel: "as its limit lands", cancelStatus: "cancel_requested", resumed: false },
  { cancel: "never", cancelStatus: null, resumed: true },
] as const)(
  "a delegated child whose task is cancelled $cancel resumes at the reset: $resumed",
  ({ cancel, cancelStatus, resumed }) =>
    Effect.gen(function* () {
      const cwd = yield* checkpointWorkspace("task-cancel-usage-limit");
      // Set while the provider's usage-limit result is already on its way.
      let limitInFlight: Effect.Effect<void> = Effect.void;
      const turns: Array<StartedTurn> = [];
      const adapter = makeAdapter(cwd, turns, () => limitInFlight);
      const sweeps = new Map<string, Effect.Effect<void>>();
      const layerTest = makeLayer(adapter, sweeps);

      yield* Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const service = yield* OrchestratorMcpService.OrchestratorMcpService;
        const sweep = Effect.andThen(
          Effect.suspend(() => sweeps.get("usage-limit-recovery")!),
          worker.drain(),
        );
        const parentThreadId = ThreadId.make("thread:task-cancel-limit-parent");
        const watch = (predicate: (event: OrchestrationV2DomainEvent) => boolean) =>
          orchestrator.streamDomainEvents.pipe(
            Stream.filter(predicate),
            Stream.take(1),
            Stream.runDrain,
            Effect.forkScoped,
          );
        const turnRunning = () =>
          watch(
            (event) => event.type === "provider-turn.updated" && event.payload.status === "running",
          );
        yield* orchestrator.dispatch({
          type: "thread.create",
          commandId: CommandId.make("create-parent"),
          threadId: parentThreadId,
          projectId: ProjectId.make("project:task-cancel-limit"),
          title: "Parent",
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: cwd,
          createdBy: "user",
          creationSource: "web",
        });
        const parentRunning = yield* turnRunning();
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make("start-parent"),
          threadId: parentThreadId,
          messageId: MessageId.make("message:start-parent"),
          text: "Delegate a review",
          attachments: [],
          dispatchMode: { type: "start_immediately" },
          createdBy: "user",
          creationSource: "web",
        });
        yield* worker.drain();
        yield* Fiber.join(parentRunning);

        const parentRun = (yield* orchestrator.getThreadProjection(parentThreadId)).runs[0]!;
        const childRunning = yield* turnRunning();
        yield* orchestrator.dispatch({
          type: "delegated_task.request",
          commandId: CommandId.make("delegate"),
          parentThreadId,
          parentRunId: parentRun.id,
          parentNodeId: parentRun.rootNodeId!,
          task: "Review the change",
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          completionWake: "always",
          createdBy: "agent",
          creationSource: "mcp",
        });
        yield* worker.drain();
        yield* Fiber.join(childRunning);
        const task = (yield* orchestrator.getThreadProjection(parentThreadId)).subagents[0]!;
        const childThreadId = task.childThreadId!;
        const child = turns.find((entry) => entry.turn.threadId === childThreadId)!;
        const childTurn = (yield* orchestrator.getThreadProjection(childThreadId))
          .providerTurns[0]!;

        const scope: McpInvocationScope = {
          environmentId: EnvironmentId.make("environment:task-cancel-limit"),
          requestNamespace: "provider-session:task-cancel-limit",
          thread: {
            threadId: parentThreadId,
            providerSessionId: "provider-session:task-cancel-limit",
            providerInstanceId: instanceId,
          },
          client: undefined,
          capabilities: new Set(["orchestration"]),
          issuedAt: 1,
        };
        const cancelTask = Effect.gen(function* () {
          const result = yield* service.cancelTask(scope, {
            taskId: task.id,
            scope: cancel === "worker after its limit" ? "worker" : "turn",
            clientRequestId: "cancel-task",
          });
          yield* worker.drain();
          return result.status;
        });

        const now = yield* DateTime.now;
        const childFailed = yield* watch(
          (event) =>
            event.type === "run.updated" &&
            event.payload.id === child.turn.runId &&
            event.payload.status === "failed",
        );
        const hitLimit = Effect.forEach(
          [
            {
              type: "provider_turn.updated",
              driver,
              providerTurn: { ...childTurn, status: "failed", completedAt: now },
            },
            {
              type: "turn.terminal",
              driver,
              providerThreadId: childTurn.providerThreadId,
              providerTurnId: childTurn.id,
              runOrdinal: child.turn.runOrdinal,
              failureItemOrdinal: 1,
              status: "failed",
              failure: {
                class: "usage_limit",
                message: "Claude usage limit reached.",
                code: null,
                retryable: null,
                resetAt: DateTime.formatIso(DateTime.add(now, { minutes: 1 })),
              },
              threadDisposition: "reusable",
            },
          ] satisfies ReadonlyArray<ProviderAdapter.ProviderAdapterV2Event>,
          (event) => Queue.offer(child.events, event),
          { discard: true },
        );
        let cancelled: string | null = null;
        if (cancel === "as its limit lands") {
          limitInFlight = hitLimit;
          cancelled = yield* cancelTask;
        } else {
          yield* hitLimit;
        }
        yield* Fiber.join(childFailed);
        yield* worker.drain();

        // The sweep runs every few seconds, so it arms the child before a parent reacts.
        yield* sweep;
        if (cancel === "after its limit" || cancel === "worker after its limit")
          cancelled = yield* cancelTask;
        assert.equal(cancelled, cancelStatus);

        yield* TestClock.adjust("1 minute");
        yield* sweep;
        const childAfter = yield* orchestrator.getThreadProjection(childThreadId);
        assert.deepEqual(
          childAfter.messages.flatMap((message) => (message.role === "user" ? [message.text] : [])),
          resumed ? ["Review the change", "Continue where you left off."] : ["Review the change"],
        );
      }).pipe(Effect.provide(layerTest));
    }),
);

// task_cancel promises to stop the task's queued turns in its child thread. A follow-up the
// parent queued there with t3_thread_send is one of them, and a held leftover blocks
// "Turn into project" as unfinished work.
it.effect("task_cancel cancels the follow-up its parent queued in the child", () =>
  Effect.gen(function* () {
    const cwd = yield* checkpointWorkspace("task-cancel-queued-follow-up");
    const turns: Array<StartedTurn> = [];
    // Set once the child runs: the provider confirms Stop by ending its turn.
    let onInterrupt: Effect.Effect<void> = Effect.void;
    const layerTest = makeLayer(
      makeAdapter(cwd, turns, () => onInterrupt),
      new Map(),
    );

    yield* Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      const parentThreadId = ThreadId.make("thread:task-cancel-follow-up-parent");
      const turnRunning = () =>
        orchestrator.streamDomainEvents.pipe(
          Stream.filter(
            (event) => event.type === "provider-turn.updated" && event.payload.status === "running",
          ),
          Stream.take(1),
          Stream.runDrain,
          Effect.forkScoped,
        );
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("create-parent"),
        threadId: parentThreadId,
        projectId: ProjectId.make("project:task-cancel-follow-up"),
        title: "Parent",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: cwd,
        createdBy: "user",
        creationSource: "web",
      });
      const parentRunning = yield* turnRunning();
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("start-parent"),
        threadId: parentThreadId,
        messageId: MessageId.make("message:start-parent"),
        text: "Delegate a long task",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        createdBy: "user",
        creationSource: "web",
      });
      yield* worker.drain();
      yield* Fiber.join(parentRunning);

      const parentRun = (yield* orchestrator.getThreadProjection(parentThreadId)).runs[0]!;
      const childRunning = yield* turnRunning();
      yield* orchestrator.dispatch({
        type: "delegated_task.request",
        commandId: CommandId.make("delegate"),
        parentThreadId,
        parentRunId: parentRun.id,
        parentNodeId: parentRun.rootNodeId!,
        task: "Run sleep 150",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        completionWake: "always",
        createdBy: "agent",
        creationSource: "mcp",
      });
      yield* worker.drain();
      yield* Fiber.join(childRunning);
      const task = (yield* orchestrator.getThreadProjection(parentThreadId)).subagents[0]!;
      const childThreadId = task.childThreadId!;
      const child = turns.find((entry) => entry.turn.threadId === childThreadId)!;
      const childTurn = (yield* orchestrator.getThreadProjection(childThreadId)).providerTurns[0]!;
      const now = yield* DateTime.now;
      onInterrupt = Effect.forEach(
        [
          {
            type: "provider_turn.updated",
            driver,
            providerTurn: { ...childTurn, status: "interrupted", completedAt: now },
          },
          {
            type: "turn.terminal",
            driver,
            providerThreadId: childTurn.providerThreadId,
            providerTurnId: childTurn.id,
            runOrdinal: child.turn.runOrdinal,
            status: "interrupted",
            failure: null,
            threadDisposition: "reusable",
          },
        ] satisfies ReadonlyArray<ProviderAdapter.ProviderAdapterV2Event>,
        (event) => Queue.offer(child.events, event),
        { discard: true },
      );

      const scope: McpInvocationScope = {
        environmentId: EnvironmentId.make("environment:task-cancel-follow-up"),
        requestNamespace: "provider-session:task-cancel-follow-up",
        thread: {
          threadId: parentThreadId,
          providerSessionId: "provider-session:task-cancel-follow-up",
          providerInstanceId: instanceId,
        },
        client: undefined,
        capabilities: new Set(["orchestration"]),
        issuedAt: 1,
      };
      const sent = yield* service.sendToThread(scope, {
        threadId: childThreadId,
        message: "Also check the logs",
        mode: "queue",
        clientRequestId: "queue-follow-up",
      });
      yield* worker.drain();
      assert.equal(sent.status, "queued");

      const cancelled = yield* service.cancelTask(scope, {
        taskId: task.id,
        clientRequestId: "cancel-task",
      });
      yield* worker.drain();
      assert.equal(cancelled.status, "cancel_requested");

      const childAfter = yield* orchestrator.getThreadProjection(childThreadId);
      assert.equal(
        childAfter.runs.find((run) => run.id === child.turn.runId)?.status,
        "interrupted",
      );
      const followUp = childAfter.runs.find((run) => run.id === sent.runId)!;
      assert.equal(followUp.status, "cancelled");
      assert.isFalse(Orchestrator.threadHasUnfinishedWork(childAfter));
    }).pipe(Effect.provide(layerTest));
  }),
);

// A parent whose turn ended while its delegate keeps running, as t3_thread_list shows it.
const withListedDelegate = <A, E>(
  check: (input: {
    readonly service: OrchestratorMcpService.OrchestratorMcpService["Service"];
    readonly parentThreadId: ThreadId;
    readonly otherThreadId: ThreadId;
    readonly taskId: NodeId;
    readonly listedTaskId: string;
    readonly scopeOf: (threadId: ThreadId) => McpInvocationScope;
  }) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    const cwd = yield* checkpointWorkspace("task-listed-delegate");
    const turns: Array<StartedTurn> = [];
    const layerTest = makeLayer(
      makeAdapter(cwd, turns, () => Effect.void),
      new Map(),
    );

    yield* Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      const projectId = ProjectId.make("project:task-listed-delegate");
      const parentThreadId = ThreadId.make("thread:task-listed-delegate-parent");
      const otherThreadId = ThreadId.make("thread:task-listed-delegate-other");
      const turnRunning = () =>
        orchestrator.streamDomainEvents.pipe(
          Stream.filter(
            (event) => event.type === "provider-turn.updated" && event.payload.status === "running",
          ),
          Stream.take(1),
          Stream.runDrain,
          Effect.forkScoped,
        );
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("create-parent"),
        threadId: parentThreadId,
        projectId,
        title: "Parent",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: cwd,
        createdBy: "user",
        creationSource: "web",
      });
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("create-other"),
        threadId: otherThreadId,
        projectId,
        title: "Other",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: cwd,
        createdBy: "user",
        creationSource: "web",
      });
      const parentRunning = yield* turnRunning();
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("start-parent"),
        threadId: parentThreadId,
        messageId: MessageId.make("message:start-parent"),
        text: "Delegate a long task",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        createdBy: "user",
        creationSource: "web",
      });
      yield* worker.drain();
      yield* Fiber.join(parentRunning);

      const parentRun = (yield* orchestrator.getThreadProjection(parentThreadId)).runs[0]!;
      const childRunning = yield* turnRunning();
      yield* orchestrator.dispatch({
        type: "delegated_task.request",
        commandId: CommandId.make("delegate"),
        parentThreadId,
        parentRunId: parentRun.id,
        parentNodeId: parentRun.rootNodeId!,
        task: "Run sleep 900",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        completionWake: "always",
        createdBy: "agent",
        creationSource: "mcp",
      });
      yield* worker.drain();
      yield* Fiber.join(childRunning);
      const task = (yield* orchestrator.getThreadProjection(parentThreadId)).subagents[0]!;

      // The parent ends its turn while its delegate keeps running.
      const parent = turns.find((entry) => entry.turn.threadId === parentThreadId)!;
      const parentTurn = (yield* orchestrator.getThreadProjection(parentThreadId))
        .providerTurns[0]!;
      const parentSettled = yield* orchestrator.streamDomainEvents.pipe(
        Stream.filter(
          (event) =>
            event.type === "run.updated" &&
            event.payload.id === parentRun.id &&
            event.payload.status !== "running",
        ),
        Stream.take(1),
        Stream.runDrain,
        Effect.forkScoped,
      );
      const now = yield* DateTime.now;
      yield* Effect.forEach(
        [
          {
            type: "provider_turn.updated",
            driver,
            providerTurn: { ...parentTurn, status: "completed", completedAt: now },
          },
          {
            type: "turn.terminal",
            driver,
            providerThreadId: parentTurn.providerThreadId,
            providerTurnId: parentTurn.id,
            runOrdinal: parent.turn.runOrdinal,
            status: "completed",
            failure: null,
            threadDisposition: "reusable",
          },
        ] satisfies ReadonlyArray<ProviderAdapter.ProviderAdapterV2Event>,
        (event) => Queue.offer(parent.events, event),
        { discard: true },
      );
      yield* Fiber.join(parentSettled);
      yield* worker.drain();

      const scopeOf = (threadId: ThreadId): McpInvocationScope => ({
        environmentId: EnvironmentId.make("environment:task-listed-delegate"),
        requestNamespace: `provider-session:${threadId}`,
        thread: {
          threadId,
          providerSessionId: `provider-session:${threadId}`,
          providerInstanceId: instanceId,
        },
        client: undefined,
        capabilities: new Set(["orchestration"]),
        issuedAt: 1,
      });
      const owner = scopeOf(parentThreadId);
      const listed = yield* service.listThreads(owner, { allProjects: true });
      const pending = listed.threads.find(
        (thread) => thread.threadId === parentThreadId,
      )!.pendingBackgroundTasks;
      const row = (pending ?? []).find((entry) => entry.childThreadId === task.childThreadId);
      assert.isDefined(row);

      yield* check({
        service,
        parentThreadId,
        otherThreadId,
        taskId: task.id,
        listedTaskId: row!.taskId,
        scopeOf,
      });
    }).pipe(Effect.provide(layerTest));
  });

// The id t3_thread_list shows for a delegate must be one task_status and task_cancel take.
it.effect("task_status takes the id t3_thread_list shows for a running delegate", () =>
  withListedDelegate(({ service, parentThreadId, listedTaskId, scopeOf }) =>
    Effect.gen(function* () {
      const status = yield* service
        .taskStatus(scopeOf(parentThreadId), NodeId.make(listedTaskId))
        .pipe(Effect.result);
      assert.isTrue(
        Result.isSuccess(status),
        `task_status rejected the listed id ${listedTaskId}: ${Result.isFailure(status) ? status.failure.message : ""}`,
      );
    }),
  ),
);

// Only the delegating thread can reach its task. Any other thread is told which thread owns it.
it.effect("task_status from another thread names the thread that owns the task", () =>
  withListedDelegate(({ service, parentThreadId, otherThreadId, taskId, scopeOf }) =>
    Effect.gen(function* () {
      const failure = yield* service.taskStatus(scopeOf(otherThreadId), taskId).pipe(Effect.flip);
      assert.equal(failure.code, "task_not_found");
      assert.include(failure.message, parentThreadId);
    }),
  ),
);
