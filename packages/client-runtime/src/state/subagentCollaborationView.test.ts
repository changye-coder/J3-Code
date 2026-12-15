import {
  NodeId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type OrchestrationV2Run,
  type OrchestrationV2Subagent,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import type { ArchivedSubagentsByItemKey } from "./subagentArchive.ts";
import { localSubagentArchiveKey } from "./subagentArchive.ts";
import {
  deriveCollaborationFeed,
  deriveCollaborationFlow,
  deriveCollaborationOverview,
  filterCollaborationFeed,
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
}): CollaborationProjectionInput {
  return {
    thread: {
      id: parentThreadId,
      title: input.title ?? "Fix auth",
      providerInstanceId: ProviderInstanceId.make("codex"),
      modelSelection: {
        instanceId: ProviderInstanceId.make("codex"),
        model: "gpt-5.4",
      },
    },
    runs: input.runs ?? [],
    subagents: input.subagents ?? [],
    messages: input.messages ?? [],
  };
}

describe("deriveCollaborationOverview", () => {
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
              "Requested model gpt-5.4; the provider reported running medium.\n# Inspect\n**Fix** [auth](https://example.com)\nLine 3\nLine 4",
            status: "completed",
            result: "All **done**\nSecond line",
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
            result: "Error: **boom**\nLine 2",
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
      fullText: "Inspect\nFix auth\nLine 3\nLine 4",
      preview: "Inspect\nFix auth\nLine 3",
    });
    const directive2 = run1Items.find((item) => item.id === "directive:agent-2");
    expect(directive2).toMatchObject({
      kind: "directive",
      isCompacted: true,
      fullText: "",
      preview: "Worker Two",
    });
    expect(run1Items.find((item) => item.id === "report:agent-1")).toMatchObject({
      kind: "report",
      status: "completed",
      preview: "All done\nSecond line",
      fullText: "All done\nSecond line",
    });
    expect(run1Items.find((item) => item.id === "report:agent-2")).toMatchObject({
      kind: "report",
      status: "failed",
      preview: "Error: boom\nLine 2",
      fullText: "Error: boom\nLine 2",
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
    const archivedOverview = deriveCollaborationOverview({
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
    });
    expect(archivedOverview.buckets.settled).toHaveLength(0);
    expect(archivedOverview.archived.map((member) => member.key)).toEqual([
      "thread:thread-archived",
    ]);
    expect(archivedOverview.counts).toMatchObject({ total: 0, archived: 1 });

    const resurfaced = deriveCollaborationOverview({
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
    });
    expect(resurfaced.archived).toHaveLength(0);
    expect(resurfaced.buckets.settled).toHaveLength(1);
    expect(resurfaced.buckets.settled[0]?.turnCount).toBe(2);
    expect(resurfaced.counts.archived).toBe(0);
  });
});
