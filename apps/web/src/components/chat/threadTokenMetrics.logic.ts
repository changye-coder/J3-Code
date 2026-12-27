import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import type { ProviderThreadId, ProviderTurnId } from "@t3tools/contracts/baseSchemas";
import { isDeliveredProviderTurn, type OrchestrationV2ProviderTurn, type OrchestrationV2ThreadProjection, type OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";

const CJK_CHAR_RE =
  /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/u;
const WHITESPACE_CHAR_RE = /\s/u;

const SLIDING_WINDOW_MS = 2_500;
const MIN_WINDOW_SPAN_MS = 400;
const EMA_TIME_CONSTANT_MS = 800;
const GENERATION_GAP_CAP_MS = 2_500;
const STALE_LIVE_MS = 2_000;
const MIN_PEAK_DURATION_MS = 1_000;
const MIN_LIVE_PEAK_TOKENS = 16;
const MIN_EXACT_PEAK_TOKENS = 8;
const MIN_AVG_DURATION_MS = 250;
const MIN_HIDDEN_OUTPUT_GUARD_TOKENS = 32;
const MAX_VISIBLE_OUTPUT_RATIO = 2.4;
const MAX_REASONING_FLUSH_TOK_PER_SEC = 600;
const MAX_TOOL_PREFILL_DEDUCTED_TOK_PER_SEC = 500;
const MAX_TOOL_PREFILL_MULTIPLIER = 3;
const MAX_REASONABLE_TTFT_MS = 10 * 60_000;
const SPARKLINE_SAMPLE_INTERVAL_MS = 250;
const MAX_SPARKLINE_POINTS = 24;
const MAX_TRACKED_THREADS = 16;

interface DeltaSample {
  readonly atMs: number;
  readonly tokens: number;
}

interface TurnLiveState {
  estimatedTokens: number;
  activeGenerationMs: number;
  lastDeltaAtMs: number | null;
  burstStartMs: number | null;
  burstTokens: number;
  firstDeltaAtMs: number | null;
  ttftMs: number | null;
  emaTokPerSec: number | null;
  emaUpdatedAtMs: number | null;
  /**
   * True only when this turn has been continuously observed from before its first output token.
   * Mid-turn attach or detachment gaps mark this false so partial live duration is never paired
   * with authoritative whole-turn outputTokens or reported as live client TTFT.
   */
  observedFromStart: boolean;
}

interface CompletedTurnActiveMsCacheEntry {
  readonly itemCount: number;
  readonly maxUpdatedAtMs: number;
  readonly startedAtMs: number | null;
  readonly completedAtMs: number | null;
  readonly durationParts: TurnDurationParts;
}

interface TurnDurationParts {
  readonly mergedStreamableMs: number;
  readonly mergedReasoningMs: number;
  readonly wallModelMs: number | null;
  readonly hasNonGenerationWork: boolean;
  readonly earliestModelOutputType: OrchestrationV2TurnItem["type"] | null;
  readonly visibleAnswerTokensEst: number;
  readonly serverTtftMs: number | null;
  readonly trailingOverheadMs: number;
}

export type ThreadTokenMetricsPhase = "prefill" | "streaming" | "tool" | "idle";

export interface LatestTurnTokenMetrics {
  readonly tokPerSec: number | null;
  readonly isExact: boolean;
  readonly outputTokens: number | null;
  readonly outputIsExact: boolean;
  readonly activeMs: number;
  readonly ttftMs: number | null;
}

interface TurnSummaryCache {
  readonly turns: ReadonlyArray<OrchestrationV2ProviderTurn>;
  readonly runningTurn: OrchestrationV2ProviderTurn | null;
  readonly hasRunningToolItem: boolean;
  readonly exactOutputSum: number;
  readonly exactDurationMsSum: number;
  readonly hasAnyCompleteExactOutput: boolean;
  readonly totalCompleteExactOutputTokens: number;
  readonly maxHistoricalTurnRate: number | null;
  readonly uncalibratedEstOutputSum: number;
  readonly uncalibratedEstDurationMsSum: number;
  readonly measuredTurnCount: number;
  readonly latestTurn: LatestTurnTokenMetrics | null;
  readonly latestTtftMs: number | null;
  readonly cache: CacheHitMetrics | EstimatedCacheHitMetrics | null;
}

interface ThreadMetricsState {
  readonly itemCharCounts: Map<string, number>;
  readonly turnStates: Map<ProviderTurnId, TurnLiveState>;
  readonly completedTurnActiveMs: Map<ProviderTurnId, CompletedTurnActiveMsCacheEntry>;
  readonly windowSamples: DeltaSample[];
  readonly sparkline: number[];
  lastSparklineSampleAtMs: number;
  peakLiveTokPerSec: number | null;
  activeTurnId: ProviderTurnId | null;
  activeProviderThreadId: ProviderThreadId | null;
  initialized: boolean;
  detachedAtMs: number | null;
  lastProjection: OrchestrationV2ThreadProjection | null;
  lastTurnSummary: TurnSummaryCache | null;
}

export interface CacheHitMetrics {
  readonly isExact: true;
  /** Cache hit ratio (0..1) for the most recent settled turn with complete cache counters. */
  readonly latestHitRate: number;
  readonly latestCachedTokens: number;
  readonly latestInputTokens: number;
  /** Cumulative cache hit ratio (0..1) across settled turns of the active provider thread. */
  readonly sessionHitRate: number;
  readonly sessionCachedTokens: number;
  readonly sessionInputTokens: number;
  readonly turnCount: number;
}

interface EstimatedCacheHitMetrics {
  readonly isExact: false;
  readonly source: "partial" | "snapshot";
  readonly latestHitRate: number;
  readonly latestCachedTokens: number;
  readonly latestInputTokens: number;
}

/** Context snapshots describe the latest call, never session-cumulative cache usage. */
export function resolveCacheHitMetrics(
  settled: CacheHitMetrics | EstimatedCacheHitMetrics | null,
  usage: Pick<ContextWindowSnapshot, "inputTokens" | "cachedInputTokens"> | null,
  preferLiveUsage = false,
): CacheHitMetrics | EstimatedCacheHitMetrics | null {
  if (settled?.isExact) return settled;
  if (settled !== null && !preferLiveUsage) return settled;
  const inputTokens = usage?.inputTokens;
  const cachedInputTokens = usage?.cachedInputTokens;
  if (
    inputTokens == null ||
    !Number.isFinite(inputTokens) ||
    inputTokens <= 0 ||
    cachedInputTokens == null ||
    !Number.isFinite(cachedInputTokens) ||
    cachedInputTokens < 0
  ) {
    return settled;
  }
  const cachedTokens = Math.min(cachedInputTokens, inputTokens);
  return {
    isExact: false,
    source: "snapshot",
    latestHitRate: cachedTokens / inputTokens,
    latestCachedTokens: cachedTokens,
    latestInputTokens: inputTokens,
  };
}

/**
 * Returns true only when `usage` belongs to the currently active turn rather than a historical
 * snapshot left over from a prior turn before the active turn has reported usage.
 */
export function isLiveUsageForActiveTurn(
  metrics: Pick<
    ThreadTokenMetricsSnapshot,
    "phase" | "runningTurnHasTokenUsage" | "runningTurnStartedAtMs"
  > | null,
  usage: Pick<ContextWindowSnapshot, "updatedAt"> | null,
): boolean {
  if (metrics === null || metrics.phase === "idle" || usage === null) return false;
  if (metrics.runningTurnHasTokenUsage) return true;
  if (metrics.runningTurnStartedAtMs === null) return false;
  const usageUpdatedAtMs = Date.parse(usage.updatedAt);
  return Number.isFinite(usageUpdatedAtMs) && usageUpdatedAtMs >= metrics.runningTurnStartedAtMs;
}

export interface ThreadTokenMetricsSnapshot {
  readonly phase: ThreadTokenMetricsPhase;
  readonly isStreaming: boolean;
  /** True when the active running turn has reported its own per-call tokenUsage snapshot. */
  readonly runningTurnHasTokenUsage: boolean;
  /** Epoch ms when the active running turn started, if known. */
  readonly runningTurnStartedAtMs: number | null;
  /** EMA-smoothed live output tok/s while actively generating; null when idle or waiting on tools. */
  readonly currentTokPerSec: number | null;
  /** Metrics for the active or most recently measured turn (primary display). */
  readonly latestTurn: LatestTurnTokenMetrics | null;
  /** Session-wide average output tok/s across measured turns on the active provider thread. */
  readonly averageTokPerSec: number | null;
  readonly averageIsExact: boolean;
  /** Peak output tok/s observed in smoothed live windows (or max per-turn exact rate if historical). */
  readonly peakTokPerSec: number | null;
  readonly peakIsExact: boolean;
  /** Recent smoothed live tok/s readings for the current/latest turn sparkline. */
  readonly sparkline: ReadonlyArray<number>;
  readonly totalOutputTokens: number | null;
  readonly totalOutputIsExact: boolean;
  readonly activeGenerationMs: number;
  readonly turnCount: number;
  readonly ttftMs: number | null;
  readonly cache: CacheHitMetrics | EstimatedCacheHitMetrics | null;
}

/**
 * Estimates output tokens for a streamed text delta across mixed CJK, Latin, and code.
 * Used only for live mid-turn throughput and uncalibrated turns without complete provider counters.
 */
export function estimateTextTokens(text: string): number {
  if (text.length === 0) return 0;
  let tokens = 0;
  for (const ch of text) {
    if (CJK_CHAR_RE.test(ch)) {
      tokens += 0.65;
    } else if (WHITESPACE_CHAR_RE.test(ch)) {
      tokens += 0.08;
    } else {
      tokens += 0.28;
    }
  }
  return tokens;
}

function activeProviderThreadIdOf(
  projection: Pick<OrchestrationV2ThreadProjection, "providerThreads"> & {
    readonly thread?: Pick<OrchestrationV2ThreadProjection["thread"], "activeProviderThreadId">;
  },
): ProviderThreadId | null {
  const threadActive = projection.thread?.activeProviderThreadId ?? null;
  if (threadActive !== null) {
    return threadActive;
  }
  for (let index = projection.providerThreads.length - 1; index >= 0; index -= 1) {
    const candidate = projection.providerThreads[index];
    if (candidate && candidate.status === "active") {
      return candidate.id;
    }
  }
  const latest = projection.providerThreads[projection.providerThreads.length - 1];
  return latest?.id ?? null;
}

export function latestRelevantProviderTurn(
  projection: Pick<OrchestrationV2ThreadProjection, "providerTurns" | "providerThreads"> & {
    readonly thread?: Pick<OrchestrationV2ThreadProjection["thread"], "activeProviderThreadId">;
  },
): OrchestrationV2ProviderTurn | undefined {
  const activeThreadId = activeProviderThreadIdOf(projection);
  for (let index = projection.providerTurns.length - 1; index >= 0; index -= 1) {
    const turn = projection.providerTurns[index];
    if (turn === undefined) continue;
    if (!isDeliveredProviderTurn(turn)) continue;
    if (turn.turnTokenUsage?.localCommand === true) continue;
    if (activeThreadId !== null && turn.providerThreadId !== activeThreadId) continue;
    return turn;
  }
  return undefined;
}

function relevantProviderTurns(
  projection: Pick<OrchestrationV2ThreadProjection, "providerTurns" | "providerThreads"> & {
    readonly thread?: Pick<OrchestrationV2ThreadProjection["thread"], "activeProviderThreadId">;
  },
): ReadonlyArray<OrchestrationV2ProviderTurn> {
  const activeThreadId = activeProviderThreadIdOf(projection);
  return projection.providerTurns.filter((turn) => {
    if (!isDeliveredProviderTurn(turn)) return false;
    if (turn.turnTokenUsage?.localCommand === true) return false;
    if (activeThreadId !== null && turn.providerThreadId !== activeThreadId) return false;
    return true;
  });
}

/**
 * Extracts authoritative whole-turn cache counters only from settled turns with complete
 * `turnTokenUsage`. Never falls back to per-call `tokenUsage` context snapshots, which only
 * reflect a single model call within a multi-step tool turn.
 */
function extractCompleteTurnCacheCounters(
  turn: OrchestrationV2ProviderTurn,
): { readonly inputTokens: number; readonly cachedInputTokens: number } | null {
  if (turn.status === "running") return null;
  const perTurn = turn.turnTokenUsage;
  if (
    perTurn !== undefined &&
    perTurn.usageStatus === "complete" &&
    perTurn.inputTokens > 0 &&
    perTurn.cachedInputTokens !== undefined
  ) {
    return {
      inputTokens: perTurn.inputTokens,
      cachedInputTokens: Math.max(0, Math.min(perTurn.cachedInputTokens, perTurn.inputTokens)),
    };
  }
  return null;
}

/**
 * Extracts authoritative whole-turn output tokens only from settled turns with complete
 * `turnTokenUsage`. Preserves `0` as a valid authoritative value and never falls back to
 * per-call `tokenUsage` snapshots or partial counters.
 */
function extractCompleteTurnOutputTokens(turn: OrchestrationV2ProviderTurn): number | null {
  if (turn.status === "running") return null;
  const perTurn = turn.turnTokenUsage;
  if (perTurn !== undefined && perTurn.usageStatus === "complete") {
    return Math.max(0, perTurn.outputTokens);
  }
  return null;
}

/**
 * Computes exact latest-turn and session-cumulative prompt cache hit rates from settled provider
 * turns with complete whole-turn usage counters.
 */
export function computeCacheHitMetrics(
  projection: Pick<OrchestrationV2ThreadProjection, "providerTurns" | "providerThreads"> & {
    readonly thread?: Pick<OrchestrationV2ThreadProjection["thread"], "activeProviderThreadId">;
  },
): CacheHitMetrics | null {
  return computeCacheHitMetricsFromTurns(relevantProviderTurns(projection));
}

function computeCacheHitMetricsFromTurns(
  turns: ReadonlyArray<OrchestrationV2ProviderTurn>,
): CacheHitMetrics | null {
  let sessionInputTokens = 0;
  let sessionCachedTokens = 0;
  let latestInputTokens = 0;
  let latestCachedTokens = 0;
  let turnCount = 0;

  for (const turn of turns) {
    const counters = extractCompleteTurnCacheCounters(turn);
    if (counters === null) continue;
    sessionInputTokens += counters.inputTokens;
    sessionCachedTokens += counters.cachedInputTokens;
    latestInputTokens = counters.inputTokens;
    latestCachedTokens = counters.cachedInputTokens;
    turnCount += 1;
  }

  if (turnCount === 0 || sessionInputTokens <= 0 || latestInputTokens <= 0) {
    return null;
  }

  return {
    isExact: true,
    latestHitRate: Math.max(0, Math.min(1, latestCachedTokens / latestInputTokens)),
    latestCachedTokens,
    latestInputTokens,
    sessionHitRate: Math.max(0, Math.min(1, sessionCachedTokens / sessionInputTokens)),
    sessionCachedTokens,
    sessionInputTokens,
    turnCount,
  };
}

function computePartialTurnCacheMetrics(
  turns: ReadonlyArray<OrchestrationV2ProviderTurn>,
): EstimatedCacheHitMetrics | null {
  for (let index = turns.length - 1; index >= 0; index -= 1) {
    const turn = turns[index]!;
    const usage = turn.turnTokenUsage;
    if (turn.status === "running" || usage?.usageStatus !== "partial") continue;
    const inputTokens = usage.inputTokens;
    const cachedInputTokens = usage.cachedInputTokens;
    if (
      inputTokens == null ||
      !Number.isFinite(inputTokens) ||
      inputTokens <= 0 ||
      cachedInputTokens == null ||
      !Number.isFinite(cachedInputTokens) ||
      cachedInputTokens < 0
    ) {
      continue;
    }
    const cachedTokens = Math.min(cachedInputTokens, inputTokens);
    return {
      isExact: false,
      source: "partial",
      latestHitRate: cachedTokens / inputTokens,
      latestCachedTokens: cachedTokens,
      latestInputTokens: inputTokens,
    };
  }
  return null;
}

function getStreamableItemText(
  item: OrchestrationV2TurnItem,
): { readonly text: string; readonly streaming: boolean } | null {
  if (item.type === "assistant_message" || item.type === "reasoning") {
    return { text: item.text, streaming: item.streaming };
  }
  if (item.type === "proposed_plan") {
    return { text: item.markdown, streaming: item.streaming };
  }
  return null;
}

function isNonGenerationWorkItem(item: OrchestrationV2TurnItem): boolean {
  return (
    item.type === "command_execution" ||
    item.type === "dynamic_tool" ||
    item.type === "file_change" ||
    item.type === "file_search" ||
    item.type === "web_search" ||
    item.type === "approval_request" ||
    item.type === "user_input_request" ||
    item.type === "secret_request" ||
    item.type === "link_request" ||
    item.type === "feedback_request" ||
    item.type === "handoff_request" ||
    item.type === "subagent"
  );
}

function mergeIntervalRanges(intervals: Array<[number, number]>): Array<[number, number]> {
  if (intervals.length === 0) return [];
  intervals.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  let [currentStart, currentEnd] = intervals[0]!;
  for (let index = 1; index < intervals.length; index += 1) {
    const [start, end] = intervals[index]!;
    if (start <= currentEnd) {
      currentEnd = Math.max(currentEnd, end);
    } else {
      merged.push([currentStart, currentEnd]);
      currentStart = start;
      currentEnd = end;
    }
  }
  merged.push([currentStart, currentEnd]);
  return merged;
}

function intervalDuration(intervals: ReadonlyArray<[number, number]>): number {
  return intervals.reduce((total, [start, end]) => total + end - start, 0);
}

function computeTurnDurationParts(
  turn: OrchestrationV2ProviderTurn,
  itemsForTurn: ReadonlyArray<OrchestrationV2TurnItem>,
): TurnDurationParts {
  const streamableIntervals: Array<[number, number]> = [];
  const reasoningIntervals: Array<[number, number]> = [];
  const nonGenerationIntervals: Array<[number, number]> = [];
  let hasNonGenerationWork = false;
  let visibleAnswerTokensEst = 0;
  let earliestModelOutputMs: number | null = null;
  let earliestModelOutputType: OrchestrationV2TurnItem["type"] | null = null;
  let latestCompletedStreamableEndMs: number | null = null;
  let allStreamableCompleted = true;
  let hasAnyStreamable = false;
  const turnStartMs = turn.startedAt === null ? null : DateTime.toEpochMillis(turn.startedAt);
  const turnEndMs = turn.completedAt === null ? null : DateTime.toEpochMillis(turn.completedAt);

  for (const item of itemsForTurn) {
    const streamable = getStreamableItemText(item);
    const isStreamable = streamable !== null;
    const isNonGen = !isStreamable && isNonGenerationWorkItem(item);
    if (!isStreamable && !isNonGen) continue;

    if (isNonGen) {
      hasNonGenerationWork = true;
    } else if (
      turn.status !== "running" &&
      item.type !== "reasoning" &&
      streamable !== null &&
      streamable.text.length > 0
    ) {
      visibleAnswerTokensEst += estimateTextTokens(streamable.text);
    }

    if (item.startedAt === null) continue;
    const rawStartMs = DateTime.toEpochMillis(item.startedAt);
    let startMs = rawStartMs;
    const endDateTime = item.completedAt ?? item.updatedAt;
    let endMs = DateTime.toEpochMillis(endDateTime);

    // Record earliest server-stamped model output for TTFT (skip empty placeholder items).
    const hasOutput = !isStreamable || streamable.text.length > 0;
    if (hasOutput && turnStartMs !== null && rawStartMs >= turnStartMs) {
      const isEarlier = earliestModelOutputMs === null || rawStartMs < earliestModelOutputMs;
      const preferSameTimestamp =
        rawStartMs === earliestModelOutputMs &&
        isStreamable &&
        earliestModelOutputType !== "reasoning";
      if (isEarlier || preferSameTimestamp) {
        earliestModelOutputMs = rawStartMs;
        earliestModelOutputType = item.type;
      }
    }

    if (turnStartMs !== null && turnEndMs !== null) {
      startMs = Math.max(startMs, turnStartMs);
      endMs = Math.min(endMs, turnEndMs);
    }

    if (isStreamable) {
      hasAnyStreamable = true;
      if (item.completedAt === null) {
        allStreamableCompleted = false;
      } else if (
        latestCompletedStreamableEndMs === null ||
        endMs > latestCompletedStreamableEndMs
      ) {
        latestCompletedStreamableEndMs = endMs;
      }
    }

    if (endMs > startMs) {
      if (isStreamable) {
        streamableIntervals.push([startMs, endMs]);
        if (item.type === "reasoning") {
          reasoningIntervals.push([startMs, endMs]);
        }
      } else {
        nonGenerationIntervals.push([startMs, endMs]);
      }
    }
  }

  const mergedStreamable = mergeIntervalRanges(streamableIntervals);
  const mergedReasoning = mergeIntervalRanges(reasoningIntervals);
  const mergedNonGeneration = mergeIntervalRanges(nonGenerationIntervals);
  const mergedStreamableMs = intervalDuration(mergedStreamable);
  const mergedReasoningMs = intervalDuration(mergedReasoning);
  let nonGenPauseMs = 0;
  let streamableIndex = 0;
  for (const [workStart, workEnd] of mergedNonGeneration) {
    let unstreamedMs = workEnd - workStart;
    while (
      streamableIndex < mergedStreamable.length &&
      mergedStreamable[streamableIndex]![1] <= workStart
    ) {
      streamableIndex += 1;
    }
    let overlapIndex = streamableIndex;
    while (overlapIndex < mergedStreamable.length) {
      const [streamStart, streamEnd] = mergedStreamable[overlapIndex]!;
      if (streamStart >= workEnd) break;
      unstreamedMs -= Math.max(0, Math.min(workEnd, streamEnd) - Math.max(workStart, streamStart));
      if (streamEnd <= workEnd) {
        overlapIndex += 1;
      } else {
        break;
      }
    }
    streamableIndex = overlapIndex;
    nonGenPauseMs += Math.max(0, unstreamedMs);
  }

  const wallModelMs =
    turnStartMs !== null && turnEndMs !== null && turnEndMs >= turnStartMs
      ? Math.max(0, turnEndMs - turnStartMs - nonGenPauseMs)
      : null;

  const rawServerTtft =
    turnStartMs !== null && earliestModelOutputMs !== null
      ? earliestModelOutputMs - turnStartMs
      : null;
  const serverTtftMs =
    rawServerTtft !== null && rawServerTtft > 0 && rawServerTtft < MAX_REASONABLE_TTFT_MS
      ? rawServerTtft
      : null;

  // Post-stream settlement / checkpointing gap after the final visible output finishes.
  const trailingOverheadMs =
    !hasNonGenerationWork &&
    hasAnyStreamable &&
    allStreamableCompleted &&
    turnEndMs !== null &&
    latestCompletedStreamableEndMs !== null &&
    turnEndMs > latestCompletedStreamableEndMs
      ? turnEndMs - latestCompletedStreamableEndMs
      : 0;

  return {
    mergedStreamableMs,
    mergedReasoningMs,
    wallModelMs,
    hasNonGenerationWork,
    earliestModelOutputType,
    visibleAnswerTokensEst,
    serverTtftMs,
    trailingOverheadMs,
  };
}

function resolveTurnTtftMs(
  parts: TurnDurationParts,
  liveState: TurnLiveState | undefined,
): number | null {
  if (liveState?.observedFromStart && liveState.ttftMs !== null) {
    return liveState.ttftMs;
  }
  return parts.serverTtftMs;
}

function canSafelyDeductPrefill(
  turn: OrchestrationV2ProviderTurn,
  parts: TurnDurationParts,
  settledModelMs: number,
  candidateMs: number,
  liveState: TurnLiveState | undefined,
): boolean {
  const earliestType = parts.earliestModelOutputType;
  const isEarliestStreamable =
    earliestType === "reasoning" ||
    earliestType === "assistant_message" ||
    earliestType === "proposed_plan";
  if (!isEarliestStreamable) {
    // Tool-first turns spend pre-tool time generating tool-call arguments.
    return false;
  }

  const reasoningTokens = turn.turnTokenUsage?.reasoningTokens;
  if (earliestType === "reasoning") {
    // Reject buffered reasoning summaries flushed in a short burst after silent thinking.
    if (
      reasoningTokens !== undefined &&
      reasoningTokens >= MIN_HIDDEN_OUTPUT_GUARD_TOKENS &&
      (parts.mergedReasoningMs < MIN_AVG_DURATION_MS ||
        reasoningTokens / (parts.mergedReasoningMs / 1_000) > MAX_REASONING_FLUSH_TOK_PER_SEC)
    ) {
      return false;
    }
  } else if (reasoningTokens !== 0) {
    return false;
  }

  const completeOut = extractCompleteTurnOutputTokens(turn);
  if (completeOut !== null && completeOut > 0) {
    // Without tools, visible answer text must account for non-reasoning output; otherwise hidden
    // pre-output work (e.g. auto-compaction or unstreamed thinking) occurred before TTFT.
    if (!parts.hasNonGenerationWork) {
      const nonReasoningOut = Math.max(0, completeOut - (reasoningTokens ?? 0));
      if (
        nonReasoningOut >= MIN_HIDDEN_OUTPUT_GUARD_TOKENS &&
        (parts.visibleAnswerTokensEst <= 0 ||
          nonReasoningOut > parts.visibleAnswerTokensEst * MAX_VISIBLE_OUTPUT_RATIO)
      ) {
        return false;
      }
    } else {
      const wallRate = completeOut / (Math.max(settledModelMs, parts.mergedStreamableMs) / 1_000);
      const deductedRate = completeOut / (candidateMs / 1_000);
      const liveRate =
        liveState?.observedFromStart &&
        liveState.estimatedTokens >= MIN_LIVE_PEAK_TOKENS &&
        liveState.activeGenerationMs >= MIN_AVG_DURATION_MS
          ? liveState.estimatedTokens / (liveState.activeGenerationMs / 1_000)
          : null;
      if (
        deductedRate > MAX_TOOL_PREFILL_DEDUCTED_TOK_PER_SEC &&
        deductedRate > wallRate * MAX_TOOL_PREFILL_MULTIPLIER &&
        (liveRate === null || deductedRate > liveRate * MAX_TOOL_PREFILL_MULTIPLIER)
      ) {
        return false;
      }
    }
  }

  return true;
}

function resolveModelActiveMs(
  turn: OrchestrationV2ProviderTurn,
  parts: TurnDurationParts,
  liveState: TurnLiveState | undefined,
): number | null {
  const completeLiveMs =
    liveState?.observedFromStart && liveState.activeGenerationMs >= MIN_AVG_DURATION_MS
      ? liveState.activeGenerationMs
      : null;
  if (parts.wallModelMs === null) {
    return Math.max(parts.mergedStreamableMs, completeLiveMs ?? 0) || null;
  }

  // Deduct trailing post-stream checkpoint/settlement overhead when no tools follow output.
  const settledModelMs = Math.max(0, parts.wallModelMs - parts.trailingOverheadMs);
  const ttftMs = resolveTurnTtftMs(parts, liveState);

  if (ttftMs !== null) {
    const prefillDeductedMs = Math.max(0, settledModelMs - ttftMs);
    const candidateMs = Math.max(parts.mergedStreamableMs, completeLiveMs ?? 0, prefillDeductedMs);
    const hasValidDuration =
      (!parts.hasNonGenerationWork && parts.mergedStreamableMs >= MIN_AVG_DURATION_MS) ||
      prefillDeductedMs >= MIN_AVG_DURATION_MS;
    if (
      hasValidDuration &&
      candidateMs >= MIN_AVG_DURATION_MS &&
      canSafelyDeductPrefill(turn, parts, settledModelMs, candidateMs, liveState)
    ) {
      return candidateMs;
    }
  }

  return Math.max(settledModelMs, parts.mergedStreamableMs, completeLiveMs ?? 0) || null;
}

/**
 * Estimates model-generation duration from the whole turn, subtracting non-generation work
 * intervals (except where they overlap streamable output), trailing post-stream settlement
 * overhead, and prefill TTFT when hidden unstreamed reasoning is ruled out.
 */
export function computeHistoricalTurnActiveMs(
  turn: OrchestrationV2ProviderTurn,
  turnItems: OrchestrationV2ThreadProjection["turnItems"],
): number | null {
  const itemsForTurn: OrchestrationV2TurnItem[] = [];
  for (const item of turnItems) {
    if (item.providerTurnId === turn.id) {
      itemsForTurn.push(item);
    }
  }
  return resolveModelActiveMs(turn, computeTurnDurationParts(turn, itemsForTurn), undefined);
}

function getOrCreateTurnState(
  state: ThreadMetricsState,
  turnId: ProviderTurnId,
  observedFromStart: boolean,
): TurnLiveState {
  let entry = state.turnStates.get(turnId);
  if (entry === undefined) {
    entry = {
      estimatedTokens: 0,
      activeGenerationMs: 0,
      lastDeltaAtMs: null,
      burstStartMs: null,
      burstTokens: 0,
      firstDeltaAtMs: null,
      ttftMs: null,
      emaTokPerSec: null,
      emaUpdatedAtMs: null,
      observedFromStart,
    };
    state.turnStates.set(turnId, entry);
  }
  return entry;
}

function createEmptyThreadState(): ThreadMetricsState {
  return {
    itemCharCounts: new Map(),
    turnStates: new Map(),
    completedTurnActiveMs: new Map(),
    windowSamples: [],
    sparkline: [],
    lastSparklineSampleAtMs: 0,
    peakLiveTokPerSec: null,
    activeTurnId: null,
    activeProviderThreadId: null,
    initialized: false,
    detachedAtMs: null,
    lastProjection: null,
    lastTurnSummary: null,
  };
}

function resetProviderScopedState(
  state: ThreadMetricsState,
  nextProviderThreadId: ProviderThreadId | null,
): void {
  state.itemCharCounts.clear();
  state.turnStates.clear();
  state.completedTurnActiveMs.clear();
  state.windowSamples.length = 0;
  state.sparkline.length = 0;
  state.lastSparklineSampleAtMs = 0;
  state.peakLiveTokPerSec = null;
  state.activeTurnId = null;
  state.activeProviderThreadId = nextProviderThreadId;
  state.initialized = false;
  state.detachedAtMs = null;
  state.lastProjection = null;
  state.lastTurnSummary = null;
}

function pruneWindow(samples: DeltaSample[], referenceMs: number): void {
  const cutoff = referenceMs - SLIDING_WINDOW_MS;
  while (samples.length > 0 && samples[0]!.atMs < cutoff) {
    samples.shift();
  }
}

function baselineProjectionItems(
  state: ThreadMetricsState,
  projection: OrchestrationV2ThreadProjection,
  runningTurn: OrchestrationV2ProviderTurn | null,
): void {
  const turnsWithExistingOutput = new Set<ProviderTurnId>();
  for (const item of projection.turnItems) {
    const streamable = getStreamableItemText(item);
    if (streamable === null) continue;
    state.itemCharCounts.set(item.id, streamable.text.length);
    if (streamable.text.length > 0 && item.providerTurnId !== null) {
      turnsWithExistingOutput.add(item.providerTurnId);
    }
  }
  // If we attach while a turn already has streamed text, mark it as partially observed so its
  // partial live duration is never treated as whole-turn duration or client-clock TTFT.
  for (const turnId of turnsWithExistingOutput) {
    const turnState = getOrCreateTurnState(state, turnId, false);
    turnState.observedFromStart = false;
  }
  state.activeTurnId = runningTurn?.id ?? null;
  state.initialized = true;
}

export interface ThreadTokenMetricsTracker {
  observe: (
    threadKey: string,
    projection: OrchestrationV2ThreadProjection | null,
    nowMs: number,
  ) => ThreadTokenMetricsSnapshot | null;
  getLiveStaleAtMs: (threadKey: string) => number | null;
  markDetached: (threadKey: string, nowMs: number) => void;
  resetThread: (threadKey: string) => void;
}

/**
 * Stateful, clock-injectable tracker that derives EMA-smoothed live decode tok/s, server-backed
 * TTFT, latest-turn calibrated decode speed, session averages, and prompt cache hit rates.
 */
export function createThreadTokenMetricsTracker(): ThreadTokenMetricsTracker {
  const states = new Map<string, ThreadMetricsState>();

  const getState = (threadKey: string): ThreadMetricsState => {
    const existing = states.get(threadKey);
    if (existing !== undefined) {
      // Refresh LRU recency.
      states.delete(threadKey);
      states.set(threadKey, existing);
      return existing;
    }
    const created = createEmptyThreadState();
    states.set(threadKey, created);
    while (states.size > MAX_TRACKED_THREADS) {
      const oldestKey = states.keys().next().value;
      if (oldestKey !== undefined) states.delete(oldestKey);
    }
    return created;
  };

  return {
    resetThread(threadKey) {
      states.delete(threadKey);
    },

    markDetached(threadKey, nowMs) {
      const existing = states.get(threadKey);
      if (existing === undefined) return;
      if (existing.activeTurnId !== null) {
        existing.detachedAtMs = nowMs;
      }
    },

    getLiveStaleAtMs(threadKey) {
      const existing = states.get(threadKey);
      if (existing === undefined || existing.activeTurnId === null) return null;
      const turnState = existing.turnStates.get(existing.activeTurnId);
      if (turnState === undefined || turnState.lastDeltaAtMs === null) return null;
      return turnState.lastDeltaAtMs + STALE_LIVE_MS + 1;
    },

    observe(threadKey, projection, nowMs) {
      if (projection === null) return null;

      const state = getState(threadKey);
      const nextProviderThreadId = activeProviderThreadIdOf(projection);

      // Reset provider-scoped state (peak, sparkline, turn observations) on provider switch.
      if (
        state.initialized &&
        state.activeProviderThreadId !== null &&
        nextProviderThreadId !== state.activeProviderThreadId
      ) {
        resetProviderScopedState(state, nextProviderThreadId);
      } else if (state.activeProviderThreadId === null && nextProviderThreadId !== null) {
        state.activeProviderThreadId = nextProviderThreadId;
      }

      const projectionChanged = state.lastProjection !== projection;
      let summary = state.lastTurnSummary;

      if (projectionChanged || summary === null) {
        const turns = relevantProviderTurns(projection);
        const turnById = new Map<ProviderTurnId, OrchestrationV2ProviderTurn>();
        let runningTurn: OrchestrationV2ProviderTurn | null = null;
        for (const turn of turns) {
          turnById.set(turn.id, turn);
          if (turn.status === "running") {
            runningTurn = turn;
          }
        }

        if (!state.initialized) {
          baselineProjectionItems(state, projection, runningTurn);
        } else {
          // If the panel was detached during a running turn and missed time/deltas, mark that
          // running turn as partially observed and re-baseline its current text without spiking.
          const detachedWhileRunning =
            state.detachedAtMs !== null &&
            runningTurn !== null &&
            state.activeTurnId === runningTurn.id;
          let missedWhileDetached = false;
          if (detachedWhileRunning && state.detachedAtMs !== null && runningTurn !== null) {
            if (nowMs - state.detachedAtMs > GENERATION_GAP_CAP_MS) {
              missedWhileDetached = true;
            } else {
              for (const item of projection.turnItems) {
                const streamable = getStreamableItemText(item);
                if (streamable === null) continue;
                const prevLen = state.itemCharCounts.get(item.id) ?? 0;
                if (streamable.text.length > prevLen && item.providerTurnId === runningTurn.id) {
                  missedWhileDetached = true;
                  break;
                }
              }
            }
          }
          state.detachedAtMs = null;

          if (missedWhileDetached && runningTurn !== null) {
            const turnState = getOrCreateTurnState(state, runningTurn.id, false);
            turnState.observedFromStart = false;
            turnState.lastDeltaAtMs = null;
            turnState.burstStartMs = null;
            turnState.burstTokens = 0;
            turnState.emaTokPerSec = null;
            turnState.emaUpdatedAtMs = null;
            state.windowSamples.length = 0;
            for (const item of projection.turnItems) {
              const streamable = getStreamableItemText(item);
              if (streamable !== null) {
                state.itemCharCounts.set(item.id, streamable.text.length);
              }
            }
          } else {
            // Clear sliding window and sparkline when switching to a brand new running turn.
            if (runningTurn !== null && state.activeTurnId !== runningTurn.id) {
              state.windowSamples.length = 0;
              state.sparkline.length = 0;
              state.lastSparklineSampleAtMs = 0;
              state.activeTurnId = runningTurn.id;
            } else if (runningTurn === null) {
              state.activeTurnId = null;
            }

            let turnDeltaTokens = 0;
            let deltaTurnId: ProviderTurnId | null = runningTurn?.id ?? null;

            for (const item of projection.turnItems) {
              const streamable = getStreamableItemText(item);
              if (streamable === null) continue;
              const prevLen = state.itemCharCounts.get(item.id);
              const nextLen = streamable.text.length;
              state.itemCharCounts.set(item.id, nextLen);

              const itemTurnId = item.providerTurnId;
              const itemTurn = itemTurnId !== null ? turnById.get(itemTurnId) : undefined;
              if (itemTurnId !== null && itemTurn === undefined) {
                // Skip items belonging to a retired or non-relevant provider turn.
                continue;
              }
              const isLiveItem =
                streamable.streaming || item.status === "running" || itemTurn?.status === "running";

              if (!isLiveItem) continue;

              const startOffset = prevLen ?? 0;
              if (nextLen > startOffset) {
                const addedSlice = streamable.text.slice(startOffset);
                const addedTokens = estimateTextTokens(addedSlice);
                if (addedTokens > 0) {
                  turnDeltaTokens += addedTokens;
                  if (itemTurnId !== null) {
                    deltaTurnId = itemTurnId;
                  }
                }
              }
            }

            if (turnDeltaTokens > 0 && deltaTurnId !== null) {
              const turnState = getOrCreateTurnState(state, deltaTurnId, true);
              turnState.estimatedTokens += turnDeltaTokens;

              if (turnState.firstDeltaAtMs === null) {
                turnState.firstDeltaAtMs = nowMs;
                if (turnState.observedFromStart) {
                  const turnMeta = turnById.get(deltaTurnId);
                  if (turnMeta?.startedAt != null) {
                    const ttft = nowMs - DateTime.toEpochMillis(turnMeta.startedAt);
                    if (ttft >= 0 && ttft < MAX_REASONABLE_TTFT_MS) {
                      turnState.ttftMs = ttft;
                    }
                  }
                }
              }

              if (
                turnState.lastDeltaAtMs !== null &&
                nowMs >= turnState.lastDeltaAtMs &&
                nowMs - turnState.lastDeltaAtMs <= GENERATION_GAP_CAP_MS
              ) {
                turnState.activeGenerationMs += nowMs - turnState.lastDeltaAtMs;
                turnState.burstTokens += turnDeltaTokens;
              } else {
                // New generation burst (first chunk or resumed after tool wait).
                state.windowSamples.length = 0;
                turnState.burstStartMs = nowMs;
                turnState.burstTokens = turnDeltaTokens;
              }
              turnState.lastDeltaAtMs = nowMs;
              state.windowSamples.push({ atMs: nowMs, tokens: turnDeltaTokens });
              pruneWindow(state.windowSamples, nowMs);

              // Update time-aware EMA only when new output tokens arrive so pauses never decay to zero.
              const burstElapsedMs =
                turnState.burstStartMs !== null ? nowMs - turnState.burstStartMs : 0;
              let windowTokens = 0;
              for (const sample of state.windowSamples) {
                windowTokens += sample.tokens;
              }
              const spanMs = Math.max(
                MIN_WINDOW_SPAN_MS,
                Math.min(SLIDING_WINDOW_MS, burstElapsedMs),
              );
              const rawRate = windowTokens / (spanMs / 1_000);
              if (Number.isFinite(rawRate) && rawRate > 0) {
                if (turnState.emaTokPerSec === null || turnState.emaUpdatedAtMs === null) {
                  turnState.emaTokPerSec = rawRate;
                } else {
                  const dtMs = Math.max(0, nowMs - turnState.emaUpdatedAtMs);
                  const alpha = 1 - Math.exp(-dtMs / EMA_TIME_CONSTANT_MS);
                  turnState.emaTokPerSec = alpha * rawRate + (1 - alpha) * turnState.emaTokPerSec;
                }
                turnState.emaUpdatedAtMs = nowMs;

                const smoothedRate = turnState.emaTokPerSec;
                if (
                  burstElapsedMs >= MIN_PEAK_DURATION_MS &&
                  turnState.burstTokens >= MIN_LIVE_PEAK_TOKENS &&
                  (state.peakLiveTokPerSec === null || smoothedRate > state.peakLiveTokPerSec)
                ) {
                  state.peakLiveTokPerSec = smoothedRate;
                }
                if (nowMs - state.lastSparklineSampleAtMs >= SPARKLINE_SAMPLE_INTERVAL_MS) {
                  state.sparkline.push(smoothedRate);
                  if (state.sparkline.length > MAX_SPARKLINE_POINTS) {
                    state.sparkline.shift();
                  }
                  state.lastSparklineSampleAtMs = nowMs;
                }
              }
            }
          }
        }

        // Single-pass grouping of turn items by providerTurnId avoids O(turns * items) scans.
        const itemsByTurn = new Map<
          ProviderTurnId,
          { readonly items: OrchestrationV2TurnItem[]; maxUpdatedAtMs: number }
        >();
        let hasRunningToolItem = false;
        for (const item of projection.turnItems) {
          const itemTurnId = item.providerTurnId;
          if (itemTurnId === null || !turnById.has(itemTurnId)) continue;
          if (
            runningTurn !== null &&
            itemTurnId === runningTurn.id &&
            item.status === "running" &&
            isNonGenerationWorkItem(item)
          ) {
            hasRunningToolItem = true;
          }
          const updatedAtMs = DateTime.toEpochMillis(item.updatedAt);
          let bucket = itemsByTurn.get(itemTurnId);
          if (bucket === undefined) {
            bucket = { items: [item], maxUpdatedAtMs: updatedAtMs };
            itemsByTurn.set(itemTurnId, bucket);
          } else {
            bucket.items.push(item);
            if (updatedAtMs > bucket.maxUpdatedAtMs) {
              bucket.maxUpdatedAtMs = updatedAtMs;
            }
          }
        }

        const resolveDurationParts = (turn: OrchestrationV2ProviderTurn): TurnDurationParts => {
          const bucket = itemsByTurn.get(turn.id);
          const itemCount = bucket?.items.length ?? 0;
          const maxUpdatedAtMs = bucket?.maxUpdatedAtMs ?? 0;
          const startedAtMs =
            turn.startedAt !== null ? DateTime.toEpochMillis(turn.startedAt) : null;
          const completedAtMs =
            turn.completedAt !== null ? DateTime.toEpochMillis(turn.completedAt) : null;

          if (turn.status !== "running") {
            const cached = state.completedTurnActiveMs.get(turn.id);
            if (
              cached !== undefined &&
              cached.itemCount === itemCount &&
              cached.maxUpdatedAtMs === maxUpdatedAtMs &&
              cached.startedAtMs === startedAtMs &&
              cached.completedAtMs === completedAtMs
            ) {
              return cached.durationParts;
            }
            const computed = computeTurnDurationParts(turn, bucket?.items ?? []);
            state.completedTurnActiveMs.set(turn.id, {
              itemCount,
              maxUpdatedAtMs,
              startedAtMs,
              completedAtMs,
              durationParts: computed,
            });
            return computed;
          }
          return computeTurnDurationParts(turn, bucket?.items ?? []);
        };

        let exactOutputSum = 0;
        let exactDurationMsSum = 0;
        let hasAnyCompleteExactOutput = false;
        let totalCompleteExactOutputTokens = 0;
        let maxHistoricalTurnRate: number | null = null;
        let uncalibratedEstOutputSum = 0;
        let uncalibratedEstDurationMsSum = 0;
        let measuredTurnCount = 0;
        let latestTurn: LatestTurnTokenMetrics | null = null;
        let latestTtftMs: number | null = null;

        for (const turn of turns) {
          const liveState = state.turnStates.get(turn.id);
          const parts = resolveDurationParts(turn);
          const turnTtftMs = resolveTurnTtftMs(parts, liveState);
          if (turnTtftMs !== null) {
            latestTtftMs = turnTtftMs;
          }

          const completeExactOut = extractCompleteTurnOutputTokens(turn);
          if (completeExactOut !== null) {
            hasAnyCompleteExactOutput = true;
            totalCompleteExactOutputTokens += completeExactOut;

            if (completeExactOut > 0) {
              const durationMs = resolveModelActiveMs(turn, parts, liveState);
              if (durationMs !== null && durationMs >= MIN_AVG_DURATION_MS) {
                exactOutputSum += completeExactOut;
                exactDurationMsSum += durationMs;
                measuredTurnCount += 1;
                const turnRate = completeExactOut / (durationMs / 1_000);
                if (Number.isFinite(turnRate) && turnRate > 0) {
                  latestTurn = {
                    tokPerSec: turnRate,
                    isExact: true,
                    outputTokens: completeExactOut,
                    outputIsExact: true,
                    activeMs: durationMs,
                    ttftMs: turnTtftMs,
                  };
                  if (
                    durationMs >= MIN_PEAK_DURATION_MS &&
                    completeExactOut >= MIN_EXACT_PEAK_TOKENS &&
                    (maxHistoricalTurnRate === null || turnRate > maxHistoricalTurnRate)
                  ) {
                    maxHistoricalTurnRate = turnRate;
                  }
                }
              }
            }
            continue;
          }

          // Turn has no complete whole-turn provider usage (running, paused on tools, partial, or
          // unavailable): keep its observed estimated contribution across pauses and completion.
          if (liveState !== undefined && liveState.estimatedTokens > 0) {
            const hasRate = liveState.activeGenerationMs >= MIN_AVG_DURATION_MS;
            if (hasRate) {
              uncalibratedEstOutputSum += liveState.estimatedTokens;
              uncalibratedEstDurationMsSum += liveState.activeGenerationMs;
              measuredTurnCount += 1;
            }
            const estRate = hasRate
              ? liveState.estimatedTokens / (liveState.activeGenerationMs / 1_000)
              : null;
            latestTurn = {
              tokPerSec:
                estRate !== null && Number.isFinite(estRate) && estRate > 0 ? estRate : null,
              isExact: false,
              outputTokens: Math.round(liveState.estimatedTokens),
              outputIsExact: false,
              activeMs: liveState.activeGenerationMs,
              ttftMs: turnTtftMs,
            };
          }
        }

        summary = {
          turns,
          runningTurn,
          hasRunningToolItem,
          exactOutputSum,
          exactDurationMsSum,
          hasAnyCompleteExactOutput,
          totalCompleteExactOutputTokens,
          maxHistoricalTurnRate,
          uncalibratedEstOutputSum,
          uncalibratedEstDurationMsSum,
          measuredTurnCount,
          latestTurn,
          latestTtftMs,
          cache: computeCacheHitMetricsFromTurns(turns) ?? computePartialTurnCacheMetrics(turns),
        };
        state.lastProjection = projection;
        state.lastTurnSummary = summary;
      }

      const runningTurn = summary.runningTurn;
      const activeTurnState =
        runningTurn !== null ? (state.turnStates.get(runningTurn.id) ?? null) : null;
      const recentlyStreamed =
        activeTurnState !== null &&
        activeTurnState.lastDeltaAtMs !== null &&
        nowMs - activeTurnState.lastDeltaAtMs <= STALE_LIVE_MS;
      const isStreaming = runningTurn !== null && recentlyStreamed;

      const phase: ThreadTokenMetricsPhase = isStreaming
        ? "streaming"
        : runningTurn !== null
          ? summary.hasRunningToolItem || activeTurnState?.firstDeltaAtMs != null
            ? "tool"
            : "prefill"
          : "idle";

      const currentTokPerSec =
        isStreaming &&
        activeTurnState !== null &&
        activeTurnState.emaTokPerSec !== null &&
        Number.isFinite(activeTurnState.emaTokPerSec) &&
        activeTurnState.emaTokPerSec > 0
          ? activeTurnState.emaTokPerSec
          : null;

      const combinedOutputTokens = summary.exactOutputSum + summary.uncalibratedEstOutputSum;
      const combinedDurationMs = summary.exactDurationMsSum + summary.uncalibratedEstDurationMsSum;

      let averageTokPerSec: number | null = null;
      let averageIsExact = false;
      let activeGenerationMs = 0;
      let totalOutputTokens: number | null = null;
      let totalOutputIsExact = false;

      if (combinedOutputTokens > 0 && combinedDurationMs >= MIN_AVG_DURATION_MS) {
        averageTokPerSec = combinedOutputTokens / (combinedDurationMs / 1_000);
        averageIsExact = summary.uncalibratedEstOutputSum === 0 && summary.exactOutputSum > 0;
        activeGenerationMs = combinedDurationMs;
        totalOutputTokens = averageIsExact
          ? summary.exactOutputSum
          : Math.round(combinedOutputTokens);
        totalOutputIsExact = averageIsExact;
      } else if (summary.hasAnyCompleteExactOutput && summary.totalCompleteExactOutputTokens > 0) {
        totalOutputTokens = summary.totalCompleteExactOutputTokens;
        totalOutputIsExact = true;
      }

      const peakTokPerSec =
        state.peakLiveTokPerSec !== null
          ? summary.maxHistoricalTurnRate !== null
            ? Math.max(state.peakLiveTokPerSec, summary.maxHistoricalTurnRate)
            : state.peakLiveTokPerSec
          : summary.maxHistoricalTurnRate;
      const peakIsExact =
        summary.maxHistoricalTurnRate !== null &&
        (state.peakLiveTokPerSec === null ||
          summary.maxHistoricalTurnRate >= state.peakLiveTokPerSec);

      if (
        !isStreaming &&
        currentTokPerSec === null &&
        summary.latestTurn === null &&
        averageTokPerSec === null &&
        peakTokPerSec === null &&
        summary.cache === null
      ) {
        return null;
      }

      const runningTurnHasTokenUsage = runningTurn?.tokenUsage !== undefined;
      const runningTurnStartedAtMs =
        runningTurn !== null && runningTurn.startedAt !== null
          ? DateTime.toEpochMillis(runningTurn.startedAt)
          : null;

      return {
        phase,
        isStreaming,
        runningTurnHasTokenUsage,
        runningTurnStartedAtMs,
        currentTokPerSec,
        latestTurn: summary.latestTurn,
        averageTokPerSec,
        averageIsExact,
        peakTokPerSec,
        peakIsExact,
        sparkline: [...state.sparkline],
        totalOutputTokens,
        totalOutputIsExact,
        activeGenerationMs,
        turnCount: summary.measuredTurnCount,
        ttftMs: summary.latestTtftMs,
        cache: summary.cache,
      };
    },
  };
}

export function formatTokenRate(tokensPerSecond: number): string {
  if (!Number.isFinite(tokensPerSecond) || tokensPerSecond < 0) return "0 tok/s";
  if (tokensPerSecond >= 100) return `${Math.round(tokensPerSecond)} tok/s`;
  return `${tokensPerSecond.toFixed(1)} tok/s`;
}

export function formatCachePercent(rate: number): string {
  const pct = Math.max(0, Math.min(100, rate * 100));
  if (pct > 99 && pct < 100) return `${pct.toFixed(1)}%`;
  return `${Math.round(pct)}%`;
}
