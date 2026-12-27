import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import {
  buildComposerMentionUserSignals,
  collectComposerMentionPriorityPaths,
  EMPTY_COMPOSER_FILE_MENTIONS_STATE,
  pruneMissingMentionPaths,
  recordManualFileMention,
  recordUserOpenedFileMention,
  sanitizeComposerFileMentionsState,
  selectWorkspaceMentionState,
  togglePinnedMention,
} from "./composerFileMentions.ts";

const ENV_A = EnvironmentId.make("env-a");
const ENV_B = EnvironmentId.make("env-b");
const SCOPE_A1 = { environmentId: ENV_A, cwd: "/work/project-1" };
const SCOPE_A2 = { environmentId: ENV_A, cwd: "/work/project-2" };
const SCOPE_B1 = { environmentId: ENV_B, cwd: "/work/project-1" };

describe("composerFileMentions state", () => {
  it("isolates persisted pins and usage by both environment and workspace", () => {
    let state = EMPTY_COMPOSER_FILE_MENTIONS_STATE;
    state = togglePinnedMention(state, SCOPE_A1, {
      path: ".plans/j3-progress.md",
      kind: "file",
      nowMs: 100,
    }).state;
    state = recordManualFileMention(state, SCOPE_A2, {
      path: "reports/q1.csv",
      kind: "file",
      nowMs: 200,
    });
    state = recordUserOpenedFileMention(state, SCOPE_B1, {
      path: "/work/project-1/docs/notes.md",
      nowMs: 300,
    });

    expect(selectWorkspaceMentionState(state, SCOPE_A1).pinned.map((e) => e.path)).toEqual([
      ".plans/j3-progress.md",
    ]);
    expect(selectWorkspaceMentionState(state, SCOPE_A2).pinned).toEqual([]);
    expect(selectWorkspaceMentionState(state, SCOPE_A2).recentMentioned.map((e) => e.path)).toEqual(
      ["reports/q1.csv"],
    );
    expect(selectWorkspaceMentionState(state, SCOPE_B1).pinned).toEqual([]);
    expect(selectWorkspaceMentionState(state, SCOPE_B1).recentOpened.map((e) => e.path)).toEqual([
      "docs/notes.md",
    ]);
  });

  it("toggles pin/unpin, deduplicates paths, rejects sensitive or outside paths, and prunes missing paths", () => {
    let state = EMPTY_COMPOSER_FILE_MENTIONS_STATE;
    const pinnedFirst = togglePinnedMention(state, SCOPE_A1, {
      path: "./.plans/j3-progress.md",
      kind: "file",
      nowMs: 100,
    });
    expect(pinnedFirst.pinned).toBe(true);
    state = pinnedFirst.state;

    // Rejects sensitive files and paths outside workspace root.
    expect(
      togglePinnedMention(state, SCOPE_A1, { path: ".env", kind: "file", nowMs: 110 }).pinned,
    ).toBe(false);
    state = recordUserOpenedFileMention(state, SCOPE_A1, {
      path: "/outside/secret.md",
      nowMs: 120,
    });

    // Deduplicates manual mentions and preserves priority order.
    state = recordManualFileMention(state, SCOPE_A1, {
      path: "reports/out.csv",
      kind: "file",
      nowMs: 200,
    });
    state = recordManualFileMention(state, SCOPE_A1, {
      path: "./reports/out.csv",
      kind: "file",
      nowMs: 250,
    });
    state = recordUserOpenedFileMention(state, SCOPE_A1, {
      path: "docs/summary.md",
      nowMs: 300,
    });

    const ws = selectWorkspaceMentionState(state, SCOPE_A1);
    expect(collectComposerMentionPriorityPaths(ws)).toEqual([
      ".plans/j3-progress.md",
      "reports/out.csv",
      "docs/summary.md",
    ]);
    const signals = buildComposerMentionUserSignals(ws);
    expect(signals.pinned?.get(".plans/j3-progress.md")).toBe(100);
    expect(signals.recentMentioned?.get("reports/out.csv")).toBe(250);
    expect(signals.recentOpened?.get("docs/summary.md")).toBe(300);

    // Pruning removes missing paths across pinned, recentMentioned, and recentOpened.
    state = pruneMissingMentionPaths(state, SCOPE_A1, [".plans/j3-progress.md", "reports/out.csv"]);
    expect(
      collectComposerMentionPriorityPaths(selectWorkspaceMentionState(state, SCOPE_A1)),
    ).toEqual(["docs/summary.md"]);

    // Toggle unpin removes entry cleanly.
    state = togglePinnedMention(state, SCOPE_A1, {
      path: "docs/summary.md",
      kind: "file",
      nowMs: 400,
    }).state;
    const unpinned = togglePinnedMention(state, SCOPE_A1, {
      path: "docs/summary.md",
      kind: "file",
      nowMs: 500,
    });
    expect(unpinned.pinned).toBe(false);
    expect(selectWorkspaceMentionState(unpinned.state, SCOPE_A1).pinned).toEqual([]);
  });

  it("defensively sanitizes persisted state on hydration", () => {
    const hydrated = sanitizeComposerFileMentionsState({
      workspaces: {
        '["env-a","/work/project-1"]': {
          pinned: [
            { path: "./.plans/j3-progress.md", kind: "file", pinnedAtMs: 50 },
            { path: ".plans/j3-progress.md", kind: "file", pinnedAtMs: 40 },
            { path: ".env.local", kind: "file", pinnedAtMs: 60 },
            { path: "../escape.md", kind: "file", pinnedAtMs: 70 },
          ],
          recentMentioned: [{ path: "reports/result.csv", kind: "file", usedAtMs: 80 }],
          recentOpened: [],
          updatedAtMs: 80,
        },
      },
    });

    const ws = selectWorkspaceMentionState(hydrated, SCOPE_A1);
    expect(ws.pinned).toEqual([{ path: ".plans/j3-progress.md", kind: "file", pinnedAtMs: 50 }]);
    expect(ws.recentMentioned).toEqual([
      { path: "reports/result.csv", kind: "file", usedAtMs: 80 },
    ]);
  });

  it("deduplicates paths case-insensitively on Windows workspaces while staying case-sensitive on POSIX", () => {
    const winScope = { environmentId: ENV_A, cwd: "E:\\Work\\Project" };
    let winState = EMPTY_COMPOSER_FILE_MENTIONS_STATE;
    winState = recordManualFileMention(winState, winScope, {
      path: "src/index.ts",
      kind: "file",
      nowMs: 100,
    });
    winState = recordManualFileMention(winState, winScope, {
      path: "SRC/Index.ts",
      kind: "file",
      nowMs: 200,
    });
    expect(selectWorkspaceMentionState(winState, winScope).recentMentioned).toEqual([
      { path: "SRC/Index.ts", kind: "file", usedAtMs: 200 },
    ]);
    expect(
      selectWorkspaceMentionState(winState, { environmentId: ENV_A, cwd: "e:\\work\\project" })
        .recentMentioned,
    ).toEqual([{ path: "SRC/Index.ts", kind: "file", usedAtMs: 200 }]);

    let posixState = EMPTY_COMPOSER_FILE_MENTIONS_STATE;
    posixState = recordManualFileMention(posixState, SCOPE_A1, {
      path: "src/index.ts",
      kind: "file",
      nowMs: 100,
    });
    posixState = recordManualFileMention(posixState, SCOPE_A1, {
      path: "SRC/Index.ts",
      kind: "file",
      nowMs: 200,
    });
    expect(selectWorkspaceMentionState(posixState, SCOPE_A1).recentMentioned).toHaveLength(2);
  });
});
