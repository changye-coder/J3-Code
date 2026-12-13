import { describe, expect, it } from "vite-plus/test";

import {
  classifyComposerMentionEntry,
  isExcludedMentionDirectoryName,
  isExcludedMentionPath,
  isSensitiveMentionPath,
  normalizeMentionRelativePath,
  normalizeWorkspaceRelativePathFromHost,
  rankComposerFileEntries,
  scoreComposerFileQuery,
} from "./composerFileMentions.ts";

describe("composerFileMentions path normalization and safety filters", () => {
  it("normalizes safe relative paths and rejects escapes, absolute paths, and .git", () => {
    expect(normalizeMentionRelativePath("  ./.plans\\j3-progress.md  ")).toBe(
      ".plans/j3-progress.md",
    );
    expect(normalizeMentionRelativePath("reports/2026/")).toBe("reports/2026");
    expect(normalizeMentionRelativePath("")).toBeNull();
    expect(normalizeMentionRelativePath(".")).toBeNull();
    expect(normalizeMentionRelativePath("../secret.txt")).toBeNull();
    expect(normalizeMentionRelativePath("docs/../../etc/passwd")).toBeNull();
    expect(normalizeMentionRelativePath("/etc/passwd")).toBeNull();
    expect(normalizeMentionRelativePath("C:\\Users\\foo\\file.md")).toBeNull();
    expect(normalizeMentionRelativePath(".git/config")).toBeNull();
    expect(normalizeMentionRelativePath("sub/.git/HEAD")).toBeNull();
  });

  it("normalizes in-workspace host paths and rejects paths outside workspace root", () => {
    expect(normalizeWorkspaceRelativePathFromHost("/repo/.plans/j3-progress.md", "/repo")).toBe(
      ".plans/j3-progress.md",
    );
    expect(
      normalizeWorkspaceRelativePathFromHost("E:\\AI\\Repo\\reports\\out.csv", "E:\\AI\\Repo"),
    ).toBe("reports/out.csv");
    expect(normalizeWorkspaceRelativePathFromHost("/other/file.md", "/repo")).toBeNull();
    expect(normalizeWorkspaceRelativePathFromHost("reports/out.csv", "/repo")).toBe(
      "reports/out.csv",
    );
  });

  it("identifies sensitive files without hiding safe templates or normal docs", () => {
    for (const sensitive of [
      ".env",
      ".env.local",
      "apps/server/.env.production",
      "secrets.json",
      "config/credentials.yaml",
      "keys/server.pem",
      "certs/private.key",
      ".ssh/id_rsa",
      "id_ed25519",
      "service-account-prod.json",
      ".npmrc",
      ".aws/credentials",
    ]) {
      expect(isSensitiveMentionPath(sensitive), sensitive).toBe(true);
    }

    for (const safe of [
      ".env.example",
      ".env.template",
      ".plans/j3-progress.md",
      "reports/summary.csv",
      "docs/secrets-guide.md",
      "id_ed25519.pub",
      "src/index.ts",
    ]) {
      expect(isSensitiveMentionPath(safe), safe).toBe(false);
    }
  });

  it("excludes heavy dependency, build, and cache directories while keeping .plans", () => {
    for (const excluded of [
      "node_modules",
      ".git",
      ".t3",
      ".repos",
      "dist",
      "build",
      ".next",
      "target",
      "__pycache__",
      ".venv",
    ]) {
      expect(isExcludedMentionDirectoryName(excluded), excluded).toBe(true);
    }
    expect(isExcludedMentionPath("node_modules/pkg/index.js")).toBe(true);
    expect(isExcludedMentionPath("apps/web/dist/app.js")).toBe(true);
    expect(isExcludedMentionPath("apps/web/tsconfig.tsbuildinfo")).toBe(true);
    expect(isExcludedMentionDirectoryName(".plans")).toBe(false);
    expect(isExcludedMentionPath(".plans/j3-progress.md")).toBe(false);
  });

  it("classifies docs and result files ahead of source and project config boilerplate", () => {
    expect(classifyComposerMentionEntry(".plans/j3-progress.md", "file")).toEqual({
      category: "doc_or_result",
      priorityDir: true,
      depth: 2,
    });
    expect(classifyComposerMentionEntry("results/metrics.csv", "file")).toEqual({
      category: "doc_or_result",
      priorityDir: true,
      depth: 2,
    });
    expect(classifyComposerMentionEntry("output/chart.png", "file")).toEqual({
      category: "doc_or_result",
      priorityDir: true,
      depth: 2,
    });
    expect(classifyComposerMentionEntry("package.json", "file").category).toBe("source_or_other");
    expect(classifyComposerMentionEntry("tsconfig.base.json", "file").category).toBe(
      "source_or_other",
    );
    expect(classifyComposerMentionEntry("src/index.ts", "file").category).toBe("source_or_other");
  });
});

describe("composerFileMentions ranking", () => {
  const NOW = 1_750_000_000_000;

  it("ranks query matches by exact path/filename/stem > prefix > substring > multi-segment > fuzzy > directory", () => {
    const entries = [
      { path: "j3-progress", kind: "directory" as const },
      { path: "src/j3/p/r/o/notes.ts", kind: "file" as const },
      { path: "notes/old-j3-progress-v1.md", kind: "file" as const },
      { path: "docs/j3-progress-notes.md", kind: "file" as const },
      { path: ".plans/j3-progress.md", kind: "file" as const },
    ];

    expect(
      rankComposerFileEntries(entries, { query: ".plans/j3-progress.md", nowMs: NOW }).map(
        (e) => e.path,
      )[0],
    ).toBe(".plans/j3-progress.md");

    expect(
      rankComposerFileEntries(entries, { query: "j3-progress.md", nowMs: NOW }).map(
        (e) => e.path,
      )[0],
    ).toBe(".plans/j3-progress.md");

    expect(
      rankComposerFileEntries(entries, { query: "j3-progress", nowMs: NOW }).map((e) => e.path),
    ).toEqual([
      ".plans/j3-progress.md",
      "docs/j3-progress-notes.md",
      "notes/old-j3-progress-v1.md",
      "j3-progress",
    ]);

    expect(
      rankComposerFileEntries(entries, { query: "j3-pr", nowMs: NOW }).map((e) => e.path),
    ).toEqual([
      ".plans/j3-progress.md",
      "docs/j3-progress-notes.md",
      "notes/old-j3-progress-v1.md",
      "src/j3/p/r/o/notes.ts",
      "j3-progress",
    ]);
  });

  it("supports practical multi-segment keywords without changing @ trigger syntax", () => {
    const entries = [
      { path: "src/plansHelper.ts", kind: "file" as const },
      { path: "reports/j3-summary-2026.csv", kind: "file" as const },
      { path: ".plans/j3-progress.md", kind: "file" as const },
    ];

    expect(
      rankComposerFileEntries(entries, { query: "plans/j3-pr", nowMs: NOW }).map((e) => e.path),
    ).toEqual([".plans/j3-progress.md"]);

    expect(
      rankComposerFileEntries(entries, { query: "plans/j3", nowMs: NOW }).map((e) => e.path)[0],
    ).toBe(".plans/j3-progress.md");

    expect(scoreComposerFileQuery("reports/j3-summary-2026.csv", "file", "j3-2026")).not.toBeNull();
  });

  it("orders empty @ by pinned > recent manual mention > user opened > recent docs/results > regular source > directories", () => {
    const entries = [
      { path: "src", kind: "directory" as const },
      { path: "src/app.ts", kind: "file" as const, modifiedAtMs: NOW - 1_000 },
      { path: "package.json", kind: "file" as const, modifiedAtMs: NOW - 1_000 },
      { path: "reports/older.csv", kind: "file" as const, modifiedAtMs: NOW - 10 * 86_400_000 },
      { path: ".plans/j3-progress.md", kind: "file" as const, modifiedAtMs: NOW - 60_000 },
      { path: "docs/opened-by-user.md", kind: "file" as const, modifiedAtMs: NOW - 5 * 86_400_000 },
      { path: "results/mentioned.csv", kind: "file" as const, modifiedAtMs: NOW - 20 * 86_400_000 },
      { path: "notes/pinned-guide.md", kind: "file" as const, modifiedAtMs: NOW - 40 * 86_400_000 },
      { path: ".env", kind: "file" as const, modifiedAtMs: NOW },
    ];

    const ranked = rankComposerFileEntries(entries, {
      query: "",
      nowMs: NOW,
      signals: {
        pinned: new Map([["notes/pinned-guide.md", NOW - 500]]),
        recentMentioned: new Map([["results/mentioned.csv", NOW - 400]]),
        recentOpened: new Map([["docs/opened-by-user.md", NOW - 300]]),
      },
    });

    expect(ranked.map((e) => e.path)).toEqual([
      "notes/pinned-guide.md",
      "results/mentioned.csv",
      "docs/opened-by-user.md",
      ".plans/j3-progress.md",
      "reports/older.csv",
      "package.json",
      "src/app.ts",
      "src",
    ]);
  });

  it("deduplicates entries and breaks same-tier ties using user signals, doc/result type, and recency", () => {
    const entries = [
      { path: "./src/summary.ts", kind: "file" as const, modifiedAtMs: NOW },
      { path: "src/summary.ts", kind: "file" as const },
      { path: "reports/summary.md", kind: "file" as const, modifiedAtMs: NOW - 5_000 },
      { path: "notes/summary.md", kind: "file" as const, modifiedAtMs: NOW - 10 * 86_400_000 },
    ];

    expect(
      rankComposerFileEntries(entries, { query: "summary", nowMs: NOW }).map((e) => e.path),
    ).toEqual(["reports/summary.md", "notes/summary.md", "src/summary.ts"]);

    expect(
      rankComposerFileEntries(entries, {
        query: "summary",
        nowMs: NOW,
        signals: { pinned: new Map([["src/summary.ts", NOW]]) },
      }).map((e) => e.path),
    ).toEqual(["src/summary.ts", "reports/summary.md", "notes/summary.md"]);
  });

  it("prioritizes directory-interior files for trailing-slash queries like results/ and .plans/", () => {
    const entries = [
      { path: "docs/test-results.md", kind: "file" as const, modifiedAtMs: NOW },
      { path: "docs/.plans-overview.md", kind: "file" as const, modifiedAtMs: NOW },
      { path: "results", kind: "directory" as const },
      { path: "results/metrics.csv", kind: "file" as const, modifiedAtMs: NOW - 10_000 },
      { path: "results/2026/q1.csv", kind: "file" as const, modifiedAtMs: NOW - 20_000 },
      { path: ".plans", kind: "directory" as const },
      { path: ".plans/j3-progress.md", kind: "file" as const, modifiedAtMs: NOW - 10_000 },
    ];

    const resultsRanked = rankComposerFileEntries(entries, { query: "results/", nowMs: NOW }).map(
      (e) => e.path,
    );
    expect(resultsRanked.slice(0, 2)).toEqual(["results/metrics.csv", "results/2026/q1.csv"]);
    expect(resultsRanked.indexOf("results/metrics.csv")).toBeLessThan(
      resultsRanked.indexOf("docs/test-results.md"),
    );

    const plansRanked = rankComposerFileEntries(entries, { query: ".plans/", nowMs: NOW }).map(
      (e) => e.path,
    );
    expect(plansRanked[0]).toBe(".plans/j3-progress.md");
    expect(plansRanked.indexOf(".plans/j3-progress.md")).toBeLessThan(
      plansRanked.indexOf("docs/.plans-overview.md"),
    );
  });

  it("deduplicates paths case-insensitively on Windows while preserving case sensitivity on POSIX", () => {
    const entries = [
      { path: "src/index.ts", kind: "file" as const, modifiedAtMs: NOW },
      { path: "SRC/Index.ts", kind: "file" as const, modifiedAtMs: NOW - 5_000 },
    ];

    expect(
      rankComposerFileEntries(entries, {
        query: "",
        nowMs: NOW,
        caseInsensitivePaths: true,
      }).map((e) => e.path),
    ).toEqual(["src/index.ts"]);

    expect(
      rankComposerFileEntries(entries, {
        query: "",
        nowMs: NOW,
        caseInsensitivePaths: false,
      }).map((e) => e.path),
    ).toEqual(["src/index.ts", "SRC/Index.ts"]);
  });
});
