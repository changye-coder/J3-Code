import * as Layer from "effect/Layer";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { ProviderDriverKind } from "@t3tools/contracts";
import { expect, it } from "@effect/vitest";
import { CommandId, MessageId, ProjectId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "./testkit/ProviderReplayHarness.ts";
import { makeCapturingCodexAdapter, type CapturedTurn } from "./testkit/CapturingCodexAdapter.ts";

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
        yield* service.dispatch({ ...metadata, commandId: CommandId.make("beta"), botId: "beta" });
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
      let preferredAvailable = true;
      const layer = ProviderReplayHarness.layerWithRegistry(
        { name: "bot-auto" },
        ProviderAdapterRegistry.layerSingle(
          makeCapturingCodexAdapter(turns, { response: "Answer", modelSelection: preferred }),
        ),
        {
          settings: {
            botModeEnabled: true,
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
                  instanceId: modelSelection.instanceId,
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
        for (const [index, text] of ["/help", "Question", "Follow up"].entries()) {
          yield* service.dispatch({
            type: "message.dispatch",
            threadId,
            commandId: CommandId.make("send-" + index),
            createdBy: "user",
            creationSource: "web",
            messageId: MessageId.make("m-" + index),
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
          expect(p.runs.at(-1)?.modelSelection).toEqual(preferred);
          expect((yield* Ref.get(turns))[index]!.text.includes("<j3_bot_identity>")).toBe(
            index === 1,
          );
        }
        preferredAvailable = false;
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
