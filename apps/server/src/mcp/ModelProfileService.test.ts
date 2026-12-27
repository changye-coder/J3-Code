import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { CollaborationModelProfileKey } from "@t3tools/contracts/settings";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as McpToolExposure from "./McpToolExposure.ts";
import * as ModelProfileService from "./ModelProfileService.ts";
import { OrchestratorToolkit } from "./toolkits/orchestrator/tools.ts";

const makeSettingsLayer = () => ServerSettings.layerTest({});

const makeServiceLayer = () =>
  ModelProfileService.layer.pipe(
    Layer.provideMerge(SqlitePersistence.layerMemory),
    Layer.provideMerge(makeSettingsLayer()),
  );

const NOW_ISO = "2026-12-13T12:00:00.000Z";
const NOW_MS = Date.parse(NOW_ISO);

describe("ModelProfileService", () => {
  it.effect("returns empty entries on an empty database", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW_MS);
      const service = yield* ModelProfileService.ModelProfileService;
      const result = yield* service.getModelProfileStats({});
      assert.equal(result.windowDays, 30);
      assert.deepStrictEqual(result.entries, []);
    }).pipe(Effect.provide(makeServiceLayer())),
  );

  it.effect("aggregates runs by model and provider instance and respects model filter", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW_MS);
      const sql = yield* SqlClient.SqlClient;
      const service = yield* ModelProfileService.ModelProfileService;

      const insertRun = (input: {
        readonly runId: string;
        readonly ordinal: number;
        readonly providerInstanceId: string;
        readonly model: string;
        readonly status: string;
        readonly requestedAt: string;
        readonly startedAt: string;
        readonly completedAt: string | null;
      }) =>
        sql`
          INSERT INTO orchestration_v2_projection_runs (
            run_id, thread_id, ordinal, provider, provider_thread_id, status, requested_at, completed_at, payload_json
          ) VALUES (
            ${input.runId},
            ${"thread-1"},
            ${input.ordinal},
            ${"codex"},
            ${null},
            ${input.status},
            ${input.requestedAt},
            ${input.completedAt},
            ${JSON.stringify({
              providerInstanceId: input.providerInstanceId,
              modelSelection: { model: input.model },
              requestedAt: input.requestedAt,
              startedAt: input.startedAt,
              completedAt: input.completedAt,
            })}
          )
        `;

      yield* insertRun({
        runId: "r1",
        ordinal: 1,
        providerInstanceId: "codex-a",
        model: "gpt-5.4",
        status: "completed",
        requestedAt: "2026-12-10T10:00:00.000Z",
        startedAt: "2026-12-10T10:00:00.000Z",
        completedAt: "2026-12-10T10:00:10.000Z",
      });
      yield* insertRun({
        runId: "r2",
        ordinal: 2,
        providerInstanceId: "codex-a",
        model: "gpt-5.4",
        status: "failed",
        requestedAt: "2026-12-11T10:00:00.000Z",
        startedAt: "2026-12-11T10:00:00.000Z",
        completedAt: "2026-12-11T10:00:20.000Z",
      });
      yield* insertRun({
        runId: "r3",
        ordinal: 3,
        providerInstanceId: "claude-a",
        model: "claude-sonnet-4",
        status: "interrupted",
        requestedAt: "2026-12-12T10:00:00.000Z",
        startedAt: "2026-12-12T10:00:00.000Z",
        completedAt: "2026-12-12T10:00:05.000Z",
      });
      // Outside 7-day window, inside 30-day window
      yield* insertRun({
        runId: "r4",
        ordinal: 4,
        providerInstanceId: "codex-a",
        model: "gpt-5.4",
        status: "completed",
        requestedAt: "2026-11-25T10:00:00.000Z",
        startedAt: "2026-11-25T10:00:00.000Z",
        completedAt: "2026-11-25T10:00:30.000Z",
      });

      const all = yield* service.getModelProfileStats({ days: 7 });
      assert.equal(all.windowDays, 7);
      assert.deepStrictEqual(all.entries, [
        {
          model: "gpt-5.4",
          providerInstanceId: ProviderInstanceId.make("codex-a"),
          runs: 2,
          completed: 1,
          failed: 1,
          interrupted: 0,
          avgDurationMs: 15_000,
        },
        {
          model: "claude-sonnet-4",
          providerInstanceId: ProviderInstanceId.make("claude-a"),
          runs: 1,
          completed: 0,
          failed: 0,
          interrupted: 1,
          avgDurationMs: 5_000,
        },
      ]);

      const filtered = yield* service.getModelProfileStats({ days: 30, model: "gpt-5.4" });
      assert.equal(filtered.entries.length, 1);
      assert.equal(filtered.entries[0]?.runs, 3);
      assert.equal(filtered.entries[0]?.completed, 2);
      assert.equal(filtered.entries[0]?.avgDurationMs, 20_000);
    }).pipe(Effect.provide(makeServiceLayer())),
  );

  it.effect("upserts profiles with auto updatedAt and deletes keys set to null", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW_MS);
      const service = yield* ModelProfileService.ModelProfileService;
      const settings = yield* ServerSettings.ServerSettingsService;

      const added = yield* service.updateModelProfiles({
        profiles: {
          [CollaborationModelProfileKey.make("gpt-5.4")]: {
            tier: "frontier",
            costTier: "high",
            strengths: ["architecture", "debugging"],
            avoidFor: ["routine formatting"],
            recommendedEffort: { standard: "high" },
            note: "Primary complex planner",
          },
          [CollaborationModelProfileKey.make("codex-a:gpt-5.4")]: {
            tier: "balanced",
            costTier: "medium",
            strengths: ["editing"],
            avoidFor: [],
          },
        },
      });
      assert.deepStrictEqual(added.updatedKeys, ["gpt-5.4", "codex-a:gpt-5.4"]);
      assert.deepStrictEqual(added.removedKeys, []);
      assert.equal(added.totalProfiles, 2);

      const savedAfterAdd = yield* settings.getSettings;
      assert.equal(savedAfterAdd.collaboration.modelProfiles["gpt-5.4"]?.updatedAt, NOW_ISO);
      assert.deepEqual(savedAfterAdd.collaboration.modelProfiles["gpt-5.4"]?.avoidFor, [
        "routine formatting",
      ]);
      assert.isUndefined(savedAfterAdd.collaboration.modelProfiles["codex-a:gpt-5.4"]?.avoidFor);

      const removed = yield* service.updateModelProfiles({
        profiles: {
          [CollaborationModelProfileKey.make("codex-a:gpt-5.4")]: null,
          [CollaborationModelProfileKey.make("does-not-exist")]: null,
        },
      });
      assert.deepStrictEqual(removed.updatedKeys, []);
      assert.deepStrictEqual(removed.removedKeys, ["codex-a:gpt-5.4"]);
      assert.equal(removed.totalProfiles, 1);

      const savedAfterRemove = yield* settings.getSettings;
      assert.isUndefined(savedAfterRemove.collaboration.modelProfiles["codex-a:gpt-5.4"]);
      assert.isDefined(savedAfterRemove.collaboration.modelProfiles["gpt-5.4"]);

      const idempotentFirst = yield* service.updateModelProfiles({
        clientRequestId: "profile-sync-1",
        profiles: {
          [CollaborationModelProfileKey.make("gpt-5.4")]: {
            tier: "balanced",
            costTier: "medium",
            strengths: ["fast"],
          },
        },
      });
      yield* service.updateModelProfiles({
        profiles: {
          [CollaborationModelProfileKey.make("gpt-5.4")]: {
            tier: "frontier",
            costTier: "high",
            strengths: ["architecture"],
          },
        },
      });
      const idempotentRetry = yield* service.updateModelProfiles({
        clientRequestId: "profile-sync-1",
        profiles: {
          [CollaborationModelProfileKey.make("gpt-5.4")]: {
            tier: "balanced",
            costTier: "medium",
            strengths: ["fast"],
          },
        },
      });
      assert.deepStrictEqual(idempotentRetry, idempotentFirst);
      const savedAfterRetry = yield* settings.getSettings;
      assert.equal(savedAfterRetry.collaboration.modelProfiles["gpt-5.4"]?.tier, "frontier");
    }).pipe(Effect.provide(makeServiceLayer())),
  );

  it.effect("registers model profile tools as deferred and searchable via tool_search", () =>
    Effect.gen(function* () {
      const tools = Object.values(OrchestratorToolkit.tools).map((tool) => ({
        name: tool.name,
        description: tool.description ?? "",
        inputSchema: {},
      }));
      const exposure = McpToolExposure.make(
        () => tools,
        () => Effect.void,
      );

      assert.equal(exposure.isListed("s1", "t3_model_profile_stats"), false);
      assert.equal(exposure.isListed("s1", "t3_model_profiles_update"), false);
      assert.equal(exposure.isListed("s1", "t3_model_profile_stats", "deferred-proxy"), false);
      assert.equal(exposure.isListed("s1", "t3_model_profiles_update", "deferred-proxy"), false);

      const found = yield* exposure.search("s1", "model profile", { mode: "deferred-proxy" });
      const names = found.tools.map((t) => t.name);
      assert.include(names, "t3_model_profile_stats");
      assert.include(names, "t3_model_profiles_update");
    }),
  );
});
