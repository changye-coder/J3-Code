import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import * as Schema from "effect/Schema";
import { part, plural, useGT, useLocale } from "gt-react";
import { useRef, useState, useSyncExternalStore } from "react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatContextWindowTokens } from "../../lib/contextWindow";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { environmentThreadDetails } from "../../state/threads";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Popover, PopoverPopup } from "../ui/popover";
import {
  createThreadTokenMetricsTracker,
  formatCachePercent,
  formatTokenRate,
  isLiveUsageForActiveTurn,
  latestRelevantProviderTurn,
  resolveCacheHitMetrics,
  type ThreadTokenMetricsSnapshot,
} from "./threadTokenMetrics.logic";
import { UsageRow } from "./ThreadDetailsUsage";

const NOTIFY_THROTTLE_MS = 100;
const MAX_FALLBACK_SNAPSHOTS = 16;
/** Default reference ceiling (tok/s) so bar length stays comparable across models and turns. */
const DEFAULT_SPEED_BAR_CEILING = 150;
const MIN_SPEED_BAR_CEILING = 10;
const MAX_SPEED_BAR_CEILING = 2_000;
const SPEED_BAR_PRESETS = [100, 150, 250, 400] as const;
const SPEED_BAR_CEILING_STORAGE_KEY = "t3code:thread-details:speed-bar-ceiling";
const SpeedBarCeilingSchema = Schema.Int.check(
  Schema.isBetween({ minimum: MIN_SPEED_BAR_CEILING, maximum: MAX_SPEED_BAR_CEILING }),
);

function parseSpeedBarCeiling(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  if (
    !Number.isInteger(parsed) ||
    parsed < MIN_SPEED_BAR_CEILING ||
    parsed > MAX_SPEED_BAR_CEILING
  ) {
    return null;
  }
  return parsed;
}

const sharedTracker = createThreadTokenMetricsTracker();

interface SubscriptionEntry {
  readonly ref: ScopedThreadRef;
  readonly key: string;
  readonly listeners: Set<() => void>;
  snapshot: ThreadTokenMetricsSnapshot | null;
  lastProjection: OrchestrationV2ThreadProjection | null;
  pendingProjection: OrchestrationV2ThreadProjection | null;
  pendingObservedAtMs: number;
  hasPendingProjection: boolean;
  unsubscribeAtom: (() => void) | null;
  throttleTimer: ReturnType<typeof setTimeout> | null;
  staleTimer: ReturnType<typeof setTimeout> | null;
  staleTimerTargetMs: number | null;
  lastObserveAtMs: number;
}

interface FallbackCacheEntry {
  readonly projection: OrchestrationV2ThreadProjection | null;
  readonly snapshot: ThreadTokenMetricsSnapshot | null;
}

const subscriptions = new Map<string, SubscriptionEntry>();
const fallbackSnapshots = new Map<string, FallbackCacheEntry>();

function scopeKey(ref: ScopedThreadRef): string {
  return `${ref.environmentId}:${ref.threadId}`;
}

function snapshotsEqual(
  left: ThreadTokenMetricsSnapshot | null,
  right: ThreadTokenMetricsSnapshot | null,
): boolean {
  if (left === right) return true;
  if (left === null || right === null) return false;
  return (
    left.phase === right.phase &&
    left.isStreaming === right.isStreaming &&
    left.runningTurnHasTokenUsage === right.runningTurnHasTokenUsage &&
    left.runningTurnStartedAtMs === right.runningTurnStartedAtMs &&
    left.currentTokPerSec === right.currentTokPerSec &&
    left.latestTurn?.tokPerSec === right.latestTurn?.tokPerSec &&
    left.latestTurn?.isExact === right.latestTurn?.isExact &&
    left.latestTurn?.outputTokens === right.latestTurn?.outputTokens &&
    left.latestTurn?.outputIsExact === right.latestTurn?.outputIsExact &&
    left.latestTurn?.activeMs === right.latestTurn?.activeMs &&
    left.latestTurn?.ttftMs === right.latestTurn?.ttftMs &&
    left.averageTokPerSec === right.averageTokPerSec &&
    left.averageIsExact === right.averageIsExact &&
    left.peakTokPerSec === right.peakTokPerSec &&
    left.peakIsExact === right.peakIsExact &&
    left.totalOutputTokens === right.totalOutputTokens &&
    left.totalOutputIsExact === right.totalOutputIsExact &&
    left.activeGenerationMs === right.activeGenerationMs &&
    left.turnCount === right.turnCount &&
    left.ttftMs === right.ttftMs &&
    left.sparkline.length === right.sparkline.length &&
    left.sparkline.every((value, index) => value === right.sparkline[index]) &&
    left.cache?.isExact === right.cache?.isExact &&
    (left.cache && !left.cache.isExact ? left.cache.source : null) ===
      (right.cache && !right.cache.isExact ? right.cache.source : null) &&
    left.cache?.latestHitRate === right.cache?.latestHitRate &&
    left.cache?.latestCachedTokens === right.cache?.latestCachedTokens &&
    left.cache?.latestInputTokens === right.cache?.latestInputTokens &&
    (left.cache?.isExact ? left.cache.sessionHitRate : null) ===
      (right.cache?.isExact ? right.cache.sessionHitRate : null) &&
    (left.cache?.isExact ? left.cache.sessionCachedTokens : null) ===
      (right.cache?.isExact ? right.cache.sessionCachedTokens : null) &&
    (left.cache?.isExact ? left.cache.sessionInputTokens : null) ===
      (right.cache?.isExact ? right.cache.sessionInputTokens : null) &&
    (left.cache?.isExact ? left.cache.turnCount : null) ===
      (right.cache?.isExact ? right.cache.turnCount : null)
  );
}

function clearStaleTimer(entry: SubscriptionEntry): void {
  if (entry.staleTimer !== null) {
    clearTimeout(entry.staleTimer);
    entry.staleTimer = null;
  }
  entry.staleTimerTargetMs = null;
}

function syncStaleTimer(entry: SubscriptionEntry, nowMs: number): void {
  const shouldWatchStale = entry.snapshot?.isStreaming === true && entry.listeners.size > 0;
  if (!shouldWatchStale) {
    clearStaleTimer(entry);
    return;
  }
  const staleAtMs = sharedTracker.getLiveStaleAtMs(entry.key);
  if (staleAtMs === null) {
    clearStaleTimer(entry);
    return;
  }
  if (entry.staleTimer !== null && entry.staleTimerTargetMs === staleAtMs) {
    return;
  }
  clearStaleTimer(entry);
  entry.staleTimerTargetMs = staleAtMs;
  entry.staleTimer = setTimeout(
    () => {
      entry.staleTimer = null;
      entry.staleTimerTargetMs = null;
      const currentThread = appAtomRegistry.get(environmentThreadDetails.threadAtom(entry.ref));
      const projection = currentThread?.projection ?? null;
      observeAndNotify(entry, projection, Date.now());
    },
    Math.max(1, staleAtMs - nowMs),
  );
}

function isImportantProjectionChange(
  prev: OrchestrationV2ThreadProjection | null,
  next: OrchestrationV2ThreadProjection | null,
  snapshot: ThreadTokenMetricsSnapshot | null,
): boolean {
  if (snapshot === null || snapshot.phase !== "streaming") return true;
  if (prev === null || next === null) return true;
  if (prev.thread.activeProviderThreadId !== next.thread.activeProviderThreadId) return true;
  if (prev.providerTurns.length !== next.providerTurns.length) return true;
  const prevLastTurn = latestRelevantProviderTurn(prev);
  const nextLastTurn = latestRelevantProviderTurn(next);
  return (
    prevLastTurn?.id !== nextLastTurn?.id ||
    prevLastTurn?.status !== nextLastTurn?.status ||
    prevLastTurn?.turnTokenUsage !== nextLastTurn?.turnTokenUsage ||
    prevLastTurn?.tokenUsage !== nextLastTurn?.tokenUsage
  );
}

function observeAndNotify(
  entry: SubscriptionEntry,
  projection: OrchestrationV2ThreadProjection | null,
  nowMs: number,
): void {
  if (entry.throttleTimer !== null) {
    clearTimeout(entry.throttleTimer);
    entry.throttleTimer = null;
  }
  const bufferedProjection = entry.hasPendingProjection ? entry.pendingProjection : null;
  const bufferedAtMs = entry.pendingObservedAtMs;
  entry.hasPendingProjection = false;
  entry.pendingProjection = null;
  entry.pendingObservedAtMs = 0;
  entry.lastProjection = projection;
  entry.lastObserveAtMs = nowMs;
  if (bufferedProjection !== null && bufferedProjection !== projection) {
    sharedTracker.observe(entry.key, bufferedProjection, bufferedAtMs);
  }
  const prev = entry.snapshot;
  const next = sharedTracker.observe(entry.key, projection, nowMs);
  if (!snapshotsEqual(prev, next)) {
    entry.snapshot = next;
    for (const listener of entry.listeners) listener();
  }
  syncStaleTimer(entry, nowMs);
}

function setFallbackCache(
  key: string,
  projection: OrchestrationV2ThreadProjection | null,
  snapshot: ThreadTokenMetricsSnapshot | null,
): void {
  fallbackSnapshots.delete(key);
  fallbackSnapshots.set(key, { projection, snapshot });
  while (fallbackSnapshots.size > MAX_FALLBACK_SNAPSHOTS) {
    const oldest = fallbackSnapshots.keys().next().value;
    if (oldest !== undefined) fallbackSnapshots.delete(oldest);
  }
}

function acquireSubscription(ref: ScopedThreadRef): SubscriptionEntry {
  const key = scopeKey(ref);
  let entry = subscriptions.get(key);
  if (entry !== undefined) return entry;

  const initialThread = appAtomRegistry.get(environmentThreadDetails.threadAtom(ref));
  const initialProjection = initialThread?.projection ?? null;
  const cachedFallback = fallbackSnapshots.get(key);
  const initialSnapshot =
    cachedFallback !== undefined && cachedFallback.projection === initialProjection
      ? cachedFallback.snapshot
      : sharedTracker.observe(key, initialProjection, Date.now());
  fallbackSnapshots.delete(key);

  entry = {
    ref,
    key,
    listeners: new Set(),
    snapshot: initialSnapshot,
    lastProjection: initialProjection,
    pendingProjection: null,
    pendingObservedAtMs: 0,
    hasPendingProjection: false,
    unsubscribeAtom: null,
    throttleTimer: null,
    staleTimer: null,
    staleTimerTargetMs: null,
    lastObserveAtMs: 0,
  };
  subscriptions.set(key, entry);
  return entry;
}

function startSubscription(entry: SubscriptionEntry): void {
  if (entry.unsubscribeAtom !== null) return;
  const atom = environmentThreadDetails.threadAtom(entry.ref);
  entry.unsubscribeAtom = appAtomRegistry.subscribe(atom, (thread) => {
    const nowMs = Date.now();
    const projection = thread?.projection ?? null;
    const elapsed = nowMs - entry.lastObserveAtMs;
    if (
      elapsed >= NOTIFY_THROTTLE_MS ||
      isImportantProjectionChange(entry.lastProjection, projection, entry.snapshot)
    ) {
      observeAndNotify(entry, projection, nowMs);
    } else {
      entry.pendingProjection = projection;
      entry.pendingObservedAtMs = nowMs;
      entry.hasPendingProjection = true;
      if (entry.throttleTimer === null) {
        entry.throttleTimer = setTimeout(() => {
          entry.throttleTimer = null;
          if (!entry.hasPendingProjection) return;
          observeAndNotify(entry, entry.pendingProjection, entry.pendingObservedAtMs || Date.now());
        }, NOTIFY_THROTTLE_MS - elapsed);
      }
    }
  });
  // Re-sample once immediately if the projection changed between acquire and subscribe.
  const latestThread = appAtomRegistry.get(atom);
  const latestProjection = latestThread?.projection ?? null;
  const nowMs = Date.now();
  if (latestProjection !== entry.lastProjection) {
    entry.lastProjection = latestProjection;
    entry.lastObserveAtMs = nowMs;
    const refreshed = sharedTracker.observe(entry.key, latestProjection, nowMs);
    if (!snapshotsEqual(entry.snapshot, refreshed)) {
      entry.snapshot = refreshed;
    }
  }
  syncStaleTimer(entry, nowMs);
}

function stopSubscriptionIfUnused(entry: SubscriptionEntry): void {
  if (entry.listeners.size > 0) return;
  if (entry.unsubscribeAtom !== null) {
    entry.unsubscribeAtom();
    entry.unsubscribeAtom = null;
  }
  if (entry.throttleTimer !== null) {
    clearTimeout(entry.throttleTimer);
    entry.throttleTimer = null;
  }
  entry.hasPendingProjection = false;
  entry.pendingProjection = null;
  clearStaleTimer(entry);
  sharedTracker.markDetached(entry.key, Date.now());
  setFallbackCache(entry.key, entry.lastProjection, entry.snapshot);
  subscriptions.delete(entry.key);
}

export function subscribeThreadMetrics(ref: ScopedThreadRef, listener: () => void): () => void {
  const entry = acquireSubscription(ref);
  entry.listeners.add(listener);
  startSubscription(entry);
  return () => {
    entry.listeners.delete(listener);
    stopSubscriptionIfUnused(entry);
  };
}

/**
 * Pure cached snapshot read for `useSyncExternalStore`. Never advances time-dependent state on
 * repeated reads of an unchanged projection, preserving referential identity across remounts.
 */
export function readThreadMetricsSnapshot(ref: ScopedThreadRef): ThreadTokenMetricsSnapshot | null {
  const key = scopeKey(ref);
  const existing = subscriptions.get(key);
  if (existing !== undefined) return existing.snapshot;
  const currentThread = appAtomRegistry.get(environmentThreadDetails.threadAtom(ref));
  const projection = currentThread?.projection ?? null;
  const cached = fallbackSnapshots.get(key);
  if (cached !== undefined && cached.projection === projection) {
    return cached.snapshot;
  }
  const next = sharedTracker.observe(key, projection, Date.now());
  const stable =
    cached !== undefined && snapshotsEqual(cached.snapshot, next) ? cached.snapshot : next;
  setFallbackCache(key, projection, stable);
  return stable;
}

const NOOP_SUBSCRIBE = () => () => {};
const NULL_SNAPSHOT = () => null;

/**
 * Subscribes to a thread's live projection outside of parent renders and returns a throttled
 * snapshot of output token throughput (latest turn, live EMA, session avg) and prompt cache hit rates.
 */
export function useThreadTokenMetrics(
  threadRef: ScopedThreadRef | null,
): ThreadTokenMetricsSnapshot | null {
  const environmentId = threadRef?.environmentId ?? null;
  const threadId = threadRef?.threadId ?? null;
  const scopedRef: ScopedThreadRef | null =
    environmentId !== null && threadId !== null ? { environmentId, threadId } : null;

  const subscribe =
    scopedRef === null
      ? NOOP_SUBSCRIBE
      : (listener: () => void) => subscribeThreadMetrics(scopedRef, listener);

  const getSnapshot =
    scopedRef === null ? NULL_SNAPSHOT : () => readThreadMetricsSnapshot(scopedRef);

  return useSyncExternalStore(subscribe, getSnapshot, NULL_SNAPSHOT);
}

function formatSecondsCompact(ms: number): string {
  const sec = ms / 1_000;
  if (sec < 1) return `${sec.toFixed(2)}s`;
  if (sec < 10) return `${sec.toFixed(1)}s`;
  return `${Math.round(sec)}s`;
}

function formatSecondsDetailed(ms: number): string {
  const sec = ms / 1_000;
  return sec >= 10 ? `${sec.toFixed(1)}s` : `${sec.toFixed(2)}s`;
}

function ThroughputSparkline({ samples }: { readonly samples: ReadonlyArray<number> }) {
  if (samples.length < 2) return null;
  const width = 36;
  const height = 11;
  const maxVal = Math.max(...samples, 1);
  const stepX = width / (samples.length - 1);
  const points = samples
    .map((value, index) => {
      const x = (index * stepX).toFixed(1);
      const y = (height - 1 - (Math.max(0, value) / maxVal) * (height - 2)).toFixed(1);
      return `${x},${y}`;
    })
    .join(" ");

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="shrink-0 text-muted-foreground/80"
      aria-hidden
    >
      <polyline
        fill="none"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points}
      />
    </svg>
  );
}

/**
 * Renders latest-turn token decode throughput (with live EMA smoothing, sparkline, and surfaced
 * TTFT) and prompt cache hit rate rows in the ThreadDetailsContext 3-column grid.
 */
export function ThreadDetailsTokenMetricsRows({
  metrics,
  usage = null,
}: {
  readonly metrics: ThreadTokenMetricsSnapshot | null;
  readonly usage?: ContextWindowSnapshot | null;
}) {
  const gt = useGT();
  const formattingLocale = useFormattingLocale();
  const cache = resolveCacheHitMetrics(
    metrics?.cache ?? null,
    usage,
    isLiveUsageForActiveTurn(metrics, usage),
  );
  const cacheFill = cache !== null ? Math.round(cache.latestHitRate * 100) : null;
  const cacheValue =
    cache !== null ? `${cache.isExact ? "" : "~"}${formatCachePercent(cache.latestHitRate)}` : null;
  return (
    <>
      <ThreadDetailsSpeedRows metrics={metrics} />
      {cache !== null && cacheValue !== null ? (
        <UsageRow
          label={gt({ context: "prompt cache hit rate label in thread details" })`Cache`}
          fill={cacheFill}
          tone={null}
          muted
          value={cacheValue}
          ariaValue={gt`Cache hit rate ${{ percent: cacheValue }}`}
          tooltip={
            <>
              <span className="text-foreground">
                {cache.isExact
                  ? gt`Latest turn cache hit: ${{ percent: cacheValue }}`
                  : gt`Estimated cache hit: ${{ percent: cacheValue }}`}
              </span>
              <span className="text-muted-foreground">
                {gt`${{ cached: formatContextWindowTokens(cache.latestCachedTokens, formattingLocale) }} cached of ${{ input: formatContextWindowTokens(cache.latestInputTokens, formattingLocale) }} input tokens`}
              </span>
              {!cache.isExact ? (
                <span className="text-muted-foreground">
                  {cache.source === "partial"
                    ? gt`Estimated from partial turn usage until complete turn cache counters are available.`
                    : gt`Estimated from the latest snapshot until complete turn cache counters are available.`}
                </span>
              ) : null}
              {cache.isExact && cache.turnCount > 1 ? (
                <span className="text-muted-foreground">
                  {gt`Session total: ${{ percent: formatCachePercent(cache.sessionHitRate) }} (${{ cached: formatContextWindowTokens(cache.sessionCachedTokens, formattingLocale) }} / ${{ input: formatContextWindowTokens(cache.sessionInputTokens, formattingLocale) }} · ${{ turns: cache.turnCount }} turns)`}
                </span>
              ) : null}
            </>
          }
        />
      ) : null}
    </>
  );
}

function ThreadDetailsSpeedRows({
  metrics,
}: {
  readonly metrics: ThreadTokenMetricsSnapshot | null;
}) {
  const gt = useGT();
  const locale = useLocale();
  const formattingLocale = useFormattingLocale();
  const speedRowRef = useRef<HTMLDivElement>(null);
  const [speedBarCeiling, setSpeedBarCeiling] = useLocalStorage(
    SPEED_BAR_CEILING_STORAGE_KEY,
    DEFAULT_SPEED_BAR_CEILING,
    SpeedBarCeilingSchema,
  );
  const [ceilingOpen, setCeilingOpen] = useState(false);
  const [ceilingDraft, setCeilingDraft] = useState(String(DEFAULT_SPEED_BAR_CEILING));
  if (metrics === null) return null;

  const parsedDraftCeiling = parseSpeedBarCeiling(ceilingDraft);
  const openCeilingEditor = () => {
    setCeilingDraft(String(speedBarCeiling));
    setCeilingOpen(true);
  };
  const applyCeiling = (next: number) => {
    setSpeedBarCeiling(next);
    setCeilingDraft(String(next));
    setCeilingOpen(false);
  };

  const latestTurn = metrics.latestTurn;
  const primaryRate =
    metrics.currentTokPerSec ??
    latestTurn?.tokPerSec ??
    metrics.averageTokPerSec ??
    metrics.peakTokPerSec;
  const primaryIsEstimated =
    metrics.currentTokPerSec !== null
      ? true
      : latestTurn?.tokPerSec != null
        ? !latestTurn.isExact
        : metrics.averageTokPerSec !== null
          ? !metrics.averageIsExact
          : !metrics.peakIsExact;

  const speedValue =
    primaryRate !== null ? `${primaryIsEstimated ? "~" : ""}${formatTokenRate(primaryRate)}` : null;

  const speedFill =
    primaryRate !== null
      ? Math.round(Math.max(4, Math.min(100, (primaryRate / speedBarCeiling) * 100)))
      : null;

  const sessionAvgTick =
    metrics.turnCount > 1 && metrics.averageTokPerSec !== null && metrics.averageTokPerSec > 0
      ? Math.max(2, Math.min(98, (metrics.averageTokPerSec / speedBarCeiling) * 100))
      : null;

  const latestFormatted =
    latestTurn?.tokPerSec != null
      ? `${latestTurn.isExact ? "" : "~"}${formatTokenRate(latestTurn.tokPerSec)}`
      : null;
  const avgFormatted =
    metrics.averageTokPerSec !== null
      ? `${metrics.averageIsExact ? "" : "~"}${formatTokenRate(metrics.averageTokPerSec)}`
      : null;
  const peakFormatted =
    metrics.peakTokPerSec !== null
      ? `${metrics.peakIsExact ? "" : "~"}${formatTokenRate(metrics.peakTokPerSec)}`
      : null;

  const ttftCompact = metrics.ttftMs !== null ? formatSecondsCompact(metrics.ttftMs) : null;
  const ttftDetailed = metrics.ttftMs !== null ? formatSecondsDetailed(metrics.ttftMs) : null;
  const latestTokensCompact =
    latestTurn?.outputTokens != null && latestTurn.outputTokens > 0
      ? `${latestTurn.outputIsExact ? "" : "~"}${formatContextWindowTokens(latestTurn.outputTokens, formattingLocale)}`
      : null;
  const latestDurationCompact =
    latestTurn !== null && latestTurn.activeMs > 0
      ? formatSecondsCompact(latestTurn.activeMs)
      : null;

  const speedSubline =
    metrics.phase === "prefill"
      ? gt`Waiting for first token…`
      : metrics.phase === "tool"
        ? ttftCompact !== null
          ? gt`Running tools · TTFT ${{ duration: ttftCompact }}`
          : gt`Running tools`
        : ttftCompact !== null && latestTokensCompact !== null
          ? gt`TTFT ${{ duration: ttftCompact }} · ${{ tokens: latestTokensCompact }} tok`
          : ttftCompact !== null
            ? gt`TTFT ${{ duration: ttftCompact }}`
            : latestTokensCompact !== null && latestDurationCompact !== null
              ? gt`${{ tokens: latestTokensCompact }} tok · ${{ duration: latestDurationCompact }}`
              : avgFormatted !== null
                ? gt`Avg ${{ avg: avgFormatted }}`
                : null;

  return (
    <>
      {primaryRate !== null && speedValue !== null ? (
        <>
          <UsageRow
            label={gt({ context: "token output throughput label in thread details" })`Speed`}
            fill={speedFill}
            tick={sessionAvgTick}
            tone={null}
            muted={!metrics.isStreaming}
            value={speedValue}
            ariaValue={speedValue}
            rowRef={speedRowRef}
            onDoubleClick={openCeilingEditor}
            tooltip={
              <>
                <span className="text-foreground">
                  {metrics.isStreaming && metrics.currentTokPerSec !== null
                    ? gt`Live decode: ~${{ rate: formatTokenRate(metrics.currentTokPerSec) }}`
                    : metrics.phase === "tool" && latestFormatted !== null
                      ? gt`Latest turn: ${{ rate: latestFormatted }} (paused on tools)`
                      : latestFormatted !== null
                        ? latestTurn?.isExact
                          ? gt`Latest turn: ${{ rate: latestFormatted }} (exact)`
                          : gt`Latest turn: ${{ rate: latestFormatted }} (est.)`
                        : avgFormatted !== null
                          ? metrics.averageIsExact
                            ? gt`Session avg: ${{ rate: avgFormatted }} (exact)`
                            : gt`Session avg: ${{ rate: avgFormatted }} (est.)`
                          : gt`Token throughput`}
                </span>
                {ttftDetailed !== null ? (
                  <span className="text-muted-foreground">
                    {gt`TTFT: ${{ duration: ttftDetailed }}`}
                  </span>
                ) : null}
                {latestTurn?.outputTokens != null && latestTurn.activeMs > 0 ? (
                  <span className="text-muted-foreground">
                    {gt`Latest turn: ${{
                      tokens: `${latestTurn.outputIsExact ? "" : "~"}${latestTurn.outputTokens.toLocaleString(locale)}`,
                    }} output tokens · ${{ duration: formatSecondsDetailed(latestTurn.activeMs) }} decode`}
                  </span>
                ) : null}
                {peakFormatted !== null ? (
                  <span className="text-muted-foreground">
                    {gt`Peak: ${{ rate: peakFormatted }}`}
                  </span>
                ) : null}
                {metrics.turnCount > 1 && avgFormatted !== null ? (
                  <span className="text-muted-foreground">
                    {metrics.totalOutputTokens !== null
                      ? gt`Session avg: ${{ rate: avgFormatted }} (${{
                          tokens: `${metrics.totalOutputIsExact ? "" : "~"}${metrics.totalOutputTokens.toLocaleString(locale)}`,
                        }} tokens · ${plural(
                          { count: metrics.turnCount },
                          {
                            one: part`${{ count: metrics.turnCount }} turn`,
                            other: part`${{ count: metrics.turnCount }} turns`,
                          },
                        )})`
                      : gt`Session avg: ${{ rate: avgFormatted }}`}
                  </span>
                ) : null}
                <span className="text-muted-foreground">
                  {gt`Bar scale: ${{ ceiling: speedBarCeiling.toLocaleString(locale) }} tok/s`}
                </span>
              </>
            }
          />
          <Popover open={ceilingOpen} onOpenChange={setCeilingOpen}>
            <PopoverPopup
              anchor={speedRowRef}
              side="left"
              sideOffset={16}
              padding="compact"
              width="sm"
            >
              <form
                className="flex flex-col gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (parsedDraftCeiling !== null) {
                    applyCeiling(parsedDraftCeiling);
                  }
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-foreground">
                    {gt`Speed bar ceiling`}
                  </span>
                  {speedBarCeiling !== DEFAULT_SPEED_BAR_CEILING ? (
                    <Button
                      type="button"
                      size="micro"
                      variant="ghost-muted"
                      onClick={() => applyCeiling(DEFAULT_SPEED_BAR_CEILING)}
                    >
                      {gt`Reset`}
                    </Button>
                  ) : null}
                </div>
                <div className="flex flex-wrap gap-1">
                  {SPEED_BAR_PRESETS.map((preset) => (
                    <Button
                      key={preset}
                      type="button"
                      size="micro"
                      variant={speedBarCeiling === preset ? "secondary" : "outline"}
                      onClick={() => applyCeiling(preset)}
                    >
                      {`${preset} tok/s`}
                    </Button>
                  ))}
                </div>
                <div className="flex items-center gap-1.5">
                  <Input
                    size="compact"
                    font="mono"
                    type="number"
                    min={MIN_SPEED_BAR_CEILING}
                    max={MAX_SPEED_BAR_CEILING}
                    step={10}
                    value={ceilingDraft}
                    onValueChange={setCeilingDraft}
                    aria-label={gt`Speed bar ceiling (tok/s)`}
                  />
                  <Button type="submit" size="xs" disabled={parsedDraftCeiling === null}>
                    {gt`Save`}
                  </Button>
                </div>
                <span className="text-2xs text-muted-foreground">
                  {gt`Full-bar reference speed (${{ min: MIN_SPEED_BAR_CEILING }}–${{ max: MAX_SPEED_BAR_CEILING }} tok/s).`}
                </span>
              </form>
            </PopoverPopup>
          </Popover>
          {speedSubline !== null ? (
            <div className="col-span-3 flex items-center justify-between gap-2 px-2.5 pb-1 text-2xs leading-tight text-muted-foreground tabular-nums">
              <span className="flex min-w-0 items-center gap-1.5 truncate">
                {metrics.isStreaming ? (
                  <span
                    aria-hidden
                    className="inline-block size-1.5 shrink-0 rounded-full bg-success"
                  />
                ) : null}
                <span className="truncate">{speedSubline}</span>
              </span>
              <ThroughputSparkline samples={metrics.sparkline} />
            </div>
          ) : null}
        </>
      ) : null}
    </>
  );
}
