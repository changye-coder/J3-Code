import { EnvironmentId, MessageId, NodeId, ProviderThreadId, ProviderTurnId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { makeThreadProjectionFixture } from "../../test-fixtures";
import { readThreadMetricsSnapshot, subscribeThreadMetrics } from "./ThreadDetailsTokenMetrics";

const PROVIDER_THREAD = ProviderThreadId.make("provider-thread-stability");
const TURN_ID = ProviderTurnId.make("turn-stability");
const NODE_ID = NodeId.make("node-stability");

function makeStreamingProjection(text: string): OrchestrationV2ThreadProjection {
  const base = makeThreadProjectionFixture();
  const start = DateTime.makeUnsafe("2026-12-01T00:00:00.000Z");
  return {
    ...base,
    thread: { ...base.thread, activeProviderThreadId: PROVIDER_THREAD },
    providerThreads: [
      {
        id: PROVIDER_THREAD,
        driver: ProviderDriverKind.make("codex"),
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerSessionId: null,
        appThreadId: null,
        ownerNodeId: null,
        nativeThreadRef: null,
        nativeConversationHeadRef: null,
        status: "active",
        firstRunOrdinal: null,
        lastRunOrdinal: null,
        handoffIds: [],
        forkedFrom: null,
        pendingBackgroundTasks: [],
        contextUsage: null,
        nativeMetadata: null,
        goal: null,
        createdAt: start,
        updatedAt: start,
      },
    ],
    providerTurns: [
      {
        id: TURN_ID,
        providerThreadId: PROVIDER_THREAD,
        nodeId: NODE_ID,
        runAttemptId: null,
        nativeTurnRef: null,
        ordinal: 1,
        status: "running",
        startedAt: start,
        completedAt: null,
      },
    ],
    turnItems: [
      {
        id: TurnItemId.make("item-stability"),
        threadId: base.thread.id,
        runId: null,
        nodeId: NODE_ID,
        providerThreadId: PROVIDER_THREAD,
        providerTurnId: TURN_ID,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 1,
        status: "running",
        title: null,
        startedAt: start,
        completedAt: null,
        updatedAt: start,
        type: "assistant_message",
        messageId: MessageId.make("msg-stability"),
        text,
        streaming: true,
      },
    ],
  };
}

describe("ThreadDetailsTokenMetrics store snapshot stability", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("keeps partial-only cache snapshots stable and publishes updated counters", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000);
    const base = makeStreamingProjection("");
    let currentProjection: OrchestrationV2ThreadProjection = {
      ...base,
      turnItems: [],
      providerTurns: base.providerTurns.map((turn) => ({
        ...turn,
        status: "interrupted",
        turnTokenUsage: {
          usageScope: "main_agent",
          hasSubagents: false,
          usageStatus: "partial",
          inputTokens: 100,
          cachedInputTokens: 81,
        },
      })),
    };
    const ref = {
      environmentId: EnvironmentId.make("env-partial-cache"),
      threadId: ThreadId.make("thread-partial-cache"),
    };
    const listenerBox: { current: ((value: unknown) => void) | null } = { current: null };
    vi.spyOn(appAtomRegistry, "get").mockImplementation(
      () => ({ projection: currentProjection }) as never,
    );
    vi.spyOn(appAtomRegistry, "subscribe").mockImplementation(((
      _atom: unknown,
      fn: (v: unknown) => void,
    ) => {
      listenerBox.current = fn;
      return () => {
        listenerBox.current = null;
      };
    }) as never);
    const listener = vi.fn();
    const unsubscribe = subscribeThreadMetrics(ref, listener);
    const first = readThreadMetricsSnapshot(ref);
    expect(first?.cache?.isExact).toBe(false);
    expect(first?.cache?.latestHitRate).toBe(0.81);
    expect(first?.cache).not.toHaveProperty("sessionHitRate");
    currentProjection = { ...currentProjection };
    listenerBox.current?.({ projection: currentProjection });
    expect(readThreadMetricsSnapshot(ref)).toBe(first);
    expect(listener).not.toHaveBeenCalled();
    currentProjection = {
      ...currentProjection,
      providerTurns: currentProjection.providerTurns.map((turn) => ({
        ...turn,
        turnTokenUsage: { ...turn.turnTokenUsage!, cachedInputTokens: 90 },
      })),
    };
    listenerBox.current?.({ projection: currentProjection });
    expect(readThreadMetricsSnapshot(ref)?.cache?.latestHitRate).toBe(0.9);
    expect(listener).toHaveBeenCalledOnce();
    unsubscribe();
  });

  it("keeps referentially identical fallback snapshots across time after unsubscribing mid-burst", () => {
    vi.useFakeTimers();
    const baseMs = Date.parse("2026-12-01T00:00:00.000Z");
    vi.setSystemTime(baseMs);

    const ref = {
      environmentId: EnvironmentId.make("env-stability"),
      threadId: ThreadId.make("thread-stability"),
    };

    let currentProjection = makeStreamingProjection("");
    const listenerBox: { current: ((value: unknown) => void) | null } = { current: null };

    vi.spyOn(appAtomRegistry, "get").mockImplementation(
      () => ({ projection: currentProjection }) as never,
    );
    vi.spyOn(appAtomRegistry, "subscribe").mockImplementation(((
      _atom: unknown,
      fn: (v: unknown) => void,
    ) => {
      listenerBox.current = fn;
      return () => {
        listenerBox.current = null;
      };
    }) as never);

    // Subscribe and produce a live streaming burst.
    const unsubscribe = subscribeThreadMetrics(ref, () => {});
    vi.setSystemTime(baseMs + 500);
    currentProjection = makeStreamingProjection("a".repeat(120));
    listenerBox.current?.({ projection: currentProjection });

    vi.setSystemTime(baseMs + 1_200);
    currentProjection = makeStreamingProjection("a".repeat(260));
    listenerBox.current?.({ projection: currentProjection });

    const liveSnap = readThreadMetricsSnapshot(ref);
    expect(liveSnap?.isStreaming).toBe(true);
    expect(liveSnap?.currentTokPerSec).toBeGreaterThan(0);

    // Unsubscribe mid-burst, then read consecutive fallback snapshots 1ms and 50ms apart with
    // unchanged projection: Object.is identity MUST hold so useSyncExternalStore never loops.
    unsubscribe();
    vi.setSystemTime(baseMs + 1_201);
    const snapA = readThreadMetricsSnapshot(ref);
    vi.setSystemTime(baseMs + 1_250);
    const snapB = readThreadMetricsSnapshot(ref);

    expect(snapA).not.toBeNull();
    expect(Object.is(snapA, snapB)).toBe(true);
    expect(snapA?.currentTokPerSec).toBe(snapB?.currentTokPerSec);
  });

  it("coalesces rapid mid-stream updates in the throttle window and transitions stale without polling", () => {
    vi.useFakeTimers();
    const baseMs = Date.parse("2026-12-01T00:00:00.000Z");
    vi.setSystemTime(baseMs);

    const ref = {
      environmentId: EnvironmentId.make("env-throttle-stale"),
      threadId: ThreadId.make("thread-throttle-stale"),
    };

    let currentProjection = makeStreamingProjection("");
    const listenerBox: { current: ((value: unknown) => void) | null } = { current: null };

    vi.spyOn(appAtomRegistry, "get").mockImplementation(
      () => ({ projection: currentProjection }) as never,
    );
    vi.spyOn(appAtomRegistry, "subscribe").mockImplementation(((
      _atom: unknown,
      fn: (v: unknown) => void,
    ) => {
      listenerBox.current = fn;
      return () => {
        listenerBox.current = null;
      };
    }) as never);

    const listener = vi.fn();
    const unsubscribe = subscribeThreadMetrics(ref, listener);

    // First delta transitions prefill -> streaming immediately.
    vi.setSystemTime(baseMs + 300);
    currentProjection = makeStreamingProjection("a".repeat(80));
    listenerBox.current?.({ projection: currentProjection });
    expect(readThreadMetricsSnapshot(ref)?.isStreaming).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);

    // Rapid deltas within 100ms coalesce into a single observe+notify on timer fire.
    vi.setSystemTime(baseMs + 320);
    currentProjection = makeStreamingProjection("a".repeat(140));
    listenerBox.current?.({ projection: currentProjection });
    vi.setSystemTime(baseMs + 350);
    currentProjection = makeStreamingProjection("a".repeat(220));
    listenerBox.current?.({ projection: currentProjection });
    expect(listener).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(100);
    expect(listener).toHaveBeenCalledTimes(2);
    expect(readThreadMetricsSnapshot(ref)?.isStreaming).toBe(true);

    // After STALE_LIVE_MS (2000ms) with no further deltas, single-shot timer marks stream paused.
    vi.advanceTimersByTime(2_050);
    expect(readThreadMetricsSnapshot(ref)?.isStreaming).toBe(false);
    expect(readThreadMetricsSnapshot(ref)?.phase).toBe("tool");
    expect(listener).toHaveBeenCalledTimes(3);

    unsubscribe();
  });
});
