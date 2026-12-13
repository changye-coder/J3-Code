import {
  type CollaborationModelProfile,
  type CollaborationModelProfileKey,
  OrchestratorMcpFailure,
  type OrchestratorMcpModelProfileStatEntry,
  type OrchestratorMcpModelProfileStatsInput,
  type OrchestratorMcpModelProfileStatsResult,
  type OrchestratorMcpUpdateModelProfilesInput,
  type OrchestratorMcpUpdateModelProfilesResult,
  ProviderInstanceId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerSettings from "../serverSettings.ts";

const DEFAULT_STATS_WINDOW_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1_000;

interface RunStatRow {
  readonly status: string;
  readonly requested_at: string;
  readonly completed_at: string | null;
  readonly payload_json: string;
}

const RunStatPayload = Schema.Struct({
  providerInstanceId: Schema.optional(Schema.String),
  modelSelection: Schema.optional(
    Schema.Struct({
      model: Schema.optional(Schema.String),
    }),
  ),
  workStartedAt: Schema.optional(Schema.NullOr(Schema.String)),
  startedAt: Schema.optional(Schema.NullOr(Schema.String)),
  requestedAt: Schema.optional(Schema.NullOr(Schema.String)),
  completedAt: Schema.optional(Schema.NullOr(Schema.String)),
});
const decodeRunStatPayload = Schema.decodeUnknownOption(Schema.fromJsonString(RunStatPayload));

interface StatAccumulator {
  readonly model: string;
  readonly providerInstanceId?: ProviderInstanceId;
  runs: number;
  completed: number;
  failed: number;
  interrupted: number;
  durationTotalMs: number;
  durationCount: number;
}

function parseTimestampMs(value: string | null | undefined): number | null {
  if (typeof value !== "string" || value.length === 0) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function decodeProviderInstanceId(value: string | undefined): ProviderInstanceId | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? ProviderInstanceId.make(trimmed) : undefined;
}

function aggregateRunStats(
  rows: ReadonlyArray<RunStatRow>,
  modelFilter: string | undefined,
): ReadonlyArray<OrchestratorMcpModelProfileStatEntry> {
  const normalizedFilter = modelFilter?.trim().toLowerCase();
  const buckets = new Map<string, StatAccumulator>();

  for (const row of rows) {
    const decoded = decodeRunStatPayload(row.payload_json);
    if (decoded._tag === "None") continue;
    const payload = decoded.value;
    const model = payload.modelSelection?.model?.trim();
    if (!model) continue;
    if (normalizedFilter !== undefined && model.toLowerCase() !== normalizedFilter) continue;

    const providerInstanceId = decodeProviderInstanceId(payload.providerInstanceId);
    const key = `${providerInstanceId ?? ""}\0${model}`;
    let bucket = buckets.get(key);
    if (bucket === undefined) {
      bucket = {
        model,
        ...(providerInstanceId !== undefined ? { providerInstanceId } : {}),
        runs: 0,
        completed: 0,
        failed: 0,
        interrupted: 0,
        durationTotalMs: 0,
        durationCount: 0,
      };
      buckets.set(key, bucket);
    }

    bucket.runs += 1;
    if (row.status === "completed") bucket.completed += 1;
    else if (row.status === "failed") bucket.failed += 1;
    else if (row.status === "interrupted") bucket.interrupted += 1;

    const startMs =
      parseTimestampMs(payload.workStartedAt) ??
      parseTimestampMs(payload.startedAt) ??
      parseTimestampMs(payload.requestedAt) ??
      parseTimestampMs(row.requested_at);
    const completedMs = parseTimestampMs(payload.completedAt) ?? parseTimestampMs(row.completed_at);
    if (startMs !== null && completedMs !== null && completedMs >= startMs) {
      bucket.durationTotalMs += completedMs - startMs;
      bucket.durationCount += 1;
    }
  }

  return [...buckets.values()]
    .map((bucket): OrchestratorMcpModelProfileStatEntry => ({
      model: bucket.model,
      ...(bucket.providerInstanceId !== undefined
        ? { providerInstanceId: bucket.providerInstanceId }
        : {}),
      runs: bucket.runs,
      completed: bucket.completed,
      failed: bucket.failed,
      interrupted: bucket.interrupted,
      avgDurationMs:
        bucket.durationCount > 0 ? Math.round(bucket.durationTotalMs / bucket.durationCount) : 0,
    }))
    .sort(
      (left, right) =>
        right.runs - left.runs ||
        left.model.localeCompare(right.model) ||
        (left.providerInstanceId ?? "").localeCompare(right.providerInstanceId ?? ""),
    );
}

const unavailable = (message: string) =>
  new OrchestratorMcpFailure({ code: "orchestration_error", message });

export class ModelProfileService extends Context.Service<
  ModelProfileService,
  {
    readonly getModelProfileStats: (
      input: OrchestratorMcpModelProfileStatsInput,
    ) => Effect.Effect<OrchestratorMcpModelProfileStatsResult, OrchestratorMcpFailure>;
    readonly updateModelProfiles: (
      input: OrchestratorMcpUpdateModelProfilesInput,
    ) => Effect.Effect<OrchestratorMcpUpdateModelProfilesResult, OrchestratorMcpFailure>;
  }
>()("t3/mcp/ModelProfileService") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const serverSettings = yield* ServerSettings.ServerSettingsService;

  const getModelProfileStats = Effect.fn("ModelProfileService.getModelProfileStats")(function* (
    input: OrchestratorMcpModelProfileStatsInput,
  ) {
    const windowDays = input.days ?? DEFAULT_STATS_WINDOW_DAYS;
    const nowMs = yield* Clock.currentTimeMillis;
    const cutoffIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs - windowDays * DAY_MS));

    const rows = yield* sql<RunStatRow>`
        SELECT status, requested_at, completed_at, payload_json
        FROM orchestration_v2_projection_runs
        WHERE requested_at >= ${cutoffIso}
      `.pipe(Effect.mapError(() => unavailable("Failed to read model profile run statistics.")));

    return {
      windowDays,
      entries: aggregateRunStats(rows, input.model),
    };
  });

  const updateModelProfiles = Effect.fn("ModelProfileService.updateModelProfiles")(function* (
    input: OrchestratorMcpUpdateModelProfilesInput,
  ) {
    const current = yield* serverSettings.getSettings.pipe(
      Effect.mapError(() => unavailable("Failed to read collaboration model profiles.")),
    );
    const existingProfiles = current.collaboration.modelProfiles;
    const nowMs = yield* Clock.currentTimeMillis;
    const nowIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
    const updatedKeys: Array<CollaborationModelProfileKey> = [];
    const removedKeys: Array<CollaborationModelProfileKey> = [];
    const patch: Record<CollaborationModelProfileKey, CollaborationModelProfile | null> = {};

    for (const [rawKey, value] of Object.entries(input.profiles)) {
      const key = rawKey as CollaborationModelProfileKey;
      if (value === null) {
        if (Object.hasOwn(existingProfiles, key)) {
          removedKeys.push(key);
        }
        patch[key] = null;
      } else {
        updatedKeys.push(key);
        patch[key] = {
          ...value,
          updatedAt: value.updatedAt ?? nowIso,
        };
      }
    }

    const saved = yield* serverSettings
      .updateSettings({ collaboration: { modelProfiles: patch } })
      .pipe(Effect.mapError(() => unavailable("Failed to update collaboration model profiles.")));

    return {
      updatedKeys,
      removedKeys,
      totalProfiles: Object.keys(saved.collaboration.modelProfiles).length,
    };
  });

  return ModelProfileService.of({
    getModelProfileStats,
    updateModelProfiles,
  });
});

export const layer = Layer.effect(ModelProfileService, make);
