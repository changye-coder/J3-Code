import { OrchestratorMcpFailure, type OrchestratorMcpModelProfileStatEntry, type OrchestratorMcpModelProfileStatsInput, type OrchestratorMcpModelProfileStatsResult, type OrchestratorMcpUpdateModelProfilesInput, type OrchestratorMcpUpdateModelProfilesResult } from "@t3tools/contracts/orchestratorMcp";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { CollaborationModelProfile, CollaborationModelProfileKey } from "@t3tools/contracts/settings";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerSettings from "../serverSettings.ts";

const DEFAULT_STATS_WINDOW_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1_000;
const MAX_STATS_ROWS = 10_000;
const MAX_IDEMPOTENCY_ENTRIES = 256;

interface RunStatRow {
  readonly status: string;
  readonly requested_at: string;
  readonly completed_at: string | null;
  readonly provider_instance_id: string | null;
  readonly model: string | null;
  readonly work_started_at: string | null;
  readonly started_at: string | null;
  readonly payload_requested_at: string | null;
  readonly payload_completed_at: string | null;
}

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

function decodeProviderInstanceId(
  value: string | null | undefined,
): ProviderInstanceId | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? ProviderInstanceId.make(trimmed) : undefined;
}

function aggregateRunStats(
  rows: ReadonlyArray<RunStatRow>,
): ReadonlyArray<OrchestratorMcpModelProfileStatEntry> {
  const buckets = new Map<string, StatAccumulator>();

  for (const row of rows) {
    const model = typeof row.model === "string" ? row.model.trim() : "";
    if (!model) continue;

    const providerInstanceId = decodeProviderInstanceId(row.provider_instance_id);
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
      parseTimestampMs(row.work_started_at) ??
      parseTimestampMs(row.started_at) ??
      parseTimestampMs(row.payload_requested_at) ??
      parseTimestampMs(row.requested_at);
    const completedMs =
      parseTimestampMs(row.payload_completed_at) ?? parseTimestampMs(row.completed_at);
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
  const updateLock = Semaphore.makeUnsafe(1);
  const completedRequests = new Map<string, OrchestratorMcpUpdateModelProfilesResult>();

  const getModelProfileStats = Effect.fn("ModelProfileService.getModelProfileStats")(function* (
    input: OrchestratorMcpModelProfileStatsInput,
  ) {
    const windowDays = input.days ?? DEFAULT_STATS_WINDOW_DAYS;
    const nowMs = yield* Clock.currentTimeMillis;
    const cutoffIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs - windowDays * DAY_MS));
    const trimmedModel = input.model?.trim();
    const normalizedFilter =
      trimmedModel !== undefined && trimmedModel.length > 0
        ? trimmedModel.toLowerCase()
        : undefined;

    const rows = yield* (
      normalizedFilter !== undefined
        ? sql<RunStatRow>`
            SELECT
              status,
              requested_at,
              completed_at,
              json_extract(payload_json, '$.providerInstanceId') AS provider_instance_id,
              json_extract(payload_json, '$.modelSelection.model') AS model,
              json_extract(payload_json, '$.workStartedAt') AS work_started_at,
              json_extract(payload_json, '$.startedAt') AS started_at,
              json_extract(payload_json, '$.requestedAt') AS payload_requested_at,
              json_extract(payload_json, '$.completedAt') AS payload_completed_at
            FROM orchestration_v2_projection_runs
            WHERE requested_at >= ${cutoffIso}
              AND json_valid(payload_json) = 1
              AND LOWER(TRIM(COALESCE(json_extract(payload_json, '$.modelSelection.model'), ''))) = ${normalizedFilter}
            ORDER BY requested_at DESC
            LIMIT ${MAX_STATS_ROWS}
          `
        : sql<RunStatRow>`
            SELECT
              status,
              requested_at,
              completed_at,
              json_extract(payload_json, '$.providerInstanceId') AS provider_instance_id,
              json_extract(payload_json, '$.modelSelection.model') AS model,
              json_extract(payload_json, '$.workStartedAt') AS work_started_at,
              json_extract(payload_json, '$.startedAt') AS started_at,
              json_extract(payload_json, '$.requestedAt') AS payload_requested_at,
              json_extract(payload_json, '$.completedAt') AS payload_completed_at
            FROM orchestration_v2_projection_runs
            WHERE requested_at >= ${cutoffIso}
              AND json_valid(payload_json) = 1
            ORDER BY requested_at DESC
            LIMIT ${MAX_STATS_ROWS}
          `
    ).pipe(Effect.mapError(() => unavailable("Failed to read model profile run statistics.")));

    return {
      windowDays,
      entries: aggregateRunStats(rows),
    };
  });

  const updateModelProfiles = Effect.fn("ModelProfileService.updateModelProfiles")(function* (
    input: OrchestratorMcpUpdateModelProfilesInput,
  ) {
    return yield* updateLock.withPermits(1)(
      Effect.gen(function* () {
        if (input.clientRequestId !== undefined) {
          const cached = completedRequests.get(input.clientRequestId);
          if (cached !== undefined) return cached;
        }
        const current = yield* serverSettings.getSettings.pipe(
          Effect.mapError(() => unavailable("Failed to read collaboration model profiles.")),
        );
        const existingProfiles = current.collaboration.modelProfiles;
        const nowMs = yield* Clock.currentTimeMillis;
        const nowIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
        const updatedKeys: Array<CollaborationModelProfileKey> = [];
        const removedKeys: Array<CollaborationModelProfileKey> = [];
        const patch: Record<CollaborationModelProfileKey, CollaborationModelProfile | null> =
          Object.create(null);

        for (const [rawKey, value] of Object.entries(input.profiles)) {
          const key = rawKey as CollaborationModelProfileKey;
          if (value === null) {
            if (Object.hasOwn(existingProfiles, key)) {
              removedKeys.push(key);
            }
            patch[key] = null;
          } else {
            updatedKeys.push(key);
            const { avoidFor, ...profile } = value;
            patch[key] = {
              ...profile,
              ...(avoidFor && avoidFor.length > 0 ? { avoidFor } : {}),
              updatedAt: value.updatedAt ?? nowIso,
            };
          }
        }

        const saved = yield* serverSettings
          .updateSettings({ collaboration: { modelProfiles: patch } })
          .pipe(
            Effect.mapError(() => unavailable("Failed to update collaboration model profiles.")),
          );

        const result: OrchestratorMcpUpdateModelProfilesResult = {
          updatedKeys,
          removedKeys,
          totalProfiles: Object.keys(saved.collaboration.modelProfiles).length,
        };
        if (input.clientRequestId !== undefined) {
          if (completedRequests.size >= MAX_IDEMPOTENCY_ENTRIES) {
            const oldestKey = completedRequests.keys().next().value;
            if (oldestKey !== undefined) completedRequests.delete(oldestKey);
          }
          completedRequests.set(input.clientRequestId, result);
        }
        return result;
      }),
    );
  });

  return ModelProfileService.of({
    getModelProfileStats,
    updateModelProfiles,
  });
});

export const layer = Layer.effect(ModelProfileService, make);
