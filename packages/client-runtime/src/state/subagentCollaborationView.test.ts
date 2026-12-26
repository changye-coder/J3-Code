import { EnvironmentId, NodeId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2Run, OrchestrationV2Subagent, OrchestrationV2SubagentDispatchSummary, OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import type { ArchivedSubagentsByItemKey } from "./subagentArchive.ts";
import { localSubagentArchiveKey } from "./subagentArchive.ts";
import {
  deriveCollaborationFeed,
  deriveCollaborationFlow,
  deriveCollaborationOverview,
  filterCollaborationFeed,
  mergeCollaborationDispatches,
  type CollaborationMessageInput,
  type CollaborationProjectionInput,
} from "./subagentCollaborationView.ts";

const at = (iso: string) => DateTime.makeUnsafe(iso);
const parentThreadId = ThreadId.make("thread-parent");
const nowMs = Date.parse("2026-06-20T00:20:00.000Z");

function makeRun(
  id: string,
  ordinal: number,
  status: OrchestrationV2Run["status"],
  startedIso: string,
): OrchestrationV2Run {
  return {
    id: RunId.make(id),
    ordinal,
    status,
    requestedAt: at(startedIso),
    startedAt: at(startedIso),
    completedAt: null,
  } as unknown as OrchestrationV2Run;
}

function makeSubagent(
  overrides: Omit<Partial<OrchestrationV2Subagent>, "id"> & { readonly id: string },
): OrchestrationV2Subagent {
  const { id, ...rest } = overrides;
  return {
    id: NodeId.make(id),
    threadId: parentThreadId,
    runId: RunId.make("run-1"),
    parentNodeId: NodeId.make("node-root"),
    origin: "app_owned",
    createdBy: "agent",
    driver: ProviderDriverKind.make("codex"),
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerThreadId: null,
    childThreadId: ThreadId.make("thread-child-1"),
    nativeTaskRef: null,
    prompt: "Check build",
    title: "Worker",
    model: "gpt-5.4",
    status: "completed",
    result: null,
    startedAt: at("2026-06-20T00:00:00.000Z"),
    completedAt: at("2026-06-20T00:01:00.000Z"),
    updatedAt: at("2026-06-20T00:01:00.000Z"),
    ...rest,
  };
}

function makeShell(
  id: string,
  overrides: Partial<OrchestrationV2ThreadShell> = {},
): OrchestrationV2ThreadShell {
  return {
    createdBy: "agent",
    creationSource: "mcp",
    id: ThreadId.make(id),
    projectId: "project-1" as never,
    title: id,
    providerInstanceId: ProviderInstanceId.make("codex"),
    modelSelection: {
      instanceId: ProviderInstanceId.make("codex"),
      model: "gpt-5.4",
    },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    lineage: {
      rootThreadId: parentThreadId,
      parentThreadId,
      relationshipToParent: "subagent",
    },
    forkedFrom: null,
    activeProviderThreadId: null,
    latestRunId: RunId.make("child-run-1"),
    latestRunRequestedAt: at("2026-06-20T00:00:00.000Z"),
    latestRunStartedAt: at("2026-06-20T00:00:01.000Z"),
    latestRunCompletedAt: at("2026-06-20T00:01:00.000Z"),
    activeRunId: null,
    activityRunStartedAt: null,
    activityRunStatus: null,
    status: "idle",
    pendingRuntimeRequest: null,
    latestVisibleMessage: null,
    latestUserMessageAt: null,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    itemCount: 1,
    visibleItemCount: 1,
    createdAt: at("2026-06-20T00:00:00.000Z"),
    updatedAt: at("2026-06-20T00:01:00.000Z"),
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    deletedAt: null,
    ...overrides,
  };
}

function makeProjection(input: {
  readonly title?: string;
  readonly runs?: ReadonlyArray<OrchestrationV2Run>;
  readonly subagents?: ReadonlyArray<OrchestrationV2Subagent>;
  readonly messages?: ReadonlyArray<CollaborationMessageInput>;
  readonly botId?: string | null;
  readonly botSnapshot?: CollaborationProjectionInput["thread"]["botSnapshot"];
  readonly model?: string;
}): CollaborationProjectionInput {
  return {
    thread: {
      id: parentThreadId,
      title: input.title ?? "Fix auth",
      providerInstanceId: ProviderInstanceId.make("codex"),
      modelSelection: {
        instanceId: ProviderInstanceId.make("codex"),
        model: input.model ?? "gpt-5.4",
      },
      ...(input.botId === undefined ? {} : { botId: input.botId }),
      ...(input.botSnapshot === undefined ? {} : { botSnapshot: input.botSnapshot }),
    },
    runs: input.runs ?? [],
    subagents: input.subagents ?? [],
    messages: input.messages ?? [],
  };
}

describe("deriveCollaborationOverview", () => {
  it("restores dispatches and idle provenance outside the recent window without duplicating live tasks", () => {
    const childThreadId = ThreadId.make("thread-z-worker");
    const earlierTime = at("2026-06-20T00:03:00.000Z");
    const laterTime = at("2026-06-20T00:06:00.000Z");
    const first = makeSubagent({
      id: "z-original",
      childThreadId,
      startedAt: null,
      updatedAt: laterTime,
    });
    const second = makeSubagent({
      id: "b-resume",
      childThreadId,
      runId: RunId.make("run-2"),
      startedAt: earlierTime,
      updatedAt: earlierTime,
      status: "running",
    });
    const historicalWorker = makeSubagent({
      id: "a-history-only",
      childThreadId: ThreadId.make("thread-a-worker"),
      startedAt: at("2026-06-20T00:02:00.000Z"),
    });
    const summarize = (
      record: OrchestrationV2Subagent,
      createdAt: DateTime.Utc,
    ): OrchestrationV2SubagentDispatchSummary => ({
      ...record,
      createdAt,
      summary: "Historical dispatch",
      summaryKind: "prompt",
      effort: "high",
    });
    const subagents = mergeCollaborationDispatches(
      parentThreadId,
      [
        {
          ...second,
          status: "completed",
          completedAt: laterTime,
          updatedAt: laterTime,
          result: "Live result",
        },
      ],
      [
        summarize(historicalWorker, historicalWorker.startedAt!),
        summarize(second, earlierTime),
        summarize(first, at("2026-06-20T00:00:00.000Z")),
        { ...summarize(first, earlierTime), id: NodeId.make("rolled-back"), rolledBack: true },
      ],
    );
    const input = {
      projection: makeProjection({ subagents }),
      shells: [makeShell(childThreadId, { forkedFrom: { type: "node", nodeId: first.id } })],
      coordinatorDriverKind: ProviderDriverKind.make("codex"),
      nowMs,
    };
    const overview = deriveCollaborationOverview(input);
    expect(
      overview.buckets.idle.find((member) => member.childThreadId === childThreadId),
    ).toMatchObject({
      turnCount: 2,
      isResumableIdle: true,
      latest: { subagentId: second.id, result: "Live result" },
    });
    expect(
      deriveCollaborationFeed(input).flatMap((turn) =>
        turn.items
          .filter((item) => item.kind === "directive")
          .map((item) => [item.subagentId, item.memberTurnIndex]),
      ),
    ).toEqual([
      [first.id, 1],
      [historicalWorker.id, 1],
      [second.id, 2],
    ]);
    const flow = deriveCollaborationFlow(input);
    expect(flow.nodes.map(({ id, turnCount }) => [id, turnCount])).toEqual([
      ["coordinator", 0],
      [`thread:${childThreadId}`, 2],
      [`thread:${historicalWorker.childThreadId}`, 1],
    ]);
    expect(flow.timeline.coordinator.identity).toMatchObject({ driverKind: "codex", isBot: false });
    expect(flow.timeline.dispatches.map(({ id }) => id)).toEqual([
      first.id,
      historicalWorker.id,
      second.id,
    ]);
    expect(flow.timeline.dispatches.at(-1)).toMatchObject({
      workerKey: `thread:${childThreadId}`,
      parentWorkerKey: "coordinator",
      turnIndex: 2,
      totalWorkerTurns: 2,
      summary: "Live result",
      status: "completed",
    });
  });

  it("aggregates resumed turns by childThreadId and exposes turn records", () => {
    const childThreadId = ThreadId.make("thread-worker-a");
    const overview = deriveCollaborationOverview({
      projection: makeProjection({
        runs: [
          makeRun("run-1", 1, "completed", "2026-06-20T00:00:00.000Z"),
          makeRun("run-2", 2, "running", "2026-06-20T00:10:00.000Z"),
        ],
        subagents: [
          makeSubagent({
            id: "agent-1",
            runId: RunId.make("run-1"),
            childThreadId,
            prompt: "Fix login",
            model: "gpt-5.1",
            status: "completed",
            startedAt: at("2026-06-20T00:00:00.000Z"),
            completedAt: at("2026-06-20T00:05:00.000Z"),
            updatedAt: at("2026-06-20T00:05:00.000Z"),
          }),
          makeSubagent({
            id: "agent-2",
            runId: RunId.make("run-2"),
            childThreadId,
            prompt: "Continue login",
            model: "gpt-5.4",
            status: "running",
            startedAt: at("2026-06-20T00:10:00.000Z"),
            completedAt: null,
            updatedAt: at("2026-06-20T00:12:00.000Z"),
          }),
        ],
      }),
      nowMs,
    });

    expect(overview.buckets.working).toHaveLength(1);
    expect(overview.buckets.working[0]).toMatchObject({
      key: "thread:thread-worker-a",
      childThreadId,
      subagentId: NodeId.make("agent-2"),
      subagentIds: [NodeId.make("agent-1"), NodeId.make("agent-2")],
      turnCount: 2,
      status: "running",
      isActive: true,
      model: "gpt-5.4",
    });
    expect(overview.buckets.working[0]?.turns).toMatchObject([
      {
        subagentId: NodeId.make("agent-1"),
        turnIndex: 1,
        dispatchKind: "new",
        status: "completed",
        model: "gpt-5.1",
      },
      {
        subagentId: NodeId.make("agent-2"),
        turnIndex: 2,
        dispatchKind: "resume",
        status: "running",
        model: "gpt-5.4",
      },
    ]);
    expect(overview.counts).toEqual({
      needsAttention: 0,
      working: 1,
      idle: 0,
      completed: 0,
      failed: 0,
      total: 1,
      archived: 0,
    });
  });

  it("classifies the four buckets, coordinator state, and goal fallback", () => {
    const attentionShell = makeShell("thread-att", {
      status: "waiting",
      activityRunStatus: "waiting",
      pendingRuntimeRequest: {
        id: "req-1" as never,
        kind: "permission",
        createdAt: at("2026-06-20T00:02:00.000Z"),
      },
    });
    const idleShell = makeShell("thread-idle", {
      status: "idle",
      forkedFrom: { type: "node", nodeId: NodeId.make("agent-idle") },
      latestRunId: RunId.make("child-run-1"),
      latestRunCompletedAt: at("2026-06-20T00:05:00.000Z"),
    });
    const overview = deriveCollaborationOverview({
      projection: makeProjection({
        title: "   ",
        runs: [makeRun("run-1", 1, "running", "2026-06-20T00:00:00.000Z")],
        messages: [
          {
            role: "user",
            text: "Old goal\nDetails",
            createdAt: at("2026-06-20T00:00:00.000Z"),
            createdBy: "user",
          },
          {
            role: "user",
            text: "Implement **quota** summary\nSecond line",
            createdAt: at("2026-06-20T00:05:00.000Z"),
            createdBy: "user",
          },
        ],
        subagents: [
          makeSubagent({
            id: "agent-att",
            childThreadId: ThreadId.make("thread-att"),
            status: "waiting",
            completedAt: null,
            updatedAt: at("2026-06-20T00:02:00.000Z"),
          }),
          makeSubagent({
            id: "agent-work",
            childThreadId: ThreadId.make("thread-work"),
            status: "running",
            completedAt: null,
            updatedAt: at("2026-06-20T00:03:00.000Z"),
          }),
          makeSubagent({
            id: "agent-idle",
            childThreadId: ThreadId.make("thread-idle"),
            status: "idle",
            completedAt: null,
            updatedAt: at("2026-06-20T00:05:00.000Z"),
          }),
          makeSubagent({
            id: "agent-done",
            childThreadId: ThreadId.make("thread-done"),
            status: "completed",
            updatedAt: at("2026-06-20T00:04:00.000Z"),
          }),
          makeSubagent({
            id: "agent-fail",
            childThreadId: ThreadId.make("thread-fail"),
            status: "failed",
            updatedAt: at("2026-06-20T00:06:00.000Z"),
          }),
        ],
      }),
      shells: [attentionShell, idleShell],
      nowMs,
    });

    expect(overview.goal).toBe("Implement quota summary");
    expect(overview.coordinator).toMatchObject({
      id: "coordinator",
      threadId: parentThreadId,
      status: "running",
      isActive: true,
      identity: {
        kind: "coordinator",
        model: "gpt-5.4",
        providerInstanceId: "codex",
      },
    });
    expect(overview.buckets.needsAttention.map((member) => member.key)).toEqual([
      "thread:thread-att",
    ]);
    expect(overview.buckets.needsAttention[0]?.attention).toBe("approval");
    expect(overview.buckets.working.map((member) => member.key)).toEqual(["thread:thread-work"]);
    expect(overview.buckets.idle.map((member) => member.key)).toEqual(["thread:thread-idle"]);
    expect(overview.buckets.idle[0]?.isResumableIdle).toBe(true);
    expect(overview.buckets.settled.map((member) => member.key).sort()).toEqual([
      "thread:thread-done",
      "thread:thread-fail",
    ]);
    expect(overview.counts).toEqual({
      needsAttention: 1,
      working: 1,
      idle: 1,
      completed: 1,
      failed: 1,
      total: 5,
      archived: 0,
    });
  });

  it("keeps threadless subagents uniquely keyed", () => {
    const overview = deriveCollaborationOverview({
      projection: makeProjection({
        subagents: [
          makeSubagent({
            id: "native-1",
            childThreadId: null,
            origin: "provider_native",
            status: "completed",
          }),
          makeSubagent({
            id: "native-2",
            childThreadId: null,
            origin: "provider_native",
            status: "failed",
          }),
        ],
      }),
      nowMs,
    });
    expect(overview.buckets.settled.map((member) => member.key).sort()).toEqual([
      "subagent:native-1",
      "subagent:native-2",
    ]);
  });

  it("classifies resumable idle workers by shell eligibility while keeping turn outcomes", () => {
    const usableShell = (
      id: string,
      taskId: string,
      extra: Partial<OrchestrationV2ThreadShell> = {},
    ) =>
      makeShell(id, {
        forkedFrom: { type: "node", nodeId: NodeId.make(taskId) },
        latestRunId: RunId.make("child-run-1"),
        latestRunStartedAt: at("2026-06-20T00:01:00.000Z"),
        latestRunCompletedAt: at("2026-06-20T00:02:00.000Z"),
        updatedAt: at("2026-06-20T00:02:00.000Z"),
        ...extra,
      });
    const completedChild = ThreadId.make("thread-res-completed");
    const failedChild = ThreadId.make("thread-res-failed");
    const overview = deriveCollaborationOverview({
      projection: makeProjection({
        subagents: [
          makeSubagent({
            id: "agent-res-completed",
            childThreadId: completedChild,
            status: "completed",
            startedAt: at("2026-06-20T00:00:00.000Z"),
            completedAt: at("2026-06-20T00:02:00.000Z"),
            updatedAt: at("2026-06-20T00:02:00.000Z"),
          }),
          makeSubagent({
            id: "agent-res-failed",
            childThreadId: failedChild,
            status: "failed",
            result: "boom",
            startedAt: at("2026-06-20T00:00:00.000Z"),
            completedAt: at("2026-06-20T00:02:00.000Z"),
            updatedAt: at("2026-06-20T00:02:00.000Z"),
          }),
          makeSubagent({
            id: "agent-no-shell",
            childThreadId: ThreadId.make("thread-no-shell"),
            status: "completed",
          }),
          makeSubagent({
            id: "agent-no-prov",
            childThreadId: ThreadId.make("thread-no-prov"),
            status: "completed",
          }),
          makeSubagent({
            id: "agent-auto",
            childThreadId: ThreadId.make("thread-auto"),
            status: "completed",
          }),
          makeSubagent({
            id: "agent-active",
            childThreadId: ThreadId.make("thread-active"),
            status: "running",
            completedAt: null,
            updatedAt: at("2026-06-20T00:03:00.000Z"),
          }),
        ],
      }),
      shells: [
        usableShell("thread-res-completed", "agent-res-completed"),
        usableShell("thread-res-failed", "agent-res-failed"),
        makeShell("thread-no-prov"),
        usableShell("thread-auto", "agent-auto", {
          limitRecovery: {
            runId: RunId.make("child-run-1"),
            resetAt: "2026-06-20T01:00:00.000Z",
            autoResume: true,
          },
        }),
        usableShell("thread-active", "agent-active", {
          status: "running",
          activityRunStatus: "running",
          activityRunStartedAt: at("2026-06-20T00:02:00.000Z"),
          latestRunCompletedAt: null,
          updatedAt: at("2026-06-20T00:03:00.000Z"),
        }),
      ],
      nowMs,
    });

    const idleByKey = new Map(overview.buckets.idle.map((member) => [member.key, member]));
    expect([...idleByKey.keys()].sort()).toEqual([
      "thread:thread-res-completed",
      "thread:thread-res-failed",
    ]);
    expect(idleByKey.get("thread:thread-res-completed")).toMatchObject({
      isResumableIdle: true,
      status: "completed",
    });
    expect(idleByKey.get("thread:thread-res-failed")).toMatchObject({
      isResumableIdle: true,
      status: "failed",
    });
    expect(overview.buckets.working.map((member) => member.key)).toEqual(["thread:thread-active"]);
    expect(overview.buckets.settled.map((member) => member.key).sort()).toEqual([
      "thread:thread-auto",
      "thread:thread-no-prov",
      "thread:thread-no-shell",
    ]);
    expect(overview.counts).toEqual({
      needsAttention: 0,
      working: 1,
      idle: 2,
      completed: 3,
      failed: 0,
      total: 6,
      archived: 0,
    });
    const counts = overview.counts;
    expect(
      counts.needsAttention + counts.working + counts.idle + counts.completed + counts.failed,
    ).toBe(counts.total);
  });
});

describe("deriveCollaborationFeed", () => {
  it("groups dispatches by turn, cleans text, and filters active/error items", () => {
    const childThreadId = ThreadId.make("thread-worker-a");
    const input = {
      projection: makeProjection({
        runs: [
          makeRun("run-1", 1, "completed", "2026-06-20T00:00:00.000Z"),
          makeRun("run-2", 2, "running", "2026-06-20T00:10:00.000Z"),
        ],
        subagents: [
          makeSubagent({
            id: "agent-1",
            runId: RunId.make("run-1"),
            childThreadId,
            prompt:
              "Requested model gpt-5.4; the provider reported running medium.\n# Inspect\n- **Fix** [auth](https://example.com) with `code`\nLine 3\nLine 4",
            status: "completed",
            result: "All **done**\n- Second line",
            startedAt: at("2026-06-20T00:00:00.000Z"),
            completedAt: at("2026-06-20T00:05:00.000Z"),
            updatedAt: at("2026-06-20T00:05:00.000Z"),
          }),
          makeSubagent({
            id: "agent-2",
            runId: RunId.make("run-1"),
            childThreadId: ThreadId.make("thread-worker-b"),
            title: "Worker Two",
            prompt: "",
            promptOmitted: true,
            status: "failed",
            result: "Error: **boom**\n- Line 2",
            startedAt: at("2026-06-20T00:01:00.000Z"),
            completedAt: at("2026-06-20T00:02:00.000Z"),
            updatedAt: at("2026-06-20T00:02:00.000Z"),
          }),
          makeSubagent({
            id: "agent-3",
            runId: RunId.make("run-2"),
            childThreadId,
            prompt: "Resume work",
            status: "running",
            progress: "Halfway through",
            startedAt: at("2026-06-20T00:10:00.000Z"),
            completedAt: null,
            updatedAt: at("2026-06-20T00:12:00.000Z"),
          }),
        ],
      }),
      nowMs,
    };
    const feed = deriveCollaborationFeed(input);
    expect(feed.map((turn) => [turn.turnOrdinal, turn.dispatchCount])).toEqual([
      [1, 2],
      [2, 1],
    ]);
    expect(feed[0]?.startedAt).toBe("2026-06-20T00:00:00.000Z");

    const run1Items = feed[0]!.items;
    const directive1 = run1Items.find((item) => item.id === "directive:agent-1");
    expect(directive1).toMatchObject({
      kind: "directive",
      dispatchKind: "new",
      memberTurnIndex: 1,
      model: "gpt-5.4",
      timestamp: "2026-06-20T00:00:00.000Z",
      isCompacted: false,
      fullText:
        "Requested model gpt-5.4; the provider reported running medium.\n# Inspect\n- **Fix** [auth](https://example.com) with `code`\nLine 3\nLine 4",
      preview: "Inspect\nFix auth with code\nLine 3",
      remoteChild: null,
    });
    const directive2 = run1Items.find((item) => item.id === "directive:agent-2");
    expect(directive2).toMatchObject({
      kind: "directive",
      isCompacted: true,
      fullText: "",
      preview: "Worker Two",
      remoteChild: null,
    });
    expect(run1Items.find((item) => item.id === "report:agent-1")).toMatchObject({
      kind: "report",
      status: "completed",
      preview: "All done\nSecond line",
      fullText: "All **done**\n- Second line",
      remoteChild: null,
    });
    expect(run1Items.find((item) => item.id === "report:agent-2")).toMatchObject({
      kind: "report",
      status: "failed",
      preview: "Error: boom\nLine 2",
      fullText: "Error: **boom**\n- Line 2",
      remoteChild: null,
    });

    const run2Items = feed[1]!.items;
    expect(run2Items.find((item) => item.id === "directive:agent-3")).toMatchObject({
      dispatchKind: "resume",
      memberTurnIndex: 2,
    });
    expect(run2Items.find((item) => item.id === "report:agent-3")).toMatchObject({
      status: "working",
      progress: "Halfway through",
      preview: "Halfway through",
      fullText: null,
      elapsedMs: 10 * 60 * 1000,
    });

    const filtered = filterCollaborationFeed(feed, "active_and_errors");
    expect(filtered.map((turn) => [turn.turnOrdinal, turn.dispatchCount])).toEqual([
      [1, 1],
      [2, 1],
    ]);
    expect(filtered.flatMap((turn) => turn.items.map((item) => item.subagentId))).toEqual([
      "agent-2",
      "agent-2",
      "agent-3",
      "agent-3",
    ]);
    expect(filterCollaborationFeed(feed, "all")).toBe(feed);
  });

  it("renumbers visible turns contiguously while keeping run ids and original run order", () => {
    const feed = deriveCollaborationFeed({
      projection: makeProjection({
        runs: [
          makeRun("run-1", 1, "completed", "2026-06-20T00:00:00.000Z"),
          makeRun("run-2", 2, "completed", "2026-06-20T00:01:00.000Z"),
          makeRun("run-4", 4, "completed", "2026-06-20T00:04:00.000Z"),
          makeRun("run-7", 7, "running", "2026-06-20T00:07:00.000Z"),
        ],
        subagents: [
          makeSubagent({
            id: "agent-a",
            runId: RunId.make("run-2"),
            childThreadId: ThreadId.make("thread-worker-a"),
            prompt: "First",
            status: "completed",
            startedAt: at("2026-06-20T00:01:00.000Z"),
            completedAt: at("2026-06-20T00:02:00.000Z"),
            updatedAt: at("2026-06-20T00:02:00.000Z"),
          }),
          makeSubagent({
            id: "agent-b",
            runId: RunId.make("run-4"),
            childThreadId: ThreadId.make("thread-worker-b"),
            prompt: "Second",
            status: "failed",
            result: "boom",
            startedAt: at("2026-06-20T00:04:00.000Z"),
            completedAt: at("2026-06-20T00:05:00.000Z"),
            updatedAt: at("2026-06-20T00:05:00.000Z"),
          }),
          makeSubagent({
            id: "agent-c",
            runId: RunId.make("run-7"),
            childThreadId: ThreadId.make("thread-worker-c"),
            prompt: "Third",
            status: "running",
            progress: "halfway",
            startedAt: at("2026-06-20T00:07:00.000Z"),
            completedAt: null,
            updatedAt: at("2026-06-20T00:08:00.000Z"),
          }),
        ],
      }),
      nowMs,
    });

    expect(feed.map((turn) => [turn.turnOrdinal, turn.runId, turn.dispatchCount])).toEqual([
      [1, "run-2", 1],
      [2, "run-4", 1],
      [3, "run-7", 1],
    ]);
    for (const turn of feed) {
      expect(turn.items.length).toBeGreaterThan(0);
      expect(turn.items.every((item) => item.turnOrdinal === turn.turnOrdinal)).toBe(true);
      expect(turn.items.every((item) => item.runId === turn.runId)).toBe(true);
    }

    const filtered = filterCollaborationFeed(feed, "active_and_errors");
    expect(filtered.map((turn) => [turn.turnOrdinal, turn.runId])).toEqual([
      [2, "run-4"],
      [3, "run-7"],
    ]);
    expect(
      filtered.every((turn) => turn.items.every((i) => i.turnOrdinal === turn.turnOrdinal)),
    ).toBe(true);
  });

  it("isolates a queued follow-up from the active representative turn progress", () => {
    const childThreadId = ThreadId.make("thread-queued");
    const feed = deriveCollaborationFeed({
      projection: makeProjection({
        runs: [
          makeRun("run-1", 1, "running", "2026-06-20T00:00:00.000Z"),
          makeRun("run-2", 2, "running", "2026-06-20T00:05:00.000Z"),
        ],
        subagents: [
          makeSubagent({
            id: "agent-first",
            runId: RunId.make("run-1"),
            childThreadId,
            status: "running",
            progress: "First is running",
            startedAt: at("2026-06-20T00:00:00.000Z"),
            completedAt: null,
            updatedAt: at("2026-06-20T00:01:00.000Z"),
          }),
          makeSubagent({
            id: "agent-queued",
            runId: RunId.make("run-2"),
            childThreadId,
            status: "pending",
            startedAt: at("2026-06-20T00:05:00.000Z"),
            completedAt: null,
            updatedAt: at("2026-06-20T00:05:00.000Z"),
          }),
        ],
      }),
      nowMs,
    });

    expect(feed[0]?.items.find((item) => item.id === "report:agent-first")).toMatchObject({
      status: "working",
      progress: "First is running",
      preview: "First is running",
    });
    expect(feed[1]?.items.find((item) => item.id === "report:agent-queued")).toMatchObject({
      status: "working",
      progress: null,
      preview: null,
      fullText: null,
    });
  });

  it("does not inherit a previous delegation result for a newer manual child run", () => {
    const childThreadId = ThreadId.make("thread-manual");
    const feed = deriveCollaborationFeed({
      projection: makeProjection({
        runs: [makeRun("run-1", 1, "completed", "2026-06-20T00:00:00.000Z")],
        subagents: [
          makeSubagent({
            id: "agent-delegated",
            childThreadId,
            prompt: "Do work",
            status: "completed",
            result: "Old delegation result",
            startedAt: at("2026-06-20T00:00:00.000Z"),
            completedAt: at("2026-06-20T00:05:00.000Z"),
            updatedAt: at("2026-06-20T00:05:00.000Z"),
          }),
        ],
      }),
      shells: [
        makeShell("thread-manual", {
          forkedFrom: { type: "node", nodeId: NodeId.make("agent-delegated") },
          status: "running",
          activityRunStatus: "running",
          activityRunStartedAt: at("2026-06-20T00:10:00.000Z"),
          latestRunRequestedAt: at("2026-06-20T00:10:00.000Z"),
          latestRunStartedAt: at("2026-06-20T00:10:00.000Z"),
          latestRunCompletedAt: null,
          updatedAt: at("2026-06-20T00:12:00.000Z"),
        }),
      ],
      nowMs,
    });

    expect(feed[0]?.items.find((item) => item.id === "report:agent-delegated")).toMatchObject({
      status: "working",
      progress: null,
      preview: null,
      fullText: null,
    });
  });

  it("carries remoteChild on feed items and aligns reopened remote status with overview", () => {
    const remoteChild = {
      environmentId: EnvironmentId.make("remote-env"),
      threadId: ThreadId.make("remote-thread"),
      label: "Remote host",
    };
    const input = {
      projection: makeProjection({
        runs: [makeRun("run-1", 1, "completed", "2026-06-20T00:00:00.000Z")],
        subagents: [
          makeSubagent({
            id: "agent-remote",
            childThreadId: null,
            remoteChild,
            prompt: "Remote work",
            status: "completed",
            result: "Remote result",
            startedAt: at("2026-06-20T00:00:00.000Z"),
            completedAt: at("2026-06-20T00:05:00.000Z"),
            updatedAt: at("2026-06-20T00:05:00.000Z"),
          }),
        ],
      }),
      nowMs,
    };
    const settled = deriveCollaborationFeed(input);
    expect(settled[0]?.items.find((item) => item.id === "directive:agent-remote")).toMatchObject({
      remoteChild,
    });
    expect(settled[0]?.items.find((item) => item.id === "report:agent-remote")).toMatchObject({
      status: "completed",
      remoteChild,
      fullText: "Remote result",
    });

    const reopenedRemoteTaskIds = new Set([NodeId.make("agent-remote")]);
    const reopened = deriveCollaborationFeed({ ...input, reopenedRemoteTaskIds });
    expect(reopened[0]?.items.find((item) => item.id === "report:agent-remote")).toMatchObject({
      status: "working",
      remoteChild,
      fullText: null,
    });
    const overview = deriveCollaborationOverview({ ...input, reopenedRemoteTaskIds });
    expect(overview.buckets.working[0]).toMatchObject({
      key: "remote:remote-env:remote-thread",
      status: "running",
      remoteChild,
    });
  });
});

describe("deriveCollaborationFlow", () => {
  it("builds nested topology and marks edges active only for working members", () => {
    const childThreadId = ThreadId.make("thread-child-a");
    const grandchildId = ThreadId.make("thread-grandchild");
    const flow = deriveCollaborationFlow({
      projection: makeProjection({
        subagents: [
          makeSubagent({
            id: "agent-a",
            childThreadId,
            status: "running",
            startedAt: at("2026-06-20T00:00:00.000Z"),
            completedAt: null,
            updatedAt: at("2026-06-20T00:01:00.000Z"),
          }),
          makeSubagent({
            id: "agent-b",
            childThreadId: ThreadId.make("thread-child-b"),
            status: "completed",
            updatedAt: at("2026-06-20T00:02:00.000Z"),
          }),
        ],
      }),
      shells: [
        makeShell("thread-child-a", {
          status: "running",
          activityRunStatus: "running",
          activityRunStartedAt: at("2026-06-20T00:00:00.000Z"),
          latestRunCompletedAt: null,
        }),
        makeShell("thread-grandchild", {
          lineage: {
            rootThreadId: parentThreadId,
            parentThreadId: childThreadId,
            relationshipToParent: "subagent",
          },
          status: "running",
          activityRunStatus: "running",
          activityRunStartedAt: at("2026-06-20T00:01:00.000Z"),
          latestRunCompletedAt: null,
        }),
      ],
      nowMs,
    });

    const node = (id: string) => flow.nodes.find((entry) => entry.id === id);
    expect(node("coordinator")).toMatchObject({ depth: 0, parentId: null });
    expect(node("thread:thread-child-a")).toMatchObject({
      depth: 1,
      parentId: "coordinator",
      isActive: true,
      turnCount: 1,
    });
    expect(node("thread:thread-child-b")).toMatchObject({
      depth: 1,
      parentId: "coordinator",
      isActive: false,
    });
    expect(node(`thread:${grandchildId}`)).toMatchObject({
      depth: 2,
      parentId: "thread:thread-child-a",
      isActive: true,
    });
    expect(flow.edges).toContainEqual({
      id: "edge:coordinator->thread:thread-child-a",
      fromId: "coordinator",
      toId: "thread:thread-child-a",
      turnCount: 1,
      status: "running",
      isActive: true,
      needsAttention: false,
    });
    const grandchildEdge = flow.edges.find((edge) => edge.toId === `thread:${grandchildId}`);
    expect(grandchildEdge?.fromId).toBe("thread:thread-child-a");
    expect(grandchildEdge?.isActive).toBe(true);
    const settledEdge = flow.edges.find((edge) => edge.toId === "thread:thread-child-b");
    expect(settledEdge?.isActive).toBe(false);
  });

  it("breaks parent cycles and keeps every node reachable from the coordinator", () => {
    const flow = deriveCollaborationFlow({
      projection: makeProjection({
        subagents: [
          makeSubagent({
            id: "agent-cycle-a",
            childThreadId: ThreadId.make("cycle-a"),
            status: "completed",
          }),
          makeSubagent({
            id: "agent-cycle-b",
            childThreadId: ThreadId.make("cycle-b"),
            status: "completed",
          }),
        ],
      }),
      shells: [
        makeShell("cycle-a", {
          lineage: {
            rootThreadId: parentThreadId,
            parentThreadId: ThreadId.make("cycle-b"),
            relationshipToParent: "subagent",
          },
        }),
        makeShell("cycle-b", {
          lineage: {
            rootThreadId: parentThreadId,
            parentThreadId: ThreadId.make("cycle-a"),
            relationshipToParent: "subagent",
          },
        }),
      ],
      nowMs,
    });
    const byId = new Map(flow.nodes.map((node) => [node.id, node]));
    for (const node of flow.nodes) {
      let cursor: string | null = node.id;
      const seen = new Set<string>();
      while (cursor !== "coordinator") {
        expect(cursor).not.toBeNull();
        expect(seen.has(cursor!)).toBe(false);
        seen.add(cursor!);
        cursor = byId.get(cursor!)?.parentId ?? null;
      }
    }
    expect(byId.has("thread:cycle-a")).toBe(true);
    expect(byId.has("thread:cycle-b")).toBe(true);
    expect(flow.edges.every((edge) => edge.isActive === false)).toBe(true);
  });

  it("keeps pending edges static and surfaces attention on the edge", () => {
    const pendingChild = ThreadId.make("thread-pending");
    const attentionChild = ThreadId.make("thread-attention");
    const flow = deriveCollaborationFlow({
      projection: makeProjection({
        subagents: [
          makeSubagent({
            id: "agent-pending",
            childThreadId: pendingChild,
            status: "pending",
            completedAt: null,
            updatedAt: at("2026-06-20T00:01:00.000Z"),
          }),
          makeSubagent({
            id: "agent-attention",
            childThreadId: attentionChild,
            status: "waiting",
            completedAt: null,
            updatedAt: at("2026-06-20T00:02:00.000Z"),
          }),
        ],
      }),
      shells: [
        makeShell("thread-attention", {
          status: "waiting",
          activityRunStatus: "waiting",
          pendingRuntimeRequest: {
            id: "req-attention" as never,
            kind: "permission",
            createdAt: at("2026-06-20T00:02:00.000Z"),
          },
        }),
      ],
      nowMs,
    });
    const pendingEdge = flow.edges.find((edge) => edge.toId === `thread:${pendingChild}`);
    expect(pendingEdge).toMatchObject({
      status: "pending",
      isActive: false,
      needsAttention: false,
    });
    const attentionEdge = flow.edges.find((edge) => edge.toId === `thread:${attentionChild}`);
    expect(attentionEdge).toMatchObject({
      status: "waiting",
      isActive: true,
      needsAttention: true,
    });
  });

  it("includes workflow member branches and descendants in the flow graph", () => {
    const alphaId = ThreadId.make("thread-wf-alpha");
    const betaId = ThreadId.make("thread-wf-beta");
    const grandchildId = ThreadId.make("thread-wf-grandchild");
    const flow = deriveCollaborationFlow({
      projection: makeProjection({
        subagents: [
          makeSubagent({
            id: "workflow-coordinator",
            childThreadId: null,
            origin: "provider_native",
            title: "Workflow",
            prompt: "Run workflow",
            status: "running",
            startedAt: at("2026-06-20T00:00:00.000Z"),
            completedAt: null,
            updatedAt: at("2026-06-20T00:01:00.000Z"),
            workflow: {
              name: "Plan",
              phases: [{ index: 0, title: "Alpha" }],
              agents: [
                {
                  index: 0,
                  label: "alpha",
                  childThreadId: alphaId,
                  state: "running",
                  phaseIndex: 0,
                  phaseTitle: "Alpha",
                  model: "gpt-5.4",
                },
                {
                  index: 1,
                  label: "beta",
                  childThreadId: betaId,
                  state: "completed",
                  phaseIndex: 0,
                  phaseTitle: "Alpha",
                },
              ],
            },
          }),
        ],
      }),
      shells: [
        makeShell("thread-wf-alpha", {
          status: "running",
          activityRunStatus: "running",
          activityRunStartedAt: at("2026-06-20T00:00:00.000Z"),
          latestRunCompletedAt: null,
        }),
        makeShell("thread-wf-beta", { status: "idle" }),
        makeShell("thread-wf-grandchild", {
          lineage: {
            rootThreadId: parentThreadId,
            parentThreadId: alphaId,
            relationshipToParent: "subagent",
          },
          status: "running",
          activityRunStatus: "running",
          activityRunStartedAt: at("2026-06-20T00:01:00.000Z"),
          latestRunCompletedAt: null,
        }),
      ],
      nowMs,
    });
    const node = (id: string) => flow.nodes.find((entry) => entry.id === id);
    expect(node("subagent:workflow-coordinator")).toMatchObject({
      depth: 1,
      parentId: "coordinator",
    });
    expect(node(`thread:${alphaId}`)).toMatchObject({
      depth: 2,
      parentId: "subagent:workflow-coordinator",
      status: "running",
      isActive: true,
    });
    expect(node(`thread:${betaId}`)).toMatchObject({
      depth: 2,
      parentId: "subagent:workflow-coordinator",
      status: "completed",
    });
    expect(node(`thread:${grandchildId}`)).toMatchObject({
      depth: 3,
      parentId: `thread:${alphaId}`,
    });
    expect(flow.edges.find((edge) => edge.toId === `thread:${alphaId}`)).toMatchObject({
      fromId: "subagent:workflow-coordinator",
      status: "running",
      isActive: true,
    });
    expect(flow.timeline.dispatches).toHaveLength(4);
    expect(flow.timeline.dispatches).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "workflow-coordinator", parentWorkerKey: "coordinator" }),
        expect.objectContaining({
          workerKey: `thread:${alphaId}`,
          parentWorkerKey: "subagent:workflow-coordinator",
          status: "running",
        }),
      ]),
    );
    expect(flow.timeline.dispatches.at(-1)).toMatchObject({
      workerKey: `thread:${grandchildId}`,
      parentWorkerKey: `thread:${alphaId}`,
      startedAt: "2026-06-20T00:01:00.000Z",
    });

    // Overview must not duplicate workflow members or workflow-member descendants into top-level buckets.
    const overview = deriveCollaborationOverview({
      projection: makeProjection({
        subagents: [
          makeSubagent({
            id: "workflow-coordinator",
            childThreadId: null,
            origin: "provider_native",
            title: "Workflow",
            prompt: "Run workflow",
            status: "running",
            startedAt: at("2026-06-20T00:00:00.000Z"),
            completedAt: null,
            updatedAt: at("2026-06-20T00:01:00.000Z"),
            workflow: {
              name: "Plan",
              phases: [{ index: 0, title: "Alpha" }],
              agents: [
                {
                  index: 0,
                  label: "alpha",
                  childThreadId: alphaId,
                  state: "running",
                  phaseIndex: 0,
                  phaseTitle: "Alpha",
                  model: "gpt-5.4",
                },
                {
                  index: 1,
                  label: "beta",
                  childThreadId: betaId,
                  state: "completed",
                  phaseIndex: 0,
                  phaseTitle: "Alpha",
                },
              ],
            },
          }),
        ],
      }),
      shells: [
        makeShell("thread-wf-alpha", {
          status: "running",
          activityRunStatus: "running",
          activityRunStartedAt: at("2026-06-20T00:00:00.000Z"),
          latestRunCompletedAt: null,
        }),
        makeShell("thread-wf-beta", { status: "idle" }),
        makeShell("thread-wf-grandchild", {
          lineage: {
            rootThreadId: parentThreadId,
            parentThreadId: alphaId,
            relationshipToParent: "subagent",
          },
          status: "running",
          activityRunStatus: "running",
          activityRunStartedAt: at("2026-06-20T00:01:00.000Z"),
          latestRunCompletedAt: null,
        }),
      ],
      nowMs,
    });
    expect(overview.counts.total).toBe(1);
    expect(overview.buckets.working.map((member) => member.key)).toEqual([
      "subagent:workflow-coordinator",
    ]);
    expect(overview.buckets.settled).toEqual([]);
  });

  it("leaves compacted settled report previews null so UI shows compacted-history copy", () => {
    const feed = deriveCollaborationFeed({
      projection: makeProjection({
        runs: [makeRun("run-1", 1, "completed", "2026-06-20T00:00:00.000Z")],
        subagents: [
          makeSubagent({
            id: "compacted-worker",
            runId: RunId.make("run-1"),
            title: "Audit worker",
            prompt: "Audit changes",
            status: "completed",
            result: null,
            resultOmitted: true,
            startedAt: at("2026-06-20T00:00:00.000Z"),
            completedAt: at("2026-06-20T00:01:00.000Z"),
            updatedAt: at("2026-06-20T00:01:00.000Z"),
          }),
        ],
      }),
      nowMs,
    });
    const report = feed[0]?.items.find((item) => item.id === "report:compacted-worker");
    expect(report).toMatchObject({
      kind: "report",
      isCompacted: true,
      preview: null,
      fullText: null,
    });
  });

  it("carries remoteChild on flow nodes", () => {
    const remoteChild = {
      environmentId: EnvironmentId.make("remote-env"),
      threadId: ThreadId.make("remote-thread"),
      label: "Remote host",
    };
    const flow = deriveCollaborationFlow({
      projection: makeProjection({
        subagents: [
          makeSubagent({
            id: "agent-remote",
            childThreadId: null,
            remoteChild,
            status: "running",
            completedAt: null,
            updatedAt: at("2026-06-20T00:02:00.000Z"),
          }),
        ],
      }),
      nowMs,
    });
    expect(flow.nodes.find((node) => node.id === "remote:remote-env:remote-thread")).toMatchObject({
      remoteChild,
      depth: 1,
      parentId: "coordinator",
    });
    expect(flow.nodes.find((node) => node.id === "coordinator")?.remoteChild).toBeNull();
  });
});

describe("collaboration archive watermarks", () => {
  it("hides archived members and resurfaces them when a new turn arrives", () => {
    const childThreadId = ThreadId.make("thread-archived");
    const archivedByItemKey: ArchivedSubagentsByItemKey = {
      [localSubagentArchiveKey(childThreadId)]: {
        activityAtMs: Date.parse("2026-06-20T00:10:00.000Z"),
        subagentId: "agent-1",
        latestRunId: "child-run-1",
      },
    };
    const baseShell = makeShell("thread-archived", {
      latestRunId: RunId.make("child-run-1"),
      latestRunStartedAt: at("2026-06-20T00:01:00.000Z"),
      latestRunCompletedAt: at("2026-06-20T00:05:00.000Z"),
      updatedAt: at("2026-06-20T00:05:00.000Z"),
    });
    const archivedInput = {
      projection: makeProjection({
        subagents: [
          makeSubagent({
            id: "agent-1",
            childThreadId,
            status: "completed",
            startedAt: at("2026-06-20T00:00:00.000Z"),
            completedAt: at("2026-06-20T00:05:00.000Z"),
            updatedAt: at("2026-06-20T00:05:00.000Z"),
          }),
        ],
      }),
      shells: [baseShell],
      archivedByItemKey,
      nowMs,
    };
    const archivedOverview = deriveCollaborationOverview(archivedInput);
    expect(archivedOverview.buckets.settled).toHaveLength(0);
    expect(archivedOverview.archived.map((member) => member.key)).toEqual([
      "thread:thread-archived",
    ]);
    expect(archivedOverview.counts).toMatchObject({ total: 0, archived: 1 });
    expect(deriveCollaborationFeed(archivedInput)).toEqual([]);

    const resurfacedInput = {
      projection: makeProjection({
        runs: [
          makeRun("run-1", 1, "completed", "2026-06-20T00:00:00.000Z"),
          makeRun("run-2", 2, "completed", "2026-06-20T00:20:00.000Z"),
        ],
        subagents: [
          makeSubagent({
            id: "agent-1",
            runId: RunId.make("run-1"),
            childThreadId,
            status: "completed",
            startedAt: at("2026-06-20T00:00:00.000Z"),
            completedAt: at("2026-06-20T00:05:00.000Z"),
            updatedAt: at("2026-06-20T00:05:00.000Z"),
          }),
          makeSubagent({
            id: "agent-2",
            runId: RunId.make("run-2"),
            childThreadId,
            status: "completed",
            startedAt: at("2026-06-20T00:20:00.000Z"),
            completedAt: at("2026-06-20T00:22:00.000Z"),
            updatedAt: at("2026-06-20T00:22:00.000Z"),
          }),
        ],
      }),
      shells: [
        {
          ...baseShell,
          latestRunId: RunId.make("child-run-2"),
          latestRunStartedAt: at("2026-06-20T00:20:00.000Z"),
          latestRunCompletedAt: at("2026-06-20T00:22:00.000Z"),
          updatedAt: at("2026-06-20T00:22:00.000Z"),
        },
      ],
      archivedByItemKey,
      nowMs,
    };
    const resurfaced = deriveCollaborationOverview(resurfacedInput);
    expect(resurfaced.archived).toHaveLength(0);
    expect(resurfaced.buckets.settled).toHaveLength(1);
    expect(resurfaced.buckets.settled[0]?.turnCount).toBe(2);
    expect(resurfaced.counts.archived).toBe(0);
    const feed = deriveCollaborationFeed(resurfacedInput);
    const feedSubagentIds = feed.flatMap((turn) =>
      turn.items.filter((item) => item.kind === "directive").map((item) => item.subagentId),
    );
    expect(feedSubagentIds).toEqual(["agent-1", "agent-2"]);
  });
});

describe("collaboration bot identity projection", () => {
  const updatedAt = "2026-12-14T00:00:00.000Z";

  it("projects a coordinator Bot from its historical snapshot even after live edits", () => {
    const overview = deriveCollaborationOverview({
      projection: makeProjection({
        botId: "lead-bot",
        botSnapshot: {
          name: "Old Lead",
          role: "Project lead",
          avatarPresetId: "claude",
          badgeText: "前",
          accentColor: "#123456",
        },
      }),
      bots: {
        "lead-bot": {
          id: "lead-bot",
          name: "New Lead",
          role: "Chief",
          roleKind: "lead",
          enabled: true,
          favorited: false,
          modelBinding: "fixed",
          modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gemini-2.5" },
          memoryMode: "persistent",
          avatar: { mode: "model" },
          specialties: [],
          mountedSkills: [],
          updatedAt,
        },
      },
      nowMs,
    });
    expect(overview.coordinator.identity).toMatchObject({
      kind: "coordinator",
      label: "Old Lead",
      role: "Project lead",
      botId: "lead-bot",
      avatarPresetId: "claude",
      badgeText: "前",
      accentColor: "#123456",
      avatarUrl: null,
    });
  });

  it("falls back to the live Bot registry when a thread has no snapshot", () => {
    const overview = deriveCollaborationOverview({
      projection: makeProjection({ botId: "lead-bot", model: "gemini-2.5" }),
      bots: {
        "lead-bot": {
          id: "lead-bot",
          name: "Live Lead",
          role: "Project lead",
          roleKind: "lead",
          enabled: true,
          favorited: false,
          modelBinding: "fixed",
          modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gemini-2.5" },
          memoryMode: "persistent",
          avatar: { mode: "model" },
          specialties: [],
          mountedSkills: [],
          updatedAt,
        },
      },
      nowMs,
    });
    expect(overview.coordinator.identity).toMatchObject({
      label: "Live Lead",
      role: "Project lead",
      botId: "lead-bot",
      avatarPresetId: "gemini",
    });
  });

  it("projects subagent Bot snapshots and auto-numbers duplicate avatars across the panel", () => {
    const overview = deriveCollaborationOverview({
      projection: makeProjection({
        runs: [makeRun("run-1", 1, "completed", "2026-06-20T00:00:00.000Z")],
        botId: "lead-bot",
        botSnapshot: {
          name: "Lead",
          role: "Project lead",
          avatarPresetId: "claude",
        },
        subagents: [
          makeSubagent({
            id: "agent-bot",
            botId: "review-bot",
            botSnapshot: {
              name: "Reviewer",
              role: "Independent reviewer",
              avatarPresetId: "claude",
            },
            childThreadId: ThreadId.make("thread-reviewer"),
          }),
          makeSubagent({
            id: "agent-plain",
            childThreadId: ThreadId.make("thread-plain"),
            updatedAt: at("2026-06-20T00:03:00.000Z"),
          }),
        ],
      }),
      nowMs,
    });
    expect(overview.coordinator.identity).toMatchObject({
      label: "Lead",
      role: "Project lead",
      badgeText: "1",
    });
    const allMembers = [...overview.buckets.settled, ...overview.archived];
    const reviewer = allMembers.find((member) => member.key === "thread:thread-reviewer");
    expect(reviewer?.identity).toMatchObject({
      label: "Reviewer",
      role: "Independent reviewer",
      botId: "review-bot",
      avatarPresetId: "claude",
      badgeText: "2",
    });
    const plain = allMembers.find((member) => member.key === "thread:thread-plain");
    expect(plain?.identity).toMatchObject({
      avatarPresetId: null,
      badgeText: null,
    });
  });

  it("keeps an explicit subagent badge while numbering the unbadged twin", () => {
    const overview = deriveCollaborationOverview({
      projection: makeProjection({
        botId: "lead-bot",
        botSnapshot: {
          name: "Lead",
          role: "Project lead",
          avatarPresetId: "claude",
        },
        subagents: [
          makeSubagent({
            id: "agent-bot",
            botId: "review-bot",
            botSnapshot: {
              name: "Reviewer",
              role: "Independent reviewer",
              avatarPresetId: "claude",
              badgeText: "审",
            },
            childThreadId: ThreadId.make("thread-reviewer"),
          }),
        ],
      }),
      nowMs,
    });
    expect(overview.coordinator.identity.badgeText).toBe("1");
    const reviewer = overview.buckets.settled.find(
      (member) => member.key === "thread:thread-reviewer",
    );
    expect(reviewer?.identity.badgeText).toBe("审");
  });
});

describe("collaboration feed historical coordinator identity", () => {
  it("uses coordinatorBotSnapshot or the matching run snapshot and never the current thread Bot", () => {
    const coordinatorSnapshot = {
      name: "Historical Lead",
      role: "Project lead",
      avatarPresetId: "claude" as const,
      badgeText: "前",
      accentColor: "#123456",
    };
    const runSnapshot = {
      name: "Run Lead",
      role: "Worker",
      avatarPresetId: "gemini" as const,
    };
    const projection = makeProjection({
      botId: "lead-bot",
      botSnapshot: {
        name: "Current Lead",
        role: "Project lead",
        avatarPresetId: "deepseek",
      },
      runs: [
        {
          ...makeRun("run-1", 1, "completed", "2026-06-20T00:00:00.000Z"),
          botId: "historical-bot",
          botSnapshot: runSnapshot,
        },
        makeRun("run-2", 2, "completed", "2026-06-20T00:10:00.000Z"),
      ],
      subagents: [
        makeSubagent({
          id: "agent-direct-snapshot",
          runId: RunId.make("run-1"),
          coordinatorBotSnapshot: coordinatorSnapshot,
          childThreadId: ThreadId.make("thread-direct"),
        }),
        makeSubagent({
          id: "agent-run-snapshot",
          runId: RunId.make("run-1"),
          childThreadId: ThreadId.make("thread-run"),
        }),
        makeSubagent({
          id: "agent-thread-fallback",
          runId: RunId.make("run-2"),
          childThreadId: ThreadId.make("thread-fallback"),
        }),
      ],
    });

    const feed = deriveCollaborationFeed({ projection, nowMs });
    const items = feed.flatMap((turn) => turn.items);
    const directive = (id: string) => items.find((item) => item.id === `directive:${id}`);
    const report = (id: string) => items.find((item) => item.id === `report:${id}`);

    expect(directive("agent-direct-snapshot")?.from).toMatchObject({
      label: "Historical Lead",
      role: "Project lead",
      avatarPresetId: "claude",
      badgeText: "前",
      accentColor: "#123456",
      botId: "historical-bot",
    });
    expect(report("agent-direct-snapshot")?.to).toMatchObject({
      label: "Historical Lead",
      avatarPresetId: "claude",
    });
    expect(directive("agent-run-snapshot")?.from).toMatchObject({
      label: "Run Lead",
      role: "Worker",
      avatarPresetId: "gemini",
      botId: "historical-bot",
    });
    expect(report("agent-run-snapshot")?.to).toMatchObject({
      label: "Run Lead",
      avatarPresetId: "gemini",
    });
    expect(directive("agent-thread-fallback")?.from).toMatchObject({
      label: "Coordinator",
      role: "coordinator",
      model: "gpt-5.4",
      avatarUrl: null,
      botId: null,
      avatarPresetId: null,
      badgeText: null,
      accentColor: null,
    });
    expect(directive("agent-thread-fallback")?.from).not.toMatchObject({
      label: "Current Lead",
    });
    expect(report("agent-thread-fallback")?.to).toMatchObject({
      label: "Coordinator",
      role: "coordinator",
      botId: null,
      avatarPresetId: null,
      avatarUrl: null,
    });
  });
});
