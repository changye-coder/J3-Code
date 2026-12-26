import { expect, it } from "@effect/vitest";
import { CommandId, EventId, MessageId, ProjectId, ScheduledTaskId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { OrchestrationEffectWorkerV2 } from "./EffectWorker.ts";
import { EventSinkV2 } from "./EventSink.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import { makeCapturingCodexAdapter, type CapturedTurn } from "../../testkit/CapturingCodexAdapter.ts";

const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" };
const threadId = ThreadId.make("bot-handoff");
const create = {
  type: "thread.create",
  threadId,
  commandId: CommandId.make("create"),
  title: "Bot handoff",
  projectId: ProjectId.make("sample"),
  modelSelection,
  runtimeMode: "full-access",
  interactionMode: "default",
  createdBy: "user",
  creationSource: "web",
  branch: null,
  worktreePath: null,
} as const;
const profile = (id: string) => ({
  id,
  name: id,
  role: "Reviewer",
  modelBinding: "auto" as const,
  enabled: true,
  memoryMode: "persistent" as const,
  mountedSkills: ["review"],
  updatedAt: "2026-01-01T00:00:00Z",
});
it.effect.each([false, true])(
  "isolates native history across same-model identity changes (Labs %s)",
  (enabled) =>
    Effect.gen(function* () {
      const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const layer = ProviderReplayHarness.layerWithRegistry(
        { name: "bot-handoff" },
        ProviderAdapterRegistry.layerSingle(
          makeCapturingCodexAdapter(turns, { response: "Answer", modelSelection }),
        ),
        {
          settings: {
            botModeEnabled: enabled,
            collaboration: { bots: { alpha: profile("alpha"), beta: profile("beta") } },
          },
        },
      );
      yield* Effect.gen(function* () {
        const service = yield* Orchestrator.OrchestratorV2;
        if (!enabled)
          yield* service
            .dispatch({ ...create, commandId: CommandId.make("disabled"), botId: "alpha" })
            .pipe(Effect.flip);
        yield* service.dispatch(create);
        const change = (index: number, botId: string | null) =>
          service.dispatch({
            type: "thread.metadata.update",
            threadId,
            commandId: CommandId.make("bind-" + index),
            botId,
          });
        if (!enabled) yield* change(10, "alpha").pipe(Effect.flip);
        const identities = enabled ? [null, "alpha", "alpha", "beta", null] : [null];
        for (const [index, botId] of identities.entries()) {
          yield* change(index, botId);
          const text = "Question " + index;
          yield* service.dispatch({
            type: "message.dispatch",
            threadId,
            commandId: CommandId.make("ask-" + index),
            createdBy: "user",
            creationSource: "web",
            messageId: MessageId.make("question-" + index),
            text,
            attachments: [],
            dispatchMode: { type: "start_immediately" },
          });
          const projection = yield* service.streamStoredEventsFrom({ threadId }).pipe(
            Stream.mapEffect(() => service.getThreadProjection(threadId)),
            Stream.filter(
              (p) =>
                p.runs.length === index + 1 &&
                p.runs.every((run) => ["completed", "failed", "interrupted"].includes(run.status)),
            ),
            Stream.runHead,
            Effect.flatMap(Effect.fromOption),
          );
          expect(projection.runs.at(-1)?.status).toBe("completed");
          const captured = yield* Ref.get(turns);
          const turn = captured[index]!;
          const switched = index > 0 && botId !== identities[index - 1];
          if (switched) {
            expect(turn.providerThreadId).not.toBe(captured[index - 1]?.providerThreadId);
            expect(turn.text).toContain("Context handoff");
            expect(turn.text).toContain("Question 0");
            const previous = projection.providerThreads.find(
              (t) => t.id === captured[index - 1]?.providerThreadId,
            );
            const current = projection.providerThreads.find((t) => t.id === turn.providerThreadId);
            expect(current?.providerSessionId).not.toBe(previous?.providerSessionId);
          } else expect(turn.text).toBe(text);
          expect(turn.text.includes("<j3_bot_identity>")).toBe(switched && botId !== null);
          expect(projection.thread.botId ?? null).toBe(botId);
          expect(projection.providerTurns.at(-1)?.botId ?? null).toBe(botId);
          const reply = projection.turnItems.findLast((item) => item.type === "assistant_message");
          expect(
            reply?.type === "assistant_message" ? (reply.botSnapshot?.name ?? null) : undefined,
          ).toBe(botId);
        }
      }).pipe(Effect.provide(layer));
    }),
);

it.effect(
  "persists the requested worker snapshot and never inherits a parent identity by default",
  () =>
    Effect.gen(function* () {
      const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const layer = ProviderReplayHarness.layerWithRegistry(
        { name: "bot-child" },
        ProviderAdapterRegistry.layerSingle(
          makeCapturingCodexAdapter(turns, { response: "Answer", modelSelection }),
        ),
        {
          runEffectWorker: false,
          settings: {
            botModeEnabled: true,
            collaboration: { bots: { alpha: profile("alpha"), beta: profile("beta") } },
          },
        },
      );
      yield* Effect.gen(function* () {
        const service = yield* Orchestrator.OrchestratorV2;
        yield* service.dispatch({ ...create, botId: "alpha" });
        yield* service.dispatch({
          type: "message.dispatch",
          threadId,
          commandId: CommandId.make("start"),
          createdBy: "user",
          creationSource: "web",
          messageId: MessageId.make("question"),
          text: "Delegate",
          attachments: [],
          dispatchMode: { type: "start_immediately" },
        });
        const parent = (yield* service.getThreadProjection(threadId)).runs[0]!;
        yield* service.dispatch({
          type: "thread.metadata.update",
          threadId,
          commandId: CommandId.make("unbind"),
          botId: null,
        });
        for (const botId of ["beta", undefined]) {
          const task = botId ?? "ordinary";
          yield* service.dispatch({
            type: "delegated_task.request",
            commandId: CommandId.make(task),
            parentThreadId: threadId,
            parentRunId: parent.id,
            parentNodeId: parent.rootNodeId!,
            task,
            completionWake: "settled_only",
            modelSelection,
            runtimeMode: "full-access",
            interactionMode: "default",
            createdBy: "agent",
            creationSource: "mcp",
            ...(botId ? { botId } : {}),
          });
          const record = (yield* service.getThreadProjection(threadId)).subagents.find(
            (item) => item.prompt === task,
          )!;
          const child = (yield* service.getThreadProjection(record.childThreadId!)).thread;
          expect(record.coordinatorBotSnapshot?.name).toBe("alpha");
          expect(parent.botSnapshot?.name).toBe("alpha");
          expect(record.botId).toBe(botId);
          expect(record.botSnapshot?.name).toBe(botId);
          expect(child.botId ?? undefined).toBe(botId);
          expect(child.botSnapshot?.name).toBe(botId);
        }
      }).pipe(Effect.provide(layer));
    }),
);

it.effect(
  "locks fixed coordinators and rejects steering after an atomic Bot and model change",
  () =>
    Effect.gen(function* () {
      const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const other = { ...modelSelection, model: "different" };
      const layer = ProviderReplayHarness.layerWithRegistry(
        { name: "bot-lock" },
        ProviderAdapterRegistry.layerSingle(
          makeCapturingCodexAdapter(turns, { response: "Answer", modelSelection }),
        ),
        {
          runEffectWorker: false,
          settings: {
            botModeEnabled: true,
            collaboration: {
              bots: {
                alpha: { ...profile("alpha"), modelBinding: "fixed", modelSelection },
                beta: profile("beta"),
              },
            },
          },
        },
      );
      yield* Effect.gen(function* () {
        const service = yield* Orchestrator.OrchestratorV2;
        yield* service
          .dispatch({
            ...create,
            commandId: CommandId.make("wrong"),
            botId: "alpha",
            modelSelection: other,
          })
          .pipe(Effect.flip);
        yield* service.dispatch({ ...create, modelSelection: other });
        const metadata = {
          type: "thread.metadata.update",
          threadId,
          commandId: CommandId.make("bind"),
          botId: "alpha",
          modelSelection,
        } as const;
        yield* service.dispatch(metadata);
        const current = (yield* service.getThreadProjection(threadId)).thread;
        expect(current).toMatchObject({
          modelSelection,
          botId: "alpha",
          botSnapshot: { name: "alpha" },
        });
        for (const type of ["thread.model-selection.set", "provider.switch"] as const)
          yield* service
            .dispatch({ type, threadId, commandId: CommandId.make(type), modelSelection: other })
            .pipe(Effect.flip);
        yield* service
          .dispatch({
            ...metadata,
            commandId: CommandId.make("invalid"),
            modelSelection: { ...modelSelection, options: [{ id: "speed", value: "fast" }] },
          })
          .pipe(Effect.flip);
        const message = {
          type: "message.dispatch",
          threadId,
          commandId: CommandId.make("start"),
          createdBy: "user",
          creationSource: "web",
          messageId: MessageId.make("first"),
          text: "Start",
          attachments: [],
          dispatchMode: { type: "start_immediately" },
        } as const;
        yield* service
          .dispatch({ ...message, commandId: CommandId.make("bad-send"), modelSelection: other })
          .pipe(Effect.flip);
        yield* service.dispatch({
          ...message,
          modelSelection: {
            ...modelSelection,
            options: [{ id: "reasoningEffort", value: "high" }],
          },
        });
        const run = (yield* service.getThreadProjection(threadId)).runs[0]!;
        expect(run.botId).toBe("alpha");
        expect(run.modelSelection?.options).toContainEqual({
          id: "reasoningEffort",
          value: "high",
        });
        yield* service.dispatch({
          ...message,
          commandId: CommandId.make("queue"),
          messageId: MessageId.make("queued"),
          dispatchMode: { type: "queue_after_active" },
        });
        const queued = (yield* service.getThreadProjection(threadId)).runs.find(
          (r) => r.status === "queued",
        )!;
        const edit = {
          type: "queued-run.edit",
          threadId,
          commandId: CommandId.make("edit"),
          runId: queued.id,
          text: "edited",
        } as const;
        const invalid = yield* service
          .dispatch({ ...edit, modelSelection: other })
          .pipe(Effect.flip);
        expect(String(invalid.cause)).toContain("fixed Bot");
        const effort = { ...modelSelection, options: [{ id: "reasoningEffort", value: "low" }] };
        yield* service.dispatch({
          ...edit,
          commandId: CommandId.make("effort"),
          modelSelection: effort,
        });
        expect(
          (yield* service.getThreadProjection(threadId)).runs.find((r) => r.id === queued.id)
            ?.modelSelection,
        ).toEqual(effort);
        yield* service.dispatch({ ...metadata, commandId: CommandId.make("beta"), botId: "beta" });
        yield* service.dispatch({
          ...edit,
          commandId: CommandId.make("other-edit"),
          modelSelection: other,
        });
        yield* service.dispatch({ ...metadata, commandId: CommandId.make("alpha-again") });
        const promoted = yield* service
          .dispatch({
            type: "queued-message.promote-to-steer",
            commandId: CommandId.make("promote"),
            threadId,
            queuedRunId: queued.id,
            targetRunId: run.id,
          })
          .pipe(Effect.flip);
        expect(String(promoted.cause)).toContain("fixed Bot");
        yield* service.dispatch({
          ...metadata,
          commandId: CommandId.make("beta-again"),
          botId: "beta",
        });
        const rejected = yield* service
          .dispatch({
            ...message,
            commandId: CommandId.make("steer"),
            messageId: MessageId.make("next"),
            dispatchMode: { type: "steer_active", targetRunId: run.id },
          })
          .pipe(Effect.flip);
        expect(String(rejected.cause)).toContain("Bot identity changed");
        yield* service.dispatch({
          ...metadata,
          commandId: CommandId.make("clear"),
          botId: null,
          modelSelection: other,
        });
        expect((yield* service.getThreadProjection(threadId)).thread).toMatchObject({
          botId: null,
          botSnapshot: null,
          modelSelection: other,
        });
      }).pipe(Effect.provide(layer));
    }),
);

it.effect(
  "auto-routes a coordinator and defers identity until the first normal prompt after a slash command",
  () =>
    Effect.gen(function* () {
      const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const preferred = { ...modelSelection, model: "preferred" };
      const fallback = { instanceId: ProviderInstanceId.make("backup"), model: "fallback" };
      let preferredAvailable = true;
      const layer = ProviderReplayHarness.layerWithRegistry(
        { name: "bot-auto" },
        ProviderAdapterRegistry.layerFromAdapters([
          makeCapturingCodexAdapter(turns, { response: "Answer", modelSelection: preferred }),
          makeCapturingCodexAdapter(
            turns,
            { response: "Backup", modelSelection: fallback },
            fallback.instanceId,
          ),
        ]),
        {
          settings: {
            botModeEnabled: true,
            providerInstances: {
              [fallback.instanceId]: { driver: ProviderDriverKind.make("codex"), enabled: true },
            },
            collaboration: { bots: { alpha: { ...profile("alpha"), modelSelection: preferred } } },
          },
        },
      ).pipe(
        Layer.provide(
          Layer.effect(
            ProviderRegistry.ProviderRegistry,
            Effect.map(ProviderRegistry.ProviderRegistry, (registry) => ({
              ...registry,
              getProviders: Effect.sync(() => [
                {
                  instanceId: preferredAvailable ? modelSelection.instanceId : fallback.instanceId,
                  driver: ProviderDriverKind.make("codex"),
                  enabled: true,
                  installed: true,
                  status: "ready",
                  version: "test",
                  auth: { status: "authenticated" },
                  checkedAt: "2026-01-01T00:00:00Z",
                  models: (preferredAvailable ? ["fallback", "preferred"] : ["fallback"]).map(
                    (slug) => ({
                      slug,
                      name: slug,
                      isCustom: false,
                      capabilities: null,
                    }),
                  ),
                  slashCommands: [],
                  skills: [],
                },
              ]),
            })),
          ).pipe(Layer.provide(ProviderRegistry.layerEmpty)),
        ),
      );
      yield* Effect.gen(function* () {
        const service = yield* Orchestrator.OrchestratorV2;
        yield* service.dispatch({ ...create, botId: "alpha" });
        expect((yield* service.getThreadProjection(threadId)).thread.modelSelection).toEqual(
          preferred,
        );
        for (const [index, text] of [
          "/help",
          "Question",
          "Follow up",
          "Scheduled",
          "Rerouted",
        ].entries()) {
          if (index === 3) preferredAvailable = false;
          yield* service.dispatch({
            type: "message.dispatch",
            threadId,
            commandId: CommandId.make("send-" + index),
            createdBy: "user",
            creationSource: "web",
            messageId: MessageId.make("m-" + index),
            ...(index === 3
              ? { freshContext: true, scheduledTaskId: ScheduledTaskId.make("task-check") }
              : {}),
            text,
            attachments: [],
            dispatchMode: { type: "start_immediately" },
          });
          const p = yield* service.streamStoredEventsFrom({ threadId }).pipe(
            Stream.mapEffect(() => service.getThreadProjection(threadId)),
            Stream.filter(
              (p) =>
                p.runs.length === index + 1 &&
                p.runs.every((run) => ["completed", "failed", "interrupted"].includes(run.status)),
            ),
            Stream.runHead,
            Effect.flatMap(Effect.fromOption),
          );
          expect(p.runs.at(-1)?.status).toBe("completed");
          expect(p.runs.at(-1)?.modelSelection).toEqual(preferredAvailable ? preferred : fallback);
          const prompt = (yield* Ref.get(turns))[index]!.text;
          expect(prompt.includes("<j3_bot_identity>")).toBe(index === 1 || index >= 3);
          if (index === 3)
            expect(p.thread.activeProviderThreadId).toBe(p.runs.at(-1)?.providerThreadId);
          if (index === 4) {
            expect(prompt).toContain("Context handoff");
            expect(prompt).toContain("Question");
            expect(prompt).toContain("Follow up");
          }
        }
        yield* service.dispatch({
          type: "thread.model-selection.set",
          commandId: CommandId.make("reroute"),
          threadId,
          modelSelection,
        });
        expect((yield* service.getThreadProjection(threadId)).thread.modelSelection.model).toBe(
          "fallback",
        );
      }).pipe(Effect.provide(layer));
    }),
);

it.effect(
  "forking into another Bot or no Bot transfers visible history without native identity",
  () =>
    Effect.gen(function* () {
      const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const layer = ProviderReplayHarness.layerWithRegistry(
        { name: "bot-fork" },
        ProviderAdapterRegistry.layerSingle(
          makeCapturingCodexAdapter(turns, { response: "Answer", modelSelection }),
        ),
        {
          runEffectWorker: false,
          settings: {
            botModeEnabled: true,
            collaboration: { bots: { alpha: profile("alpha"), beta: profile("beta") } },
          },
        },
      );
      yield* Effect.gen(function* () {
        const service = yield* Orchestrator.OrchestratorV2;
        const worker = yield* OrchestrationEffectWorkerV2;
        const settings = yield* ProviderReplayHarness.ReplaySettings;
        const ask = Effect.fn("test.ask")(function* (
          id: ThreadId,
          text: string,
          disableBeforeStart = false,
        ) {
          yield* service.dispatch({
            type: "message.dispatch",
            threadId: id,
            commandId: CommandId.make("ask-" + id),
            createdBy: "user",
            creationSource: "web",
            messageId: MessageId.make("m-" + id),
            text,
            attachments: [],
            dispatchMode: { type: "start_immediately" },
          });
          if (disableBeforeStart) {
            const planned = yield* service.getThreadProjection(id);
            expect(planned.providerThreads.at(-1)?.forkedFrom).not.toBeNull();
            yield* settings.updateSettings({
              collaboration: {
                bots: {
                  alpha: {
                    ...(yield* settings.getSettings).collaboration.bots.alpha!,
                    enabled: false,
                  },
                },
              },
            });
          }
          yield* worker.drain();
          const p = yield* service.streamStoredEventsFrom({ threadId: id }).pipe(
            Stream.mapEffect(() => service.getThreadProjection(id)),
            Stream.filter((p) =>
              p.runs.some((run) => ["completed", "failed", "interrupted"].includes(run.status)),
            ),
            Stream.runHead,
            Effect.flatMap(Effect.fromOption),
          );
          expect(p.runs.at(-1)?.status).toBe("completed");
          return p;
        });
        yield* service.dispatch({ ...create, botId: "alpha" });
        const source = yield* ask(threadId, "Visible question");
        for (const botId of ["beta", null, "alpha"]) {
          const targetThreadId = ThreadId.make("fork-" + botId);
          yield* service.dispatch({
            type: "thread.fork",
            commandId: CommandId.make(targetThreadId),
            sourceThreadId: threadId,
            targetThreadId,
            sourcePoint: { type: "run", runId: source.runs[0]!.id },
            createdBy: "user",
            creationSource: "web",
          });
          yield* service.dispatch({
            type: "thread.metadata.update",
            threadId: targetThreadId,
            commandId: CommandId.make("switch-" + targetThreadId),
            botId,
          });
          const p = yield* ask(targetThreadId, "Follow up", botId === "alpha");
          expect(p.contextTransfers.find((t) => t.type === "fork")?.resolution?.strategy).toBe(
            "portable_context",
          );
          expect(p.providerThreads.at(-1)?.forkedFrom).toBeNull();
          const input = (yield* Ref.get(turns)).at(-1)!.text;
          expect(input).toContain("Visible question");
          expect(input).not.toContain("alpha (Reviewer)");
          expect(input.includes("<j3_bot_identity>")).toBe(botId === "beta");
        }
      }).pipe(Effect.provide(layer));
    }),
);

it.effect.each([
  { status: "failed", inherited: false },
  { status: "interrupted", inherited: false },
  { status: "interrupted", inherited: true },
] as const)(
  "resolves queued selection after a $status Bot run without a provider turn (inherited=$inherited)",
  ({ status, inherited }) =>
    Effect.gen(function* () {
      const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const layer = ProviderReplayHarness.layerWithRegistry(
        { name: "bot-queue" },
        ProviderAdapterRegistry.layerSingle(
          makeCapturingCodexAdapter(turns, { response: "Answer", modelSelection }),
        ),
        {
          runEffectWorker: false,
          settings: {
            botModeEnabled: true,
            collaboration: {
              bots: {
                alpha: profile("alpha"),
                beta: { ...profile("beta"), modelBinding: "fixed", modelSelection },
              },
            },
          },
        },
      );
      yield* Effect.gen(function* () {
        const service = yield* Orchestrator.OrchestratorV2;
        yield* service.dispatch({ ...create, botId: "alpha" });
        const message = {
          type: "message.dispatch",
          threadId,
          commandId: CommandId.make("start"),
          createdBy: "user",
          creationSource: "web",
          messageId: MessageId.make("first"),
          text: "Start",
          attachments: [],
          dispatchMode: { type: "start_immediately" },
        } as const;
        yield* service.dispatch(message);
        const first = (yield* service.getThreadProjection(threadId)).runs[0]!;
        const botId = status === "failed" ? null : "beta";
        yield* service.dispatch({
          type: "thread.metadata.update",
          threadId,
          botId,
          commandId: CommandId.make("bind"),
        });
        const selected = { ...modelSelection, options: [{ id: "reasoningEffort", value: "high" }] };
        yield* service.dispatch({
          ...message,
          commandId: CommandId.make("queue"),
          messageId: MessageId.make("next"),
          ...(inherited ? {} : { modelSelection: selected }),
          dispatchMode: { type: "queue_after_active" },
        });
        const pending = yield* service.getThreadProjection(threadId);
        expect(pending.providerTurns).toHaveLength(0);
        const queued = pending.runs.find((run) => run.status === "queued")!;
        if (inherited) {
          const settings = yield* ProviderReplayHarness.ReplaySettings;
          const bots = (yield* settings.getSettings).collaboration.bots;
          const rebind = (model: string) =>
            settings.updateSettings({
              collaboration: {
                bots: {
                  ...bots,
                  beta: { ...bots.beta!, modelSelection: { ...modelSelection, model } },
                },
              },
            });
          yield* rebind("edited");
          const edit = {
            type: "queued-run.edit",
            threadId,
            runId: queued.id,
            text: "Updated",
          } as const;
          const invalid = yield* service
            .dispatch({ ...edit, commandId: CommandId.make("invalid"), modelSelection })
            .pipe(Effect.flip);
          expect(String(invalid.cause)).toContain("fixed Bot");
          yield* service.dispatch({ ...edit, commandId: CommandId.make("edit") });
          yield* rebind("rebound");
        }
        const now = yield* DateTime.now;
        yield* (yield* EventSinkV2).write({
          events: [
            {
              id: EventId.make("terminal"),
              type: "run.updated",
              threadId,
              runId: first.id,
              occurredAt: now,
              payload: { ...first, status, startedAt: now, completedAt: now },
            },
          ],
        });
        expect(
          (yield* service.getThreadProjection(threadId)).runs.find((run) => run.id === first.id)
            ?.status,
        ).toBe(status);
        yield* service.dispatch({
          type: "queue.resume",
          commandId: CommandId.make("deliver"),
          threadId,
        });
        const next = (yield* service.getThreadProjection(threadId)).runs.find(
          (run) => run.id === queued.id,
        )!;
        expect(next.status).toBe("starting");
        expect(next.providerThreadId).not.toBe(first.providerThreadId);
        expect(next.modelSelection).toEqual(
          inherited ? { ...modelSelection, model: "rebound" } : selected,
        );
        expect(next.botId).toBe(botId);
      }).pipe(Effect.provide(layer));
    }),
);
