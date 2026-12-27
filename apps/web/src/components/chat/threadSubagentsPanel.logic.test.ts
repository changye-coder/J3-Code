import { deriveCollaborationOverview } from "@t3tools/client-runtime/state/subagent-collaboration-view";
import { NodeId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2Subagent } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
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

  it("ignores remote members when collecting local participating quota inputs", () => {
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
  });
});
