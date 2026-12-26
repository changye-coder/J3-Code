import { describe, expect, it } from "vite-plus/test";
import { EnvironmentId, NodeId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2Subagent, OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";

import {
  buildSubagentArchiveSnapshot,
  isSubagentArchived,
  localSubagentArchiveKey,
  partitionThreadSubagentsOverview,
  remoteSubagentArchiveKey,
  sanitizeArchivedSubagentsByThreadKey,
} from "./subagentArchive.ts";
import { deriveThreadSubagentsOverview } from "./threadSubagents.ts";

const at = (iso: string) => DateTime.makeUnsafe(iso);

const parentThreadId = ThreadId.make("thread-parent");

function makeSubagent(
  overrides: Omit<Partial<OrchestrationV2Subagent>, "id"> & { readonly id: string },
): OrchestrationV2Subagent {
  const { id, ...rest } = overrides;
  return {
    id: NodeId.make(id),
    threadId: parentThreadId,
    runId: RunId.make("run-1"),
    parentNodeId: NodeId.make("node-parent"),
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

function makeChildShell(
  id: string,
  overrides: Partial<OrchestrationV2ThreadShell> = {},
): OrchestrationV2ThreadShell {
  return {
    createdBy: "agent",
    creationSource: "mcp",
    id: ThreadId.make(id),
    projectId: ProjectId.make("project-1"),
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

describe("subagentArchive", () => {
  it("never allows archiving or hiding running, queued, waiting, or approval/input-pending subagents", () => {
    const childId = ThreadId.make("child-busy");
    const key = localSubagentArchiveKey(childId);
    const archivedEntries = {
      [key]: {
        activityAtMs: DateTime.toEpochMillis(at("2026-06-20T00:05:00.000Z")),
        subagentId: "agent-1",
        latestRunId: "child-run-1",
      },
    };

    for (const activeStatus of [
      "running",
      "pending",
      "queued",
      "waiting",
      "preparing",
      "blocked",
    ]) {
      const snapshot = buildSubagentArchiveSnapshot({
        status: activeStatus,
        subagent: makeSubagent({ id: "agent-1", childThreadId: childId, status: "running" }),
      });
      expect(snapshot.canArchive).toBe(false);
      expect(isSubagentArchived(archivedEntries, key, snapshot)).toBe(false);
    }

    const approvalShell = makeChildShell(childId, {
      status: "idle",
      pendingRuntimeRequest: {
        id: "req-1" as never,
        kind: "approval",
        title: "Approve command",
      } as never,
    });
    const approvalSnapshot = buildSubagentArchiveSnapshot({
      status: "completed",
      subagent: makeSubagent({ id: "agent-1", childThreadId: childId, status: "completed" }),
      childShell: approvalShell,
    });
    expect(approvalSnapshot.canArchive).toBe(false);
    expect(isSubagentArchived(archivedEntries, key, approvalSnapshot)).toBe(false);

    const userInputShell = makeChildShell(childId, {
      status: "idle",
      pendingRuntimeRequest: {
        id: "req-2" as never,
        kind: "user_input",
        title: "Answer question",
      } as never,
    });
    const inputSnapshot = buildSubagentArchiveSnapshot({
      status: "completed",
      subagent: makeSubagent({ id: "agent-1", childThreadId: childId, status: "completed" }),
      childShell: userInputShell,
    });
    expect(inputSnapshot.canArchive).toBe(false);
    expect(isSubagentArchived(archivedEntries, key, inputSnapshot)).toBe(false);
  });

  it("stays archived across shell hydration and thread visits, but reappears on a new round of activity", () => {
    const childId = ThreadId.make("child-retry");
    const key = localSubagentArchiveKey(childId);
    const failedAgent = makeSubagent({
      id: "agent-failed-1",
      childThreadId: childId,
      status: "failed",
      startedAt: at("2026-06-20T00:00:00.000Z"),
      completedAt: at("2026-06-20T00:01:00.000Z"),
      updatedAt: at("2026-06-20T00:01:00.000Z"),
    });

    // Archive before childShell has loaded (e.g. from ThreadRelationshipsControl).
    const archivedBeforeShell = buildSubagentArchiveSnapshot({
      status: "failed",
      subagent: failedAgent,
      childShell: null,
    });
    expect(archivedBeforeShell.canArchive).toBe(true);
    const archived = { [key]: archivedBeforeShell.watermark };

    // Later childShell hydrates for the same run (even with slight completion clock skew or visit updatedAt bump).
    const hydratedSameRun = buildSubagentArchiveSnapshot({
      status: "failed",
      subagent: failedAgent,
      childShell: makeChildShell(childId, {
        latestRunId: RunId.make("child-run-1"),
        latestRunRequestedAt: at("2026-06-20T00:00:00.000Z"),
        latestRunStartedAt: at("2026-06-20T00:00:01.000Z"),
        latestRunCompletedAt: at("2026-06-20T00:01:00.050Z"),
        updatedAt: at("2026-06-20T00:10:00.000Z"),
      }),
    });
    expect(isSubagentArchived(archived, key, hydratedSameRun)).toBe(true);

    // Direct follow-up run in the same child thread starts after the archive watermark and finishes.
    const directNewRound = buildSubagentArchiveSnapshot({
      status: "completed",
      subagent: failedAgent,
      childShell: makeChildShell(childId, {
        latestRunId: RunId.make("child-run-2"),
        latestRunRequestedAt: at("2026-06-20T00:02:00.000Z"),
        latestRunStartedAt: at("2026-06-20T00:02:01.000Z"),
        latestRunCompletedAt: at("2026-06-20T00:03:00.000Z"),
        updatedAt: at("2026-06-20T00:03:00.000Z"),
      }),
    });
    expect(isSubagentArchived(archived, key, directNewRound)).toBe(false);

    // Parent delegates a follow-up task (new subagent record id) to the same child thread.
    const delegatedFollowUp = buildSubagentArchiveSnapshot({
      status: "completed",
      subagent: makeSubagent({
        id: "agent-followup-2",
        childThreadId: childId,
        status: "completed",
        startedAt: at("2026-06-20T00:04:00.000Z"),
        completedAt: at("2026-06-20T00:05:00.000Z"),
        updatedAt: at("2026-06-20T00:05:00.000Z"),
      }),
      childShell: null,
    });
    expect(isSubagentArchived(archived, key, delegatedFollowUp)).toBe(false);
  });

  it("partitions overview rows, removes archived failures from visible summary counts, and protects active subtrees", () => {
    const doneChild = ThreadId.make("child-done");
    const failedChild = ThreadId.make("child-failed");
    const parentWithActiveChild = ThreadId.make("child-parent-finished");
    const activeGrandchild = ThreadId.make("child-grandchild-active");

    const shells: OrchestrationV2ThreadShell[] = [
      makeChildShell(doneChild, { status: "idle" }),
      makeChildShell(failedChild, { status: "failed" }),
      makeChildShell(parentWithActiveChild, { status: "idle" }),
      makeChildShell(activeGrandchild, {
        lineage: {
          rootThreadId: parentThreadId,
          parentThreadId: parentWithActiveChild,
          relationshipToParent: "subagent",
        },
        activityRunStatus: "running",
        activityRunStartedAt: at("2026-06-20T00:02:00.000Z"),
        status: "running",
      }),
    ];
    const overview = deriveThreadSubagentsOverview({
      currentThreadId: parentThreadId,
      projection: {
        runs: [],
        subagents: [
          makeSubagent({ id: "a-done", childThreadId: doneChild, status: "completed" }),
          makeSubagent({ id: "a-failed", childThreadId: failedChild, status: "failed" }),
          makeSubagent({
            id: "a-parent",
            childThreadId: parentWithActiveChild,
            status: "completed",
          }),
        ],
      },
      shells,
    });
    const shellsById = new Map(shells.map((shell) => [shell.id, shell]));

    const initial = partitionThreadSubagentsOverview({
      overview,
      archivedByItemKey: undefined,
      shellsById,
    });
    expect(initial.archivableRowKeys.has(localSubagentArchiveKey(failedChild))).toBe(true);
    expect(initial.archivableRowKeys.has(localSubagentArchiveKey(doneChild))).toBe(true);
    // Parent finished, but its nested grandchild is running -> cannot archive.
    expect(initial.archivableRowKeys.has(localSubagentArchiveKey(parentWithActiveChild))).toBe(
      false,
    );

    const failedKey = localSubagentArchiveKey(failedChild);
    const archivedFailed = partitionThreadSubagentsOverview({
      overview,
      archivedByItemKey: { [failedKey]: initial.rowWatermarks.get(failedKey)! },
      shellsById,
    });
    expect(archivedFailed.visibleRows.map((row) => row.key)).not.toContain(failedKey);
    expect(archivedFailed.archivedRows.map((row) => row.key)).toEqual([failedKey]);
    expect(archivedFailed.visibleStatuses).not.toContain("failed");
    expect(archivedFailed.visibleTotalCount).toBe(3);
    expect(archivedFailed.archivedCount).toBe(1);
  });

  it("does not restore on rename or visit after a direct run failed before starting, but restores on a new run", () => {
    const childId = ThreadId.make("child-prestart-fail");
    const key = localSubagentArchiveKey(childId);
    const subagent = makeSubagent({
      id: "a-initial",
      childThreadId: childId,
      status: "completed",
      startedAt: at("2026-06-20T00:00:00.000Z"),
      completedAt: at("2026-06-20T00:01:00.000Z"),
      updatedAt: at("2026-06-20T00:01:00.000Z"),
    });

    // Direct child-run-2 failed before starting: no startedAt/completedAt, so reconciliation falls back to shell.updatedAt.
    const failedBeforeStartShell = makeChildShell(childId, {
      latestRunId: RunId.make("child-run-2"),
      latestRunRequestedAt: at("2026-06-20T00:02:00.000Z"),
      latestRunStartedAt: null,
      latestRunCompletedAt: null,
      status: "failed",
      updatedAt: at("2026-06-20T00:02:00.000Z"),
    });
    const overviewAtArchive = deriveThreadSubagentsOverview({
      currentThreadId: parentThreadId,
      projection: { runs: [], subagents: [subagent] },
      shells: [failedBeforeStartShell],
    });
    const initial = partitionThreadSubagentsOverview({
      overview: overviewAtArchive,
      archivedByItemKey: undefined,
      shellsById: new Map([[childId, failedBeforeStartShell]]),
    });
    const watermark = initial.rowWatermarks.get(key);
    expect(watermark).toBeDefined();
    const archivedByItemKey = { [key]: watermark! };

    // Renaming or visiting bumps childShell.updatedAt without starting a new run.
    const renamedShell = makeChildShell(childId, {
      ...failedBeforeStartShell,
      title: "Renamed child",
      updatedAt: at("2026-06-20T00:10:00.000Z"),
    });
    const afterRenameOverview = deriveThreadSubagentsOverview({
      currentThreadId: parentThreadId,
      projection: { runs: [], subagents: [subagent] },
      shells: [renamedShell],
    });
    // Sanity check: reconciled subagent.updatedAt moved to shell.updatedAt, while rawSubagent stayed at t1.
    expect(afterRenameOverview.rows[0]?.subagent?.updatedAt).toEqual(renamedShell.updatedAt);
    const afterRename = partitionThreadSubagentsOverview({
      overview: afterRenameOverview,
      archivedByItemKey,
      shellsById: new Map([[childId, renamedShell]]),
    });
    expect(afterRename.archivedRootKeys.has(key)).toBe(true);
    expect(afterRename.visibleRows).toHaveLength(0);

    // A genuine new round (child-run-3) exits archived automatically.
    const retriedShell = makeChildShell(childId, {
      ...renamedShell,
      latestRunId: RunId.make("child-run-3"),
      latestRunRequestedAt: at("2026-06-20T00:12:00.000Z"),
      latestRunStartedAt: at("2026-06-20T00:12:01.000Z"),
      latestRunCompletedAt: at("2026-06-20T00:13:00.000Z"),
      status: "idle",
      updatedAt: at("2026-06-20T00:13:00.000Z"),
    });
    const afterRetry = partitionThreadSubagentsOverview({
      overview: deriveThreadSubagentsOverview({
        currentThreadId: parentThreadId,
        projection: { runs: [], subagents: [subagent] },
        shells: [retriedShell],
      }),
      archivedByItemKey,
      shellsById: new Map([[childId, retriedShell]]),
    });
    expect(afterRetry.archivedRootKeys.has(key)).toBe(false);
    expect(afterRetry.visibleRows.map((row) => row.key)).toEqual([key]);
  });

  it("restores an archived parent when a nested descendant becomes pending approval or running", () => {
    const childA = ThreadId.make("child-a");
    const grandchildB = ThreadId.make("grandchild-b");
    const keyA = localSubagentArchiveKey(childA);
    const agentA = makeSubagent({ id: "a-1", childThreadId: childA, status: "completed" });
    const shellA = makeChildShell(childA, { status: "idle" });

    const beforeDescendant = partitionThreadSubagentsOverview({
      overview: deriveThreadSubagentsOverview({
        currentThreadId: parentThreadId,
        projection: { runs: [], subagents: [agentA] },
        shells: [shellA],
      }),
      archivedByItemKey: undefined,
      shellsById: new Map([[childA, shellA]]),
    });
    const archivedByItemKey = { [keyA]: beforeDescendant.rowWatermarks.get(keyA)! };

    const pendingGrandchild = makeChildShell(grandchildB, {
      lineage: {
        rootThreadId: parentThreadId,
        parentThreadId: childA,
        relationshipToParent: "subagent",
      },
      status: "idle",
      pendingRuntimeRequest: {
        id: "req-grandchild" as never,
        kind: "approval",
        title: "Approve command",
      } as never,
    });
    const shells = [shellA, pendingGrandchild];
    const withPendingGrandchild = partitionThreadSubagentsOverview({
      overview: deriveThreadSubagentsOverview({
        currentThreadId: parentThreadId,
        projection: { runs: [], subagents: [agentA] },
        shells,
      }),
      archivedByItemKey,
      shellsById: new Map(shells.map((shell) => [shell.id, shell])),
    });

    expect(withPendingGrandchild.archivedRootKeys.has(keyA)).toBe(false);
    expect(withPendingGrandchild.archivableRowKeys.has(keyA)).toBe(false);
    expect(withPendingGrandchild.visibleRows.map((row) => row.key)).toContain(keyA);
  });

  it("deduplicates remote retries and blocks archiving connected remote subagents with pending attention", () => {
    const remoteChild = {
      environmentId: EnvironmentId.make("env-remote"),
      threadId: ThreadId.make("remote-thread-1"),
      label: "Build box",
    };
    const remoteKey = remoteSubagentArchiveKey(remoteChild);
    const r1Failed = makeSubagent({
      id: "r1",
      childThreadId: null,
      remoteChild,
      status: "failed",
      startedAt: at("2026-06-20T00:00:00.000Z"),
      completedAt: at("2026-06-20T00:01:00.000Z"),
      updatedAt: at("2026-06-20T00:01:00.000Z"),
    });
    const firstPass = partitionThreadSubagentsOverview({
      overview: deriveThreadSubagentsOverview({
        currentThreadId: parentThreadId,
        projection: { runs: [], subagents: [r1Failed] },
        shells: [],
      }),
      archivedByItemKey: undefined,
    });
    const archivedByItemKey = { [remoteKey]: firstPass.rowWatermarks.get(remoteKey)! };

    // Follow-up r2 on the same remote thread replaces archived r1 with zero archived leftovers or duplicates.
    const r2Completed = makeSubagent({
      id: "r2",
      childThreadId: null,
      remoteChild,
      status: "completed",
      startedAt: at("2026-06-20T00:02:00.000Z"),
      completedAt: at("2026-06-20T00:03:00.000Z"),
      updatedAt: at("2026-06-20T00:03:00.000Z"),
    });
    const afterRetry = partitionThreadSubagentsOverview({
      overview: deriveThreadSubagentsOverview({
        currentThreadId: parentThreadId,
        projection: { runs: [], subagents: [r1Failed, r2Completed] },
        shells: [],
      }),
      archivedByItemKey,
    });
    expect(afterRetry.archivedCount).toBe(0);
    expect(afterRetry.visibleTotalCount).toBe(1);
    expect(afterRetry.visibleRows.map((row) => row.key)).toEqual([remoteKey]);
    expect(afterRetry.archivableRowKeys.has(remoteKey)).toBe(true);

    // If the connected remote thread needs approval or has a pending remote descendant request,
    // it cannot be archived and exits archived if previously archived.
    const r2Archived = { [remoteKey]: afterRetry.rowWatermarks.get(remoteKey)! };
    const remoteApprovalShell = makeChildShell(remoteChild.threadId, {
      status: "idle",
      pendingRuntimeRequest: {
        id: "req-remote" as never,
        kind: "approval",
        title: "Approve remote tool",
      } as never,
    });
    const withRemoteApproval = partitionThreadSubagentsOverview({
      overview: deriveThreadSubagentsOverview({
        currentThreadId: parentThreadId,
        projection: { runs: [], subagents: [r1Failed, r2Completed] },
        shells: [],
      }),
      archivedByItemKey: r2Archived,
      remoteShellsByKey: new Map([[remoteKey, { source: remoteApprovalShell }]]),
    });
    expect(withRemoteApproval.archivableRowKeys.has(remoteKey)).toBe(false);
    expect(withRemoteApproval.archivedRootKeys.has(remoteKey)).toBe(false);
    expect(withRemoteApproval.visibleTotalCount).toBe(1);
    expect(withRemoteApproval.visibleRows[0]?.status).toBe("waiting");
    expect(withRemoteApproval.visibleStatuses).toEqual(["waiting"]);

    const remoteDescendantRequestShell = makeChildShell(remoteChild.threadId, { status: "idle" });
    const withRemoteDescendantRequest = partitionThreadSubagentsOverview({
      overview: deriveThreadSubagentsOverview({
        currentThreadId: parentThreadId,
        projection: { runs: [], subagents: [r1Failed, r2Completed] },
        shells: [],
      }),
      archivedByItemKey: r2Archived,
      remoteShellsByKey: new Map([
        [remoteKey, { source: remoteDescendantRequestShell, pendingSubagentRequest: "user_input" }],
      ]),
    });
    expect(withRemoteDescendantRequest.archivableRowKeys.has(remoteKey)).toBe(false);
    expect(withRemoteDescendantRequest.archivedRootKeys.has(remoteKey)).toBe(false);
    expect(withRemoteDescendantRequest.visibleRows[0]?.status).toBe("waiting");
    expect(withRemoteDescendantRequest.visibleStatuses).toEqual(["waiting"]);

    const withRemoteWorking = partitionThreadSubagentsOverview({
      overview: deriveThreadSubagentsOverview({
        currentThreadId: parentThreadId,
        projection: { runs: [], subagents: [r1Failed] },
        shells: [],
      }),
      archivedByItemKey,
      remoteShellsByKey: new Map([
        [remoteKey, { source: remoteDescendantRequestShell, remoteWorking: true }],
      ]),
    });
    expect(withRemoteWorking.archivableRowKeys.has(remoteKey)).toBe(false);
    expect(withRemoteWorking.archivedRootKeys.has(remoteKey)).toBe(false);
    expect(withRemoteWorking.visibleRows[0]?.status).toBe("running");
    expect(withRemoteWorking.visibleRows[0]?.active).toBe(true);
    expect(withRemoteWorking.visibleStatuses).toEqual(["running"]);
  });

  it("sanitizes persisted storage entries and drops malformed values", () => {
    expect(
      sanitizeArchivedSubagentsByThreadKey({
        "env-1:thread-1": {
          "thread:c1": { activityAtMs: 123, subagentId: "s1", latestRunId: null },
          "thread:bad": { activityAtMs: -1, subagentId: "s2", latestRunId: null },
          "": { activityAtMs: 1, subagentId: null, latestRunId: null },
        },
        "env-1:empty": {
          bad: "not-an-object",
        },
      }),
    ).toEqual({
      "env-1:thread-1": {
        "thread:c1": { activityAtMs: 123, subagentId: "s1", latestRunId: null },
      },
    });
  });
});
