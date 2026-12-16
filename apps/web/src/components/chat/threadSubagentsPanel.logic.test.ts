import {
  deriveCollaborationFlow,
  deriveCollaborationOverview,
} from "@t3tools/client-runtime/state/subagent-collaboration-view";
import {
  NodeId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type OrchestrationV2Run,
  type OrchestrationV2Subagent,
  type ServerProvider,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  deriveFlowGraphLayout,
  deriveParticipatingQuotaInputs,
  nextCompactQuotaRefreshMs,
  resolveCollaboratorModelDisplay,
  toCollaborationProjectionInput,
} from "./threadSubagentsPanel.logic";

const at = (iso: string) => DateTime.makeUnsafe(iso);

describe("threadSubagentsPanel.logic (collaboration view helpers)", () => {
  it("normalizes partial projections and missing messages/modelSelection safely", () => {
    const threadId = ThreadId.make("thread-main");
    const input = toCollaborationProjectionInput({
      threadId,
      projection: {
        thread: {
          id: threadId,
          title: "Main goal",
        },
      },
      currentShell: null,
    });
    expect(input.thread.id).toBe(threadId);
    expect(input.thread.title).toBe("Main goal");
    expect(input.runs).toEqual([]);
    expect(input.subagents).toEqual([]);
    expect(input.messages).toEqual([]);
  });

  it("collects participating provider instances and model slugs preferring active members", () => {
    const codexId = ProviderInstanceId.make("codex");
    const claudeId = ProviderInstanceId.make("claude");
    const { participatingInstanceIds, participatingModelSlugs } = deriveParticipatingQuotaInputs({
      goal: "Ship feature",
      coordinator: {
        id: "coordinator",
        threadId: ThreadId.make("main"),
        identity: {
          kind: "coordinator",
          label: "Coordinator",
          role: "coordinator",
          providerInstanceId: codexId,
          driverKind: null,
          model: "gpt-5.4",
          effort: "high",
        },
        status: "idle",
        isActive: false,
      },
      buckets: {
        needsAttention: [],
        working: [
          {
            key: "thread:w1",
            identity: {
              kind: "subagent",
              label: "Worker 1",
              role: "researcher",
              providerInstanceId: codexId,
              driverKind: ProviderDriverKind.make("codex"),
              model: "gpt-5.4-mini",
              effort: null,
            },
            childThreadId: ThreadId.make("w1"),
            remoteChild: null,
            parentThreadId: ThreadId.make("main"),
            subagentId: NodeId.make("s1"),
            subagentIds: [NodeId.make("s1")],
            turnCount: 1,
            turns: [],
            latest: {
              subagentId: NodeId.make("s1"),
              status: "running",
              progress: null,
              result: null,
              error: null,
              preview: null,
              startedAt: null,
              completedAt: null,
              updatedAt: null,
              elapsedMs: null,
            },
            status: "running",
            isActive: true,
            needsAttention: false,
            attention: null,
            archived: false,
            isResumableIdle: false,
            branch: null,
            model: "gpt-5.4-mini",
            effort: null,
          },
        ],
        idle: [],
        settled: [
          {
            key: "thread:w2",
            identity: {
              kind: "subagent",
              label: "Worker 2",
              role: "reviewer",
              providerInstanceId: claudeId,
              driverKind: ProviderDriverKind.make("claudeAgent"),
              model: "claude-sonnet-4-5",
              effort: "medium",
            },
            childThreadId: ThreadId.make("w2"),
            remoteChild: null,
            parentThreadId: ThreadId.make("main"),
            subagentId: NodeId.make("s2"),
            subagentIds: [NodeId.make("s2")],
            turnCount: 1,
            turns: [],
            latest: {
              subagentId: NodeId.make("s2"),
              status: "completed",
              progress: null,
              result: null,
              error: null,
              preview: null,
              startedAt: null,
              completedAt: null,
              updatedAt: null,
              elapsedMs: null,
            },
            status: "completed",
            isActive: false,
            needsAttention: false,
            attention: null,
            archived: false,
            isResumableIdle: false,
            branch: null,
            model: "claude-sonnet-4-5",
            effort: "medium",
          },
        ],
      },
      archived: [],
      counts: {
        needsAttention: 0,
        working: 1,
        idle: 0,
        completed: 1,
        failed: 0,
        total: 2,
        archived: 0,
      },
    });

    expect([...participatingInstanceIds]).toEqual([codexId, claudeId]);
    expect(participatingModelSlugs.get(codexId)).toEqual(["gpt-5.4-mini", "gpt-5.4"]);
    expect(participatingModelSlugs.get(claudeId)).toEqual(["claude-sonnet-4-5"]);
  });

  it("computes the next compact quota refresh boundary at staleness or reset", () => {
    const codexId = ProviderInstanceId.make("codex");
    const claudeId = ProviderInstanceId.make("claude");
    const disabledId = ProviderInstanceId.make("disabled");
    const nowMs = Date.parse("2026-06-20T00:05:00.000Z");

    const providers = [
      {
        instanceId: codexId,
        driver: ProviderDriverKind.make("codex"),
        enabled: true,
        models: [],
        usageLimits: {
          checkedAt: "2026-06-20T00:04:00.000Z",
          needsUsageAccess: false,
          unavailable: false,
          windows: [
            {
              id: "primary",
              label: "5h",
              usedPercent: 20,
              resetsAt: "2026-06-20T03:00:00.000Z",
            },
          ],
        },
      },
      {
        instanceId: claudeId,
        driver: ProviderDriverKind.make("claudeAgent"),
        enabled: true,
        models: [],
        usageLimits: {
          // Already stale (>30m before nowMs), so only its earlier reset should schedule.
          checkedAt: "2026-06-19T23:00:00.000Z",
          needsUsageAccess: false,
          unavailable: false,
          windows: [
            {
              id: "five_hour",
              label: "5h",
              usedPercent: 50,
              resetsAt: "2026-06-20T00:20:00.000Z",
            },
          ],
        },
      },
      {
        instanceId: disabledId,
        driver: ProviderDriverKind.make("codex"),
        enabled: false,
        models: [],
        usageLimits: {
          checkedAt: "2026-06-20T00:04:50.000Z",
          needsUsageAccess: false,
          unavailable: false,
          windows: [
            {
              id: "primary",
              label: "5h",
              usedPercent: 10,
              resetsAt: "2026-06-20T00:06:00.000Z",
            },
          ],
        },
      },
    ] as unknown as ReadonlyArray<ServerProvider>;

    // claude's 00:20:00 reset is earlier than codex's 00:34:00.001 staleness threshold.
    expect(
      nextCompactQuotaRefreshMs({
        providers,
        participatingInstanceIds: new Set([codexId]),
        nowMs,
      }),
    ).toBe(Date.parse("2026-06-20T00:20:00.000Z"));

    // After claude resets, codex's 30m staleness boundary (00:34:00.001) is next.
    expect(
      nextCompactQuotaRefreshMs({
        providers,
        participatingInstanceIds: new Set([codexId]),
        nowMs: Date.parse("2026-06-20T00:20:00.000Z"),
      }),
    ).toBe(Date.parse("2026-06-20T00:04:00.000Z") + 30 * 60 * 1000 + 1);

    // After codex resets at 03:00:00, no future boundary remains.
    expect(
      nextCompactQuotaRefreshMs({
        providers,
        participatingInstanceIds: new Set([codexId]),
        nowMs: Date.parse("2026-06-20T03:00:00.000Z"),
      }),
    ).toBeNull();
  });

  it("formats model display from provider catalog shortName or slug fallback", () => {
    const codexId = ProviderInstanceId.make("codex");
    const providers = [
      {
        instanceId: codexId,
        driver: ProviderDriverKind.make("codex"),
        models: [
          {
            slug: "gpt-5.4",
            name: "GPT-5.4",
            shortName: "GPT-5.4",
          },
        ],
      },
    ] as unknown as ReadonlyArray<ServerProvider>;

    expect(
      resolveCollaboratorModelDisplay(
        {
          providerInstanceId: codexId,
          driverKind: ProviderDriverKind.make("codex"),
          model: "gpt-5.4",
          effort: "high",
        },
        providers,
      ),
    ).toEqual({ modelLabel: "GPT-5.4", effort: "high" });

    expect(
      resolveCollaboratorModelDisplay(
        {
          providerInstanceId: null,
          driverKind: null,
          model: "claude-sonnet-4-5",
          effort: null,
        },
        undefined,
      ),
    ).toEqual({ modelLabel: "Claude Sonnet 4.5", effort: null });
  });

  it("computes depth-indented SVG layout for nested collaboration flow nodes and edges", () => {
    const parentThreadId = ThreadId.make("parent");
    const workerThreadId = ThreadId.make("worker-1");
    const grandchildThreadId = ThreadId.make("grandchild-1");
    const codexId = ProviderInstanceId.make("codex");

    const flow = deriveCollaborationFlow({
      projection: {
        thread: {
          id: parentThreadId,
          title: "Coordinate refactor",
          providerInstanceId: codexId,
          modelSelection: { instanceId: codexId, model: "gpt-5.4" },
        },
        runs: [
          {
            id: RunId.make("run-1"),
            ordinal: 1,
            status: "running",
            requestedAt: at("2026-06-20T00:00:00.000Z"),
            startedAt: at("2026-06-20T00:00:00.000Z"),
            completedAt: null,
          } as unknown as OrchestrationV2Run,
        ],
        subagents: [
          {
            id: NodeId.make("w1-t1"),
            threadId: parentThreadId,
            runId: RunId.make("run-1"),
            parentNodeId: NodeId.make("root"),
            origin: "app_owned",
            createdBy: "agent",
            driver: ProviderDriverKind.make("codex"),
            providerInstanceId: codexId,
            providerThreadId: null,
            childThreadId: workerThreadId,
            nativeTaskRef: null,
            prompt: "Pass 1",
            title: "Worker 1",
            model: "gpt-5.4",
            status: "completed",
            result: "Done 1",
            startedAt: at("2026-06-20T00:00:01.000Z"),
            completedAt: at("2026-06-20T00:00:10.000Z"),
            updatedAt: at("2026-06-20T00:00:10.000Z"),
          } as unknown as OrchestrationV2Subagent,
          {
            id: NodeId.make("w1-t2"),
            threadId: parentThreadId,
            runId: RunId.make("run-1"),
            parentNodeId: NodeId.make("root"),
            origin: "app_owned",
            createdBy: "agent",
            driver: ProviderDriverKind.make("codex"),
            providerInstanceId: codexId,
            providerThreadId: null,
            childThreadId: workerThreadId,
            nativeTaskRef: null,
            prompt: "Pass 2",
            title: "Worker 1",
            model: "gpt-5.4",
            status: "running",
            result: null,
            startedAt: at("2026-06-20T00:00:11.000Z"),
            completedAt: null,
            updatedAt: at("2026-06-20T00:00:12.000Z"),
          } as unknown as OrchestrationV2Subagent,
          {
            id: NodeId.make("gc-1"),
            threadId: parentThreadId,
            runId: RunId.make("run-1"),
            parentNodeId: NodeId.make("w1-t2"),
            origin: "app_owned",
            createdBy: "agent",
            driver: ProviderDriverKind.make("codex"),
            providerInstanceId: codexId,
            providerThreadId: null,
            childThreadId: grandchildThreadId,
            nativeTaskRef: null,
            prompt: "Inspect tests",
            title: "Grandchild",
            model: "gpt-5.4-mini",
            status: "completed",
            result: "Green",
            startedAt: at("2026-06-20T00:00:12.000Z"),
            completedAt: at("2026-06-20T00:00:20.000Z"),
            updatedAt: at("2026-06-20T00:00:20.000Z"),
          } as unknown as OrchestrationV2Subagent,
        ],
        messages: [],
      },
      nowMs: Date.parse("2026-06-20T00:00:30.000Z"),
    });

    const layout = deriveFlowGraphLayout(flow);
    expect(layout.nodes.map((entry) => entry.node.id)).toEqual([
      "coordinator",
      `thread:${workerThreadId}`,
      `thread:${grandchildThreadId}`,
    ]);
    expect(layout.nodes[0]!.x).toBeLessThan(layout.nodes[1]!.x);
    expect(layout.nodes[1]!.x).toBeLessThan(layout.nodes[2]!.x);
    expect(layout.nodes[0]!.y).toBeLessThan(layout.nodes[1]!.y);
    expect(layout.nodes[1]!.y).toBeLessThan(layout.nodes[2]!.y);

    const workerEdge = layout.edges.find((entry) => entry.edge.toId === `thread:${workerThreadId}`);
    const grandchildEdge = layout.edges.find(
      (entry) => entry.edge.toId === `thread:${grandchildThreadId}`,
    );
    expect(workerEdge?.edge.turnCount).toBe(2);
    expect(workerEdge?.edge.isActive).toBe(true);
    expect(grandchildEdge?.edge.turnCount).toBe(1);
    expect(grandchildEdge?.edge.isActive).toBe(false);
    expect(layout.height).toBeGreaterThan(0);
  });

  it("ignores remote members when collecting local participating quota inputs and keeps deep flow edges attached", () => {
    const parentThreadId = ThreadId.make("thread-parent-deep");
    const codexId = ProviderInstanceId.make("codex");
    const remoteInstanceId = ProviderInstanceId.make("claudeAgent");
    const overview = deriveCollaborationOverview({
      projection: {
        thread: {
          id: parentThreadId,
          title: "Deep task",
          providerInstanceId: codexId,
          modelSelection: { instanceId: codexId, model: "gpt-5.4" },
        },
        runs: [],
        subagents: [
          {
            id: NodeId.make("remote-1"),
            threadId: parentThreadId,
            runId: null,
            parentNodeId: null,
            origin: "app_owned",
            createdBy: "agent",
            driver: ProviderDriverKind.make("claudeAgent"),
            providerInstanceId: remoteInstanceId,
            providerThreadId: null,
            childThreadId: null,
            remoteChild: {
              environmentId: "remote-env" as never,
              threadId: ThreadId.make("remote-thread"),
              label: "Remote box",
            },
            nativeTaskRef: null,
            prompt: "Run remotely",
            title: "Remote worker",
            model: "claude-sonnet-5-5",
            status: "running",
            result: null,
            startedAt: at("2026-06-20T00:00:00.000Z"),
            completedAt: null,
            updatedAt: at("2026-06-20T00:00:05.000Z"),
          } as unknown as OrchestrationV2Subagent,
        ],
        messages: [],
      },
      nowMs: Date.parse("2026-06-20T00:00:10.000Z"),
    });
    const quotaInputs = deriveParticipatingQuotaInputs(overview);
    expect(quotaInputs.participatingInstanceIds.has(codexId)).toBe(true);
    expect(quotaInputs.participatingInstanceIds.has(remoteInstanceId)).toBe(false);

    const deepFlow = deriveCollaborationFlow({
      projection: {
        thread: {
          id: parentThreadId,
          title: "Deep task",
          providerInstanceId: codexId,
          modelSelection: { instanceId: codexId, model: "gpt-5.4" },
        },
        runs: [],
        subagents: [1, 2, 3, 4, 5].map(
          (level) =>
            ({
              id: NodeId.make(`n-${level}`),
              threadId: parentThreadId,
              runId: null,
              parentNodeId: level === 1 ? null : NodeId.make(`n-${level - 1}`),
              origin: "app_owned",
              createdBy: "agent",
              driver: ProviderDriverKind.make("codex"),
              providerInstanceId: codexId,
              providerThreadId: null,
              childThreadId: ThreadId.make(`t-${level}`),
              nativeTaskRef: null,
              prompt: `Level ${level}`,
              title: `Level ${level}`,
              model: "gpt-5.4",
              status: "completed",
              result: "ok",
              startedAt: at("2026-06-20T00:00:00.000Z"),
              completedAt: at("2026-06-20T00:00:05.000Z"),
              updatedAt: at("2026-06-20T00:00:05.000Z"),
            }) as unknown as OrchestrationV2Subagent,
        ),
        messages: [],
      },
      nowMs: Date.parse("2026-06-20T00:00:10.000Z"),
    });
    const deepLayout = deriveFlowGraphLayout(deepFlow);
    const level4 = deepLayout.nodes.find((entry) => entry.node.id === "thread:t-4")!;
    const level5 = deepLayout.nodes.find((entry) => entry.node.id === "thread:t-5")!;
    const deepEdge = deepLayout.edges.find((entry) => entry.edge.toId === "thread:t-5")!;
    expect(level4.x).toBe(level5.x);
    expect(deepEdge.path).toContain(`M ${level4.x + 12} ${level4.y + level4.height}`);
    expect(deepEdge.endX).toBe(level5.x + 12);
    expect(deepEdge.endY).toBe(level5.y);
  });
});
