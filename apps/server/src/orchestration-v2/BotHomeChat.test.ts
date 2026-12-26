import { expect, it } from "@effect/vitest";
import { CommandId, EventId, MessageId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import type { OrchestrationV2AppThread } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";

import * as BotMemoryService from "../bots/BotMemoryService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import { EventSinkV2 } from "./EventSink.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import { makeCapturingCodexAdapter, type CapturedTurn } from "../../testkit/CapturingCodexAdapter.ts";

const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" };
const threadId = ThreadId.make("bot-home");
const forkThreadId = ThreadId.make("bot-home-fork");
const legacyThreadId = ThreadId.make("legacy-home");

const create = {
  type: "thread.create",
  threadId,
  commandId: CommandId.make("create-home"),
  title: "Bot Home",
  projectId: ProjectId.make("scratch"),
  modelSelection,
  runtimeMode: "full-access",
  interactionMode: "default",
  createdBy: "user",
  creationSource: "server",
  branch: null,
  worktreePath: null,
  botId: "alpha",
  botHomeChat: true,
} as const;

const fixedBot = (id: string) => ({
  id,
  name: id,
  role: "Reviewer",
  modelBinding: "fixed" as const,
  modelSelection,
  enabled: true,
  memoryMode: "persistent" as const,
  updatedAt: "2026-01-01T00:00:00Z",
});

const projectShell = (id: string, title: string, updatedAt: string): OrchestrationProjectShell => ({
  id: ProjectId.make(id),
  title,
  workspaceRoot: `/workspace/${id}`,
  repositoryIdentity: null,
  defaultModelSelection: null,
  scripts: [],
  createdAt: updatedAt,
  updatedAt,
});

it.effect(
  "persists botHomeChat, disables auto-settle, locks identity and decodes old records",
  () =>
    Effect.gen(function* () {
      const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const layer = ProviderReplayHarness.layerWithRegistry(
        { name: "bot-home-chat" },
        ProviderAdapterRegistry.layerSingle(
          makeCapturingCodexAdapter(turns, { response: "Answer", modelSelection }),
        ),
        {
          runEffectWorker: false,
          settings: {
            botModeEnabled: true,
            collaboration: {
              bots: {
                alpha: fixedBot("alpha"),
                beta: fixedBot("beta"),
                temp: { ...fixedBot("temp"), memoryMode: "ephemeral" as const },
              },
            },
          },
        },
      );
      yield* Effect.gen(function* () {
        const service = yield* Orchestrator.OrchestratorV2;
        yield* service.dispatch(create);
        const projection = yield* service.getThreadProjection(threadId);
        expect(projection.thread.botHomeChat).toBe(true);
        expect(projection.thread.botId).toBe("alpha");
        expect(projection.thread.botSnapshot).toMatchObject({ name: "alpha" });
        expect(projection.thread.autoSettleDisabledAt).not.toBeNull();
        const shell = yield* service.getThreadShell(threadId);
        expect(shell).toMatchObject({ botHomeChat: true, botId: "alpha" });
        expect(shell?.autoSettleDisabledAt).not.toBeNull();

        const missingBot = yield* service
          .dispatch({
            ...create,
            threadId: ThreadId.make("missing-bot-home"),
            commandId: CommandId.make("missing-bot"),
            botId: null,
          })
          .pipe(Effect.flip);
        expect(String(missingBot.cause)).toContain("requires a Bot");

        const ephemeral = yield* service
          .dispatch({
            ...create,
            threadId: ThreadId.make("temp-bot-home"),
            commandId: CommandId.make("temp-bot"),
            botId: "temp",
          })
          .pipe(Effect.flip);
        expect(String(ephemeral.cause)).toContain("Only persistent Bots");

        const autoSettle = yield* service
          .dispatch({
            type: "thread.auto-settle.set",
            commandId: CommandId.make("auto-settle-on"),
            threadId,
            enabled: true,
          })
          .pipe(Effect.flip);
        expect(String(autoSettle.cause)).toContain("cannot be auto-settled");

        for (const [label, botId] of [
          ["other", "beta"],
          ["clear", null],
        ] as const) {
          const refused = yield* service
            .dispatch({
              type: "thread.metadata.update",
              threadId,
              commandId: CommandId.make("lock-" + label),
              botId,
            })
            .pipe(Effect.flip);
          expect(String(refused.cause)).toContain("Home Chat cannot switch or clear its Bot");
        }

        const effort = {
          ...modelSelection,
          options: [{ id: "reasoningEffort", value: "high" }],
        };
        yield* service.dispatch({
          type: "thread.metadata.update",
          threadId,
          commandId: CommandId.make("same-bot-effort"),
          botId: "alpha",
          modelSelection: effort,
        });
        expect((yield* service.getThreadProjection(threadId)).thread.modelSelection).toEqual(
          effort,
        );
        const thoughtEffort = {
          ...modelSelection,
          options: [{ id: "thought_level", value: "high" }],
        };
        yield* service.dispatch({
          type: "thread.metadata.update",
          threadId,
          commandId: CommandId.make("same-bot-thought"),
          modelSelection: thoughtEffort,
        });
        expect((yield* service.getThreadProjection(threadId)).thread.modelSelection).toEqual(
          thoughtEffort,
        );

        // Changing the Bot's bound model in Settings lets the Home Chat continue on the new model.
        const settings = yield* ProviderReplayHarness.ReplaySettings;
        const current = yield* settings.getSettings;
        const nextModel = { ...modelSelection, model: "gpt-5.5" };
        yield* settings.updateSettings({
          collaboration: {
            bots: {
              ...current.collaboration.bots,
              alpha: { ...current.collaboration.bots.alpha!, modelSelection: nextModel },
            },
          },
        });
        yield* service.dispatch({
          type: "thread.metadata.update",
          threadId,
          commandId: CommandId.make("sync-fixed-model"),
          modelSelection: nextModel,
        });
        expect((yield* service.getThreadProjection(threadId)).thread.modelSelection.model).toBe(
          "gpt-5.5",
        );

        // Old records created before botHomeChat existed still decode as absent/falsy.
        const now = yield* DateTime.now;
        const legacyThread = {
          createdBy: "user",
          creationSource: "web",
          id: legacyThreadId,
          projectId: ProjectId.make("sample"),
          title: "Legacy",
          providerInstanceId: modelSelection.instanceId,
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
          activeProviderThreadId: null,
          lineage: {
            parentThreadId: null,
            relationshipToParent: null,
            rootThreadId: legacyThreadId,
          },
          forkedFrom: null,
          createdAt: now,
          updatedAt: now,
          archivedAt: null,
          settledOverride: null,
          settledAt: null,
          lastVisitedAt: null,
          deletedAt: null,
        } as unknown as OrchestrationV2AppThread;
        const eventSink = yield* EventSinkV2;
        yield* eventSink.write({
          events: [
            {
              id: EventId.make("legacy-home-created"),
              type: "thread.created",
              threadId: legacyThreadId,
              occurredAt: now,
              payload: legacyThread,
            },
          ],
        });
        const legacyProjection = yield* service.getThreadProjection(legacyThreadId);
        expect(legacyProjection.thread.botHomeChat).toBeUndefined();
        expect((yield* service.getThreadShell(legacyThreadId))?.botHomeChat).toBeUndefined();
      }).pipe(Effect.provide(layer));
    }),
);

it.effect(
  "injects the compact project directory on Home Chat's first turn, never its memory, and forks clear botHomeChat",
  () =>
    Effect.gen(function* () {
      const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const projectShells = [
        projectShell("scratch", "No project", "2026-01-05T00:00:00.000Z"),
        projectShell("project-a", "Alpha App", "2026-01-02T00:00:00.000Z"),
        projectShell("project-b", "Beta Service", "2026-01-03T00:00:00.000Z"),
      ];
      const layer = ProviderReplayHarness.layerWithRegistry(
        { name: "bot-home-prompt" },
        ProviderAdapterRegistry.layerSingle(
          makeCapturingCodexAdapter(turns, { response: "Answer", modelSelection }),
        ),
        {
          projectShells,
          settings: {
            botModeEnabled: true,
            collaboration: {
              bots: { alpha: fixedBot("alpha") },
            },
          },
        },
      );
      yield* Effect.gen(function* () {
        const service = yield* Orchestrator.OrchestratorV2;
        yield* service.dispatch(create);
        yield* service.dispatch({
          type: "message.dispatch",
          threadId,
          commandId: CommandId.make("ask-home"),
          createdBy: "user",
          creationSource: "web",
          messageId: MessageId.make("home-question"),
          text: "Plan the work",
          attachments: [],
          dispatchMode: { type: "start_immediately" },
        });
        const projection = yield* service.streamStoredEventsFrom({ threadId }).pipe(
          Stream.mapEffect(() => service.getThreadProjection(threadId)),
          Stream.filter(
            (candidate) =>
              candidate.runs.length === 1 &&
              candidate.runs.every((run) => run.status === "completed"),
          ),
          Stream.runHead,
          Effect.flatMap(Effect.fromOption),
        );
        const prompt = (yield* Ref.get(turns))[0]!.text;
        expect(prompt).toContain("<j3_bot_identity>");
        expect(prompt).toContain("Projects you can work with");
        expect(prompt).toContain("project-a: Alpha App");
        expect(prompt).toContain("project-b: Beta Service");
        expect(prompt).not.toContain("scratch: No project");

        const sourceRun = projection.runs[0]!;
        yield* service.dispatch({
          type: "thread.fork",
          commandId: CommandId.make("fork-home"),
          sourceThreadId: threadId,
          targetThreadId: forkThreadId,
          sourcePoint: { type: "run", runId: sourceRun.id },
          createdBy: "user",
          creationSource: "web",
        });
        const fork = yield* service.getThreadProjection(forkThreadId);
        expect(fork.thread.botId).toBe("alpha");
        expect(fork.thread.botHomeChat).toBeUndefined();
      }).pipe(Effect.provide(layer));
    }),
);

it.effect("requires Home Chats to use the owned scratch project when folders are provided", () =>
  Effect.gen(function* () {
    const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
    const scratchId = ProjectId.make("scratch");
    const layer = ProviderReplayHarness.layerWithRegistry(
      { name: "bot-home-scratch" },
      ProviderAdapterRegistry.layerSingle(
        makeCapturingCodexAdapter(turns, { response: "Answer", modelSelection }),
      ),
      {
        runEffectWorker: false,
        scratchProjectIds: [scratchId],
        settings: {
          botModeEnabled: true,
          collaboration: { bots: { alpha: fixedBot("alpha") } },
        },
      },
    );
    yield* Effect.gen(function* () {
      const service = yield* Orchestrator.OrchestratorV2;
      const refused = yield* service
        .dispatch({
          ...create,
          threadId: ThreadId.make("foreign-home"),
          commandId: CommandId.make("create-foreign"),
          projectId: ProjectId.make("not-scratch"),
        })
        .pipe(Effect.flip);
      expect(String(refused.cause)).toContain("must use the built-in scratch project");
      yield* service.dispatch(create);
      expect((yield* service.getThreadProjection(threadId)).thread.botHomeChat).toBe(true);
    }).pipe(Effect.provide(layer));
  }),
);

it.effect("refuses to move a Home Chat to another project or workspace folder", () =>
  Effect.gen(function* () {
    const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
    const layer = ProviderReplayHarness.layerWithRegistry(
      { name: "bot-home-workspace" },
      ProviderAdapterRegistry.layerSingle(
        makeCapturingCodexAdapter(turns, { response: "Answer", modelSelection }),
      ),
      {
        runEffectWorker: false,
        settings: {
          botModeEnabled: true,
          collaboration: { bots: { alpha: fixedBot("alpha") } },
        },
      },
    );
    yield* Effect.gen(function* () {
      const service = yield* Orchestrator.OrchestratorV2;
      yield* service.dispatch(create);
      const moved = yield* service
        .dispatch({
          type: "thread.workspace.move",
          commandId: CommandId.make("move-home"),
          threadId,
          projectId: ProjectId.make("other-project"),
          worktreePath: null,
          expectedProjectId: ProjectId.make("scratch"),
          expectedWorktreePath: null,
        })
        .pipe(Effect.flip);
      expect(String(moved.cause)).toContain("cannot change its workspace");
      const retargeted = yield* service
        .dispatch({
          type: "thread.metadata.update",
          commandId: CommandId.make("retarget-home"),
          threadId,
          worktreePath: "/worktrees/other",
        })
        .pipe(Effect.flip);
      expect(String(retargeted.cause)).toContain("cannot change its workspace");
      const adopted = yield* service
        .dispatch({
          type: "thread.project.adopt-folder",
          commandId: CommandId.make("adopt-home"),
          threadId,
          projectId: ProjectId.make("other-project"),
        })
        .pipe(Effect.flip);
      expect(String(adopted.cause)).toContain("cannot change project");
    }).pipe(Effect.provide(layer));
  }),
);

it.effect("unarchiving another Home Chat demotes the restored transcript for the same Bot", () =>
  Effect.gen(function* () {
    const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
    const secondThreadId = ThreadId.make("bot-home-second");
    const layer = ProviderReplayHarness.layerWithRegistry(
      { name: "bot-home-unarchive" },
      ProviderAdapterRegistry.layerSingle(
        makeCapturingCodexAdapter(turns, { response: "Answer", modelSelection }),
      ),
      {
        runEffectWorker: false,
        settings: {
          botModeEnabled: true,
          collaboration: { bots: { alpha: fixedBot("alpha") } },
        },
      },
    );
    yield* Effect.gen(function* () {
      const service = yield* Orchestrator.OrchestratorV2;
      yield* service.dispatch(create);
      yield* service.dispatch({
        type: "thread.archive",
        commandId: CommandId.make("archive-first"),
        threadId,
      });
      yield* service.dispatch({
        ...create,
        threadId: secondThreadId,
        commandId: CommandId.make("create-second-home"),
      });
      yield* service.dispatch({
        type: "thread.unarchive",
        commandId: CommandId.make("unarchive-first"),
        threadId,
      });
      expect((yield* service.getThreadProjection(threadId)).thread.botHomeChat).toBeUndefined();
      expect((yield* service.getThreadShell(threadId))?.botHomeChat).toBeUndefined();
      expect((yield* service.getThreadProjection(secondThreadId)).thread.botHomeChat).toBe(true);

      yield* service.dispatch({
        type: "thread.archive",
        commandId: CommandId.make("archive-second"),
        threadId: secondThreadId,
      });
      yield* service.dispatch({
        type: "thread.unarchive",
        commandId: CommandId.make("unarchive-second"),
        threadId: secondThreadId,
      });
      expect((yield* service.getThreadProjection(secondThreadId)).thread.botHomeChat).toBe(true);

      // Disabling the Bot before unarchiving must demote the restored Home Chat instead of
      // stranding an unreachable hidden active thread.
      yield* service.dispatch({
        type: "thread.archive",
        commandId: CommandId.make("archive-second-again"),
        threadId: secondThreadId,
      });
      const settings = yield* ProviderReplayHarness.ReplaySettings;
      const bots = (yield* settings.getSettings).collaboration.bots;
      yield* settings.updateSettings({
        collaboration: {
          bots: {
            ...bots,
            alpha: { ...bots.alpha!, enabled: false },
          },
        },
      });
      yield* service.dispatch({
        type: "thread.unarchive",
        commandId: CommandId.make("unarchive-second-disabled"),
        threadId: secondThreadId,
      });
      expect(
        (yield* service.getThreadProjection(secondThreadId)).thread.botHomeChat,
      ).toBeUndefined();
    }).pipe(Effect.provide(layer));
  }),
);

it.effect(
  "upgrades inherited queued Home Chat work onto a rebound fixed Bot with effort overrides",
  () =>
    Effect.gen(function* () {
      const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const rebound = {
        ...modelSelection,
        model: "gpt-5.5",
        options: [{ id: "reasoningEffort", value: "low" }],
      };
      const effort = [{ id: "reasoningEffort", value: "high" }] as const;
      const oldSelection = { ...modelSelection, options: [...effort] };
      const newSelection = { ...modelSelection, model: "gpt-5.5", options: [...effort] };
      const layer = ProviderReplayHarness.layerWithRegistry(
        { name: "bot-home-rebind" },
        ProviderAdapterRegistry.layerSingle(
          makeCapturingCodexAdapter(turns, { response: "Answer", modelSelection }),
        ),
        {
          runEffectWorker: false,
          settings: {
            botModeEnabled: true,
            collaboration: {
              bots: {
                alpha: fixedBot("alpha"),
              },
            },
          },
        },
      );
      yield* Effect.gen(function* () {
        const service = yield* Orchestrator.OrchestratorV2;
        yield* service.dispatch({ ...create, modelSelection: oldSelection });
        const message = {
          type: "message.dispatch",
          threadId,
          commandId: CommandId.make("start-home"),
          createdBy: "user",
          creationSource: "web",
          messageId: MessageId.make("home-first"),
          text: "Start",
          attachments: [],
          dispatchMode: { type: "start_immediately" },
        } as const;
        yield* service.dispatch(message);
        const first = (yield* service.getThreadProjection(threadId)).runs[0]!;
        yield* service.dispatch({
          ...message,
          commandId: CommandId.make("queue-old"),
          messageId: MessageId.make("home-old"),
          modelSelection: oldSelection,
          dispatchMode: { type: "queue_after_active" },
        });
        yield* service.dispatch({
          ...message,
          commandId: CommandId.make("queue-old-second"),
          messageId: MessageId.make("home-old-second"),
          modelSelection: oldSelection,
          dispatchMode: { type: "queue_after_active" },
        });
        yield* service.dispatch({
          ...message,
          commandId: CommandId.make("queue-edit"),
          messageId: MessageId.make("home-edit"),
          modelSelection: oldSelection,
          dispatchMode: { type: "queue_after_active" },
        });
        let pending = yield* service.getThreadProjection(threadId);
        const [oldQueued, oldQueuedSecond, toEdit] = pending.runs.filter(
          (run) => run.status === "queued",
        );
        expect(toEdit?.modelSelection).toEqual(oldSelection);
        expect(oldQueued?.modelSelection).toEqual(oldSelection);
        expect(oldQueuedSecond?.modelSelection).toEqual(oldSelection);

        const settings = yield* ProviderReplayHarness.ReplaySettings;
        const bots = (yield* settings.getSettings).collaboration.bots;
        yield* settings.updateSettings({
          collaboration: {
            bots: {
              ...bots,
              alpha: { ...bots.alpha!, modelSelection: rebound },
            },
          },
        });

        yield* service.dispatch({
          type: "queued-run.edit",
          commandId: CommandId.make("edit-after-rebind"),
          threadId,
          runId: toEdit!.id,
          text: "Edited",
        });
        pending = yield* service.getThreadProjection(threadId);
        expect(pending.runs.find((run) => run.id === toEdit!.id)?.modelSelection).toEqual(
          newSelection,
        );

        const now = yield* DateTime.now;
        const eventSink = yield* EventSinkV2;
        const completeRun = (run: (typeof pending.runs)[number], id: string) =>
          eventSink.write({
            events: [
              {
                id: EventId.make(id),
                type: "run.updated",
                threadId,
                runId: run.id,
                occurredAt: now,
                payload: { ...run, status: "completed", startedAt: now, completedAt: now },
              },
            ],
          });
        yield* completeRun(first, "complete-first");
        yield* service.dispatch({
          type: "queue.resume",
          commandId: CommandId.make("deliver-old"),
          threadId,
        });
        pending = yield* service.getThreadProjection(threadId);
        const old = pending.runs.find((run) => run.id === oldQueued!.id)!;
        expect(old.status).toBe("starting");
        expect(old.modelSelection).toEqual(newSelection);
        yield* completeRun(old, "complete-old");
        yield* service.dispatch({
          type: "queue.resume",
          commandId: CommandId.make("deliver-old-second"),
          threadId,
        });
        pending = yield* service.getThreadProjection(threadId);
        const oldSecond = pending.runs.find((run) => run.id === oldQueuedSecond!.id)!;
        expect(oldSecond.status).toBe("starting");
        expect(oldSecond.modelSelection).toEqual(newSelection);
        expect(oldSecond.queueHeld).not.toBe(true);
        yield* completeRun(oldSecond, "complete-old-second");
        yield* service.dispatch({
          type: "queue.resume",
          commandId: CommandId.make("deliver-edited"),
          threadId,
        });
        pending = yield* service.getThreadProjection(threadId);
        const edited = pending.runs.find((run) => run.id === toEdit!.id)!;
        expect(edited.status).toBe("starting");
        expect(edited.modelSelection).toEqual(newSelection);
      }).pipe(Effect.provide(layer));
    }),
);

it.effect(
  "upgrades a promoted queued Home Chat steer onto a rebound fixed Bot with effort overrides",
  () =>
    Effect.gen(function* () {
      const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const hold = yield* Deferred.make<void>();
      const effort = [{ id: "reasoningEffort", value: "high" }] as const;
      const oldSelection = { ...modelSelection, options: [...effort] };
      const rebound = {
        ...modelSelection,
        model: "gpt-5.5",
        options: [{ id: "reasoningEffort", value: "low" }],
      };
      const newSelection = { ...modelSelection, model: "gpt-5.5", options: [...effort] };
      const layer = ProviderReplayHarness.layerWithRegistry(
        { name: "bot-home-promote" },
        ProviderAdapterRegistry.layerSingle(
          makeCapturingCodexAdapter(turns, {
            response: "Answer",
            modelSelection,
            holdTurn: Deferred.await(hold),
          }),
        ),
        {
          settings: {
            botModeEnabled: true,
            collaboration: { bots: { alpha: fixedBot("alpha") } },
          },
        },
      );
      yield* Effect.gen(function* () {
        const service = yield* Orchestrator.OrchestratorV2;
        yield* service.dispatch({ ...create, modelSelection: oldSelection });
        yield* service.dispatch({
          type: "message.dispatch",
          threadId,
          commandId: CommandId.make("start-held"),
          createdBy: "user",
          creationSource: "web",
          messageId: MessageId.make("held-first"),
          text: "Work",
          attachments: [],
          dispatchMode: { type: "start_immediately" },
        });
        yield* service.streamStoredEventsFrom({ threadId }).pipe(
          Stream.mapEffect(() => service.getThreadProjection(threadId)),
          Stream.filter((candidate) =>
            candidate.providerTurns.some((turn) => turn.status === "running"),
          ),
          Stream.runHead,
        );
        const first = (yield* service.getThreadProjection(threadId)).runs[0]!;
        yield* service.dispatch({
          type: "message.dispatch",
          threadId,
          commandId: CommandId.make("queue-promoted"),
          createdBy: "user",
          creationSource: "web",
          messageId: MessageId.make("promoted-message"),
          modelSelection: oldSelection,
          text: "Steer it",
          attachments: [],
          dispatchMode: { type: "queue_after_active" },
        });
        const queued = (yield* service.getThreadProjection(threadId)).runs.find(
          (run) => run.status === "queued",
        )!;
        const settings = yield* ProviderReplayHarness.ReplaySettings;
        const bots = (yield* settings.getSettings).collaboration.bots;
        yield* settings.updateSettings({
          collaboration: {
            bots: {
              ...bots,
              alpha: { ...bots.alpha!, modelSelection: rebound },
            },
          },
        });
        yield* service.dispatch({
          type: "queued-message.promote-to-steer",
          commandId: CommandId.make("promote-rebound"),
          threadId,
          queuedRunId: queued.id,
          targetRunId: first.id,
        });
        const projection = yield* service.getThreadProjection(threadId);
        expect(projection.runs.find((run) => run.id === queued.id)?.status).toBe("cancelled");
        expect(projection.thread.modelSelection).toEqual(newSelection);
        yield* Deferred.succeed(hold, undefined);
      }).pipe(Effect.provide(layer));
    }),
);

it.effect("restores Bot memory acknowledgment state when a provider drops a prompt terminal", () =>
  Effect.gen(function* () {
    const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
    let dropPrompt = false;
    const layer = ProviderReplayHarness.layerWithRegistry(
      { name: "bot-home-dropped" },
      ProviderAdapterRegistry.layerSingle(
        makeCapturingCodexAdapter(turns, {
          response: "Answer",
          modelSelection,
          promptDropped: () => dropPrompt,
        }),
      ),
      {
        settings: {
          botModeEnabled: true,
          collaboration: { bots: { alpha: fixedBot("alpha") } },
        },
      },
    );
    yield* Effect.gen(function* () {
      const service = yield* Orchestrator.OrchestratorV2;
      const memory = yield* BotMemoryService.BotMemoryService;
      const waitForRuns = (count: number) =>
        service.streamStoredEventsFrom({ threadId }).pipe(
          Stream.mapEffect(() => service.getThreadProjection(threadId)),
          Stream.filter(
            (candidate) =>
              candidate.runs.length === count &&
              candidate.runs.every((run) => run.status === "completed"),
          ),
          Stream.runHead,
          Effect.flatMap(Effect.fromOption),
        );
      const send = (name: string) =>
        service.dispatch({
          type: "message.dispatch",
          threadId,
          commandId: CommandId.make(`send-${name}`),
          createdBy: "user",
          creationSource: "web",
          messageId: MessageId.make(`message-${name}`),
          text: name,
          attachments: [],
          dispatchMode: { type: "start_immediately" },
        });
      yield* service.dispatch(create);
      yield* send("first");
      yield* waitForRuns(1);
      yield* memory.updateProfileContent({ botId: "alpha", globalMemory: "changed" });
      dropPrompt = true;
      yield* send("dropped");
      yield* waitForRuns(2);
      expect((yield* Ref.get(turns))[1]?.text).toContain("Memory changed: bot_global at ");
      dropPrompt = false;
      yield* send("retry");
      yield* waitForRuns(3);
      expect((yield* Ref.get(turns))[2]?.text).toContain("Memory changed: bot_global at ");
    }).pipe(Effect.provide(layer));
  }),
);

it.effect("merges compatible requested effort options onto an auto Bot's chosen model", () =>
  Effect.gen(function* () {
    const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
    const autoModel = "auto-model";
    const autoSelection = { ...modelSelection, model: autoModel };
    const layer = ProviderReplayHarness.layerWithRegistry(
      { name: "bot-home-auto-options" },
      ProviderAdapterRegistry.layerSingle(
        makeCapturingCodexAdapter(turns, { response: "Answer", modelSelection: autoSelection }),
      ),
      {
        runEffectWorker: false,
        settings: {
          botModeEnabled: true,
          collaboration: {
            bots: {
              alpha: {
                ...fixedBot("alpha"),
                modelBinding: "auto" as const,
                modelSelection: autoSelection,
              },
            },
          },
        },
      },
    ).pipe(
      Layer.provide(
        Layer.effect(
          ProviderRegistry.ProviderRegistry,
          Effect.map(ProviderRegistry.ProviderRegistry, (registry) => ({
            ...registry,
            getProviders: Effect.succeed([
              {
                instanceId: modelSelection.instanceId,
                driver: ProviderDriverKind.make("codex"),
                enabled: true,
                installed: true,
                status: "ready",
                version: "test",
                auth: { status: "authenticated" },
                checkedAt: "2026-01-01T00:00:00Z",
                models: [
                  {
                    slug: autoModel,
                    name: autoModel,
                    isCustom: false,
                    capabilities: {
                      optionDescriptors: [
                        {
                          id: "reasoningEffort",
                          label: "Reasoning",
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
      yield* service.dispatch({
        ...create,
        modelSelection: {
          ...modelSelection,
          model: "requested-old",
          options: [
            { id: "reasoningEffort", value: "high" },
            { id: "speed", value: "fast" },
          ],
        },
      });
      expect((yield* service.getThreadProjection(threadId)).thread.modelSelection).toEqual({
        ...autoSelection,
        options: [{ id: "reasoningEffort", value: "high" }],
      });
    }).pipe(Effect.provide(layer));
  }),
);
