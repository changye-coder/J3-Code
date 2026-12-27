import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EnvironmentId,
  MessageId,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2DomainEvent } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import { checkpointWorkspace } from "@t3tools/provider-testing/replayWorkspace";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import * as McpToolkitSupport from "../../testkit/McpToolkitSupport.ts";
import { ClaudeProviderCapabilities } from "../orchestration-v2/Adapters/ClaudeAdapter.ts";
import * as EffectWorker from "../orchestration-v2/EffectWorker.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import { descriptorOf } from "../peer/PeerLinks.testkit.ts";
import * as ProviderRegistryMock from "../provider/testUtils/providerRegistryMock.ts";
import type { McpInvocationScope } from "./McpInvocationContext.ts";
import * as OrchestratorMcpService from "./OrchestratorMcpService.ts";

const driver = ProviderDriverKind.make("claudeAgent");
const instanceId = ProviderInstanceId.make("claudeAgent");
const modelSelection = { instanceId, model: "claude-test" };
const provider: ServerProvider = {
  instanceId,
  driver,
  enabled: true,
  installed: true,
  version: "test",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-06-17T00:00:00.000Z",
  models: [
    {
      slug: modelSelection.model,
      name: modelSelection.model,
      isCustom: false,
      capabilities: null,
    },
  ],
  slashCommands: [],
  skills: [],
};

const scopeFor = (threadId: ThreadId): McpInvocationScope => ({
  environmentId: EnvironmentId.make("environment:resumable-worker"),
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

function makeTestLayer(
  cwd: string,
  turns: Array<McpToolkitSupport.ScriptedStartedTurn>,
  onInterrupt?: Parameters<typeof McpToolkitSupport.makeScriptedProviderAdapter>[0]["onInterrupt"],
) {
  const adapter = McpToolkitSupport.makeScriptedProviderAdapter({
    instanceId,
    driver,
    model: modelSelection.model,
    cwd,
    capabilities: {
      ...ClaudeProviderCapabilities,
      turns: { ...ClaudeProviderCapabilities.turns, supportsActiveSteering: false },
    },
    turns,
    ...(onInterrupt !== undefined ? { onInterrupt } : {}),
  });
  return OrchestratorMcpService.layer.pipe(
    Layer.provideMerge(
      McpToolkitSupport.makeMcpTestBaseLayer({
        prefix: "t3-resumable-worker-",
        name: "resumable-worker",
        adapterRegistry: ProviderAdapterRegistry.layerSingle(adapter),
        providerRegistry: ProviderRegistryMock.layer([provider]),
        environmentDescriptor: descriptorOf(
          EnvironmentId.make("environment:resumable-worker"),
          "Resumable Worker",
        ),
      }),
    ),
    Layer.fresh,
  );
}

const finishTurn = (
  entry: McpToolkitSupport.ScriptedStartedTurn,
  text: string,
  status: "completed" | "interrupted" = "completed",
) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const providerTurn = (yield* orchestrator.getThreadProjection(
      entry.turn.threadId,
    )).providerTurns.at(-1)!;
    const now = yield* DateTime.now;
    const events: Array<ProviderAdapter.ProviderAdapterEvent> = [];
    if (status === "completed") {
      events.push({
        type: "message.updated",
        driver,
        message: {
          id: MessageId.make(`msg:${providerTurn.id}`),
          threadId: entry.turn.threadId,
          runId: entry.turn.runId,
          nodeId: entry.turn.rootNodeId,
          role: "assistant",
          text,
          attachments: [],
          streaming: false,
          createdAt: now,
          updatedAt: now,
          createdBy: "agent",
          creationSource: "provider",
        },
      });
    }
    events.push(
      {
        type: "provider_turn.updated",
        driver,
        providerTurn: { ...providerTurn, status, completedAt: now },
      },
      {
        type: "turn.terminal",
        driver,
        providerThreadId: providerTurn.providerThreadId,
        providerTurnId: providerTurn.id,
        runOrdinal: entry.turn.runOrdinal,
        status,
        failure: null,
        threadDisposition: "reusable",
      },
    );
    yield* Effect.forEach(events, (event) => Queue.offer(entry.events, event), { discard: true });
  });

it.effect(
  "resumes an idle direct worker via workerThreadId and cancels queued follow-up on turn cancel",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const cwd = yield* checkpointWorkspace("resumable-worker-turn-cancel");
        const turns: Array<McpToolkitSupport.ScriptedStartedTurn> = [];
        let onInterruptEffect: Effect.Effect<void> = Effect.void;
        const interruptedThreads: ThreadId[] = [];

        const layerTest = makeTestLayer(cwd, turns, ({ providerThread }) =>
          Effect.gen(function* () {
            if (providerThread.appThreadId !== null) {
              interruptedThreads.push(providerThread.appThreadId);
            }
            yield* onInterruptEffect;
          }),
        );

        yield* Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          const service = yield* OrchestratorMcpService.OrchestratorMcpService;
          const sink = yield* EventSink.EventSinkV2;
          const parentThreadId = ThreadId.make("thread:resumable-parent");
          const scope = scopeFor(parentThreadId);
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
          const waitNextRunning = () =>
            watch(
              (event) =>
                event.type === "provider-turn.updated" && event.payload.status === "running",
            );
          const waitRunSettled = (
            runId: McpToolkitSupport.ScriptedStartedTurn["turn"]["runId"],
            status: "completed" | "interrupted",
          ) =>
            watch(
              (event) =>
                event.type === "run.updated" &&
                event.payload.id === runId &&
                event.payload.status === status,
            );

          yield* orchestrator.dispatch({
            type: "thread.create",
            commandId: CommandId.make("create-parent"),
            threadId: parentThreadId,
            projectId: ProjectId.make("project:resumable-worker"),
            title: "Parent",
            modelSelection,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: cwd,
            createdBy: "user",
            creationSource: "web",
          });
          const parentRunning = yield* waitNextRunning();
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("start-parent"),
            threadId: parentThreadId,
            messageId: MessageId.make("message:start-parent"),
            text: "Coordinate a resumable worker",
            attachments: [],
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* worker.drain();
          yield* Fiber.join(parentRunning);

          // First delegated turn creates the worker thread and finishes cleanly.
          const firstRunning = yield* waitNextRunning();
          const first = yield* service.delegateTask(scope, { task: "First pass", mode: "async" });
          yield* worker.drain();
          yield* Fiber.join(firstRunning);
          const workerThreadId = first.childThreadId!;
          const firstEntry = turns.find((entry) => entry.turn.threadId === workerThreadId)!;
          const firstSettled = yield* waitRunSettled(firstEntry.turn.runId, "completed");
          yield* finishTurn(firstEntry, "FIRST_PASS_DONE");
          yield* Fiber.join(firstSettled);
          yield* worker.drain();
          yield* orchestrator.recoverDelegatedTasks;

          // Resume the idle worker via workerThreadId; reuses the exact same thread.
          const secondRunning = yield* waitNextRunning();
          const second = yield* service.delegateTask(scope, {
            task: "Second pass",
            workerThreadId,
            mode: "async",
          });
          yield* worker.drain();
          yield* Fiber.join(secondRunning);
          assert.equal(second.childThreadId, workerThreadId);
          const secondEntry = turns
            .filter((entry) => entry.turn.threadId === workerThreadId)
            .at(-1)!;
          const secondProviderTurn = (yield* orchestrator.getThreadProjection(
            workerThreadId,
          )).providerTurns.at(-1)!;
          const interruptNow = yield* DateTime.now;
          onInterruptEffect = Effect.forEach(
            [
              {
                type: "provider_turn.updated",
                driver,
                providerTurn: {
                  ...secondProviderTurn,
                  status: "interrupted",
                  completedAt: interruptNow,
                },
              },
              {
                type: "turn.terminal",
                driver,
                providerThreadId: secondProviderTurn.providerThreadId,
                providerTurnId: secondProviderTurn.id,
                runOrdinal: secondEntry.turn.runOrdinal,
                status: "interrupted",
                failure: null,
                threadDisposition: "reusable",
              },
            ] satisfies ReadonlyArray<ProviderAdapter.ProviderAdapterEvent>,
            (event) => Queue.offer(secondEntry.events, event),
            { discard: true },
          );

          // Queue a follow-up on the running worker, then cancel only the current turn (default scope).
          const queued = yield* service.sendToThread(scope, {
            threadId: workerThreadId,
            message: "Follow-up after second pass",
            mode: "queue",
            clientRequestId: "queue-follow-up",
          });
          yield* worker.drain();
          assert.equal(queued.status, "queued");

          const secondSettled = yield* waitRunSettled(secondEntry.turn.runId, "interrupted");
          const cancelled = yield* service.cancelTask(scope, {
            taskId: second.taskId,
            scope: "turn",
            clientRequestId: "cancel-second-turn",
          });
          yield* worker.drain();
          yield* Fiber.join(secondSettled);
          yield* worker.drain();
          yield* orchestrator.recoverDelegatedTasks;
          assert.equal(cancelled.status, "cancel_requested");

          const childAfterCancel = yield* orchestrator.getThreadProjection(workerThreadId);
          assert.equal(
            childAfterCancel.runs.find((run) => run.id === secondEntry.turn.runId)?.status,
            "interrupted",
          );
          assert.equal(
            childAfterCancel.runs.find((run) => run.id === queued.runId)?.status,
            "cancelled",
          );
          assert.isFalse(Orchestrator.threadHasUnfinishedWork(childAfterCancel));

          // After a turn-scoped cancel, the worker can still be resumed cleanly for a third pass.
          const thirdRunning = yield* waitNextRunning();
          const third = yield* service.delegateTask(scope, {
            task: "Third pass after turn cancel",
            workerThreadId,
            mode: "async",
          });
          yield* worker.drain();
          yield* Fiber.join(thirdRunning);
          assert.equal(third.childThreadId, workerThreadId);
          const thirdEntry = turns
            .filter((entry) => entry.turn.threadId === workerThreadId)
            .at(-1)!;
          const thirdSettled = yield* waitRunSettled(thirdEntry.turn.runId, "completed");
          yield* finishTurn(thirdEntry, "THIRD_PASS_DONE");
          yield* Fiber.join(thirdSettled);
          yield* worker.drain();
          yield* orchestrator.recoverDelegatedTasks;

          const parentProjection = yield* orchestrator.getThreadProjection(parentThreadId);
          const thirdSubagent = parentProjection.subagents.find((s) => s.id === third.taskId);
          assert.equal(thirdSubagent?.status, "completed");
          assert.equal(thirdSubagent?.result, "THIRD_PASS_DONE");
          assert.isAtLeast(interruptedThreads.filter((id) => id === workerThreadId).length, 1);
        }).pipe(Effect.provide(layerTest));
      }).pipe(Effect.provide(NodeServices.layer)),
    ),
);
