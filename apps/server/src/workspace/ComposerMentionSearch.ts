// oxlint-disable effecttsgo/node-builtin-import -- readdir with file types and realpath/stat avoid per-child overhead
import * as NodeFSP from "node:fs/promises";

import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import type {
  ProjectEntry,
  ProjectEntryKind,
  ProjectSearchEntriesInput,
  ProjectSearchEntriesResult,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import {
  classifyComposerMentionEntry,
  isExcludedBuildArtifactFileName,
  isExcludedMentionDirectoryName,
  isExcludedMentionPath,
  isPriorityMentionDirectoryName,
  isSensitiveMentionPath,
  normalizeComposerMentionQuery,
  normalizeMentionRelativePath,
  rankComposerFileEntries,
  scoreComposerFileQuery,
} from "@t3tools/shared/composerFileMentions";
import { normalizeSearchQuery, PATH_QUERY_PREFIX_PATTERN } from "@t3tools/shared/searchRanking";

import type * as VcsProcess from "../vcs/VcsProcess.ts";
import type * as WorkspaceSearchIndex from "./WorkspaceSearchIndex.ts";

const LOCAL_SNAPSHOT_TTL_MS = 15_000;
const LOCAL_SNAPSHOT_MAX_WORKSPACES = 16;
const MAX_WALK_DIRS = 320;
const MAX_WALK_ENTRIES = 3_000;
const MAX_CHILDREN_PER_DIR = 500;
const MAX_DEPTH_IGNORED = 6;
const MAX_DEPTH_SHALLOW = 4;
const WALK_TIME_BUDGET_MS = 250;
const MAX_LOOSE_DOC_IGNORED_FILES = 400;
const MAX_LOOSE_MISC_IGNORED_FILES = 150;
const INITIAL_STAT_LIMIT = 180;
const QUERY_VALIDATE_BUFFER = 32;
const QUERY_VALIDATE_MIN = 80;
const STAT_BATCH_CONCURRENCY = 16;
const EMPTY_QUERY_INDEX_FETCH_MIN = 240;
const EMPTY_QUERY_INDEX_FETCH_MAX = 600;
const NON_EMPTY_QUERY_INDEX_FETCH_MIN = 120;
const NON_EMPTY_QUERY_INDEX_FETCH_MAX = 200;

interface CachedLocalSnapshot {
  readonly entries: ReadonlyArray<ProjectEntry>;
  readonly truncated: boolean;
  readonly expiresAtMs: number;
}

interface WalkQueueItem {
  readonly relativeDir: string;
  readonly absoluteDir: string;
  readonly depth: number;
  readonly maxDepth: number;
  readonly ignored: boolean;
  readonly priority: number;
}

function canonicalKey(value: string, hostIsWindows: boolean): string {
  return hostIsWindows ? value.toLowerCase() : value;
}

function isPathWithinRoot(
  path: Path.Path,
  root: string,
  target: string,
  hostIsWindows: boolean,
): boolean {
  const comparableRoot = hostIsWindows ? root.toLowerCase() : root;
  const comparableTarget = hostIsWindows ? target.toLowerCase() : target;
  const relative = path.relative(comparableRoot, comparableTarget);
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function hasGitSegment(relativePosixPath: string): boolean {
  return relativePosixPath.split("/").some((segment) => segment.toLowerCase() === ".git");
}

function toPosixRelative(path: Path.Path, root: string, target: string): string {
  return path.relative(root, target).split(path.sep).join("/");
}

async function resolveValidMentionEntry(input: {
  readonly path: Path.Path;
  readonly realRoot: string;
  readonly rawPath: string;
  readonly hostIsWindows: boolean;
  readonly kindFilter?: ProjectEntryKind;
  readonly allowWorktreeRoot?: boolean;
}): Promise<ProjectEntry | null> {
  const { path, realRoot, hostIsWindows } = input;
  const normalized = normalizeMentionRelativePath(input.rawPath);
  if (!normalized || isSensitiveMentionPath(normalized)) return null;
  if (
    isExcludedMentionPath(
      input.allowWorktreeRoot ? stripLeadingWorktreePrefix(normalized) : normalized,
    )
  ) {
    return null;
  }

  const candidateAbs = path.resolve(realRoot, normalized);
  if (!isPathWithinRoot(path, realRoot, candidateAbs, hostIsWindows)) return null;

  const realTarget = await NodeFSP.realpath(candidateAbs).catch(() => null);
  if (!realTarget || !isPathWithinRoot(path, realRoot, realTarget, hostIsWindows)) return null;

  const realRelative = toPosixRelative(path, realRoot, realTarget);
  if (!realRelative || hasGitSegment(realRelative) || isSensitiveMentionPath(realRelative)) {
    return null;
  }

  const samePath =
    canonicalKey(realRelative, hostIsWindows) === canonicalKey(normalized, hostIsWindows);
  // Check the resolved canonical path so symlinks/junctions (including intermediate dir links) cannot bypass excluded dirs.
  const excludedCheckPath = input.allowWorktreeRoot
    ? stripLeadingWorktreePrefix(realRelative)
    : realRelative;
  if (isExcludedMentionPath(excludedCheckPath)) {
    return null;
  }

  const stat = await NodeFSP.stat(realTarget).catch(() => null);
  if (!stat) return null;
  const kind: ProjectEntryKind | null = stat.isFile()
    ? "file"
    : stat.isDirectory()
      ? "directory"
      : null;
  if (kind === null) return null;
  if (input.kindFilter !== undefined && kind !== input.kindFilter) return null;

  // On Windows, prefer the real on-disk casing when the path resolves directly without aliasing.
  const entryPath = hostIsWindows && samePath ? realRelative : normalized;
  return {
    path: entryPath,
    kind,
    modifiedAtMs: Math.max(0, Math.floor(stat.mtimeMs)),
  };
}

function stripLeadingWorktreePrefix(relativePath: string): string {
  const segments = relativePath.split("/");
  if (segments.length >= 3 && segments[0]?.toLowerCase() === ".worktrees") {
    return segments.slice(2).join("/");
  }
  return relativePath;
}

function directoryWalkPriority(name: string, ignored: boolean): number {
  if (ignored && isPriorityMentionDirectoryName(name)) return 0;
  if (ignored && name.startsWith(".")) return 1;
  if (ignored) return 2;
  if (isPriorityMentionDirectoryName(name)) return 3;
  if (name.startsWith(".")) return 4;
  return 5;
}

async function resolveSafeDirectoryTarget(
  path: Path.Path,
  realRoot: string,
  absolutePath: string,
  hostIsWindows: boolean,
): Promise<{ readonly realDir: string; readonly realRelative: string } | null> {
  if (!isPathWithinRoot(path, realRoot, absolutePath, hostIsWindows)) return null;
  const realDir = await NodeFSP.realpath(absolutePath).catch(() => null);
  if (!realDir || !isPathWithinRoot(path, realRoot, realDir, hostIsWindows)) return null;
  const realRelative = toPosixRelative(path, realRoot, realDir);
  if (realRelative) {
    if (
      hasGitSegment(realRelative) ||
      isSensitiveMentionPath(realRelative) ||
      isExcludedMentionPath(realRelative)
    ) {
      return null;
    }
  }
  return { realDir, realRelative };
}

async function buildLocalMentionSnapshot(input: {
  readonly path: Path.Path;
  readonly realRoot: string;
  readonly ignoredRoots: ReadonlyArray<string>;
  readonly hostIsWindows: boolean;
}): Promise<{ readonly entries: ReadonlyArray<ProjectEntry>; readonly truncated: boolean }> {
  const { path, realRoot, hostIsWindows } = input;
  const deadline = performance.now() + WALK_TIME_BUDGET_MS;
  const visitedCanonicalDirs = new Set<string>([canonicalKey(realRoot, hostIsWindows)]);
  const entryMap = new Map<string, ProjectEntry>();
  const queue: WalkQueueItem[] = [];
  let truncated = false;
  let dirsVisited = 0;

  const setEntry = (entry: ProjectEntry) => {
    const key = canonicalKey(entry.path, hostIsWindows);
    const existing = entryMap.get(key);
    if (!existing) {
      entryMap.set(key, entry);
    } else if (existing.modifiedAtMs === undefined && entry.modifiedAtMs !== undefined) {
      entryMap.set(key, { ...existing, modifiedAtMs: entry.modifiedAtMs });
    }
  };

  const enqueueDir = (item: WalkQueueItem) => {
    let insertAt = queue.length;
    for (let index = 0; index < queue.length; index += 1) {
      const current = queue[index]!;
      if (
        item.priority < current.priority ||
        (item.priority === current.priority && item.depth < current.depth)
      ) {
        insertAt = index;
        break;
      }
    }
    queue.splice(insertAt, 0, item);
  };

  // Partition ignored roots in pure JS first so thousands of loose misc ignored files (e.g. gen/*.tmp)
  // never starve .plans/ or other doc/result folders before the time budget runs out.
  const priorityIgnoredDirs: string[] = [];
  const otherIgnoredDirs: string[] = [];
  const ignoredDocFiles: string[] = [];
  const ignoredMiscFiles: string[] = [];

  for (const rawIgnoredRoot of input.ignoredRoots) {
    const isDir = rawIgnoredRoot.endsWith("/");
    const normalized = normalizeMentionRelativePath(rawIgnoredRoot);
    if (!normalized || isExcludedMentionPath(normalized) || isSensitiveMentionPath(normalized)) {
      continue;
    }
    if (isDir) {
      const base = normalized.slice(normalized.lastIndexOf("/") + 1);
      if (isPriorityMentionDirectoryName(base) || base.startsWith(".")) {
        priorityIgnoredDirs.push(normalized);
      } else {
        otherIgnoredDirs.push(normalized);
      }
    } else {
      const classification = classifyComposerMentionEntry(normalized, "file");
      if (classification.category === "doc_or_result" || classification.priorityDir) {
        if (ignoredDocFiles.length < MAX_LOOSE_DOC_IGNORED_FILES) {
          ignoredDocFiles.push(normalized);
        } else {
          truncated = true;
        }
      } else if (ignoredMiscFiles.length < MAX_LOOSE_MISC_IGNORED_FILES) {
        ignoredMiscFiles.push(normalized);
      } else {
        truncated = true;
      }
    }
  }

  const enqueueIgnoredDirs = async (dirs: ReadonlyArray<string>) => {
    for (let offset = 0; offset < dirs.length; offset += STAT_BATCH_CONCURRENCY) {
      if (performance.now() >= deadline || entryMap.size >= MAX_WALK_ENTRIES) {
        truncated = true;
        break;
      }
      const batch = dirs.slice(offset, offset + STAT_BATCH_CONCURRENCY);
      const resolved = await Promise.all(
        batch.map(async (normalized) => {
          const candidateAbs = path.resolve(realRoot, normalized);
          const safeDir = await resolveSafeDirectoryTarget(
            path,
            realRoot,
            candidateAbs,
            hostIsWindows,
          );
          if (!safeDir) return null;
          const stat = await NodeFSP.stat(safeDir.realDir).catch(() => null);
          return stat?.isDirectory() ? { normalized, realDir: safeDir.realDir } : null;
        }),
      );
      for (const item of resolved) {
        if (!item) continue;
        const dirKey = canonicalKey(item.realDir, hostIsWindows);
        if (visitedCanonicalDirs.has(dirKey)) continue;
        visitedCanonicalDirs.add(dirKey);
        setEntry({ path: item.normalized, kind: "directory", ignored: true });
        const base = item.normalized.slice(item.normalized.lastIndexOf("/") + 1);
        enqueueDir({
          relativeDir: item.normalized,
          absoluteDir: item.realDir,
          depth: item.normalized.split("/").length,
          maxDepth: item.normalized.split("/").length + MAX_DEPTH_IGNORED,
          ignored: true,
          priority: directoryWalkPriority(base, true),
        });
      }
    }
  };

  await enqueueIgnoredDirs(priorityIgnoredDirs);
  await enqueueIgnoredDirs(otherIgnoredDirs);

  enqueueDir({
    relativeDir: "",
    absoluteDir: realRoot,
    depth: 0,
    maxDepth: MAX_DEPTH_SHALLOW,
    ignored: false,
    priority: 3,
  });

  // Walk priority ignored directories (like .plans/) and shallow workspace dirs before touching loose misc files.
  while (queue.length > 0) {
    if (
      dirsVisited >= MAX_WALK_DIRS ||
      entryMap.size >= MAX_WALK_ENTRIES ||
      performance.now() >= deadline
    ) {
      truncated = true;
      break;
    }
    const current = queue.shift()!;
    dirsVisited += 1;

    const dirents = await NodeFSP.readdir(current.absoluteDir, { withFileTypes: true }).catch(
      () => null,
    );
    if (!dirents) continue;

    const childSlice =
      dirents.length > MAX_CHILDREN_PER_DIR ? dirents.slice(0, MAX_CHILDREN_PER_DIR) : dirents;
    if (dirents.length > MAX_CHILDREN_PER_DIR) truncated = true;

    for (let index = 0; index < childSlice.length; index += 1) {
      if (
        entryMap.size >= MAX_WALK_ENTRIES ||
        (index % 32 === 0 && performance.now() >= deadline)
      ) {
        truncated = true;
        break;
      }
      const dirent = childSlice[index]!;
      const name = dirent.name;
      if (isExcludedMentionDirectoryName(name)) continue;
      const entryRelPath = current.relativeDir ? `${current.relativeDir}/${name}` : name;
      if (isSensitiveMentionPath(entryRelPath)) continue;

      if (dirent.isFile()) {
        if (isExcludedBuildArtifactFileName(name)) continue;
        setEntry({
          path: entryRelPath,
          kind: "file",
          ...(current.ignored ? { ignored: true } : {}),
        });
        continue;
      }

      if (dirent.isDirectory()) {
        const childAbs = path.join(current.absoluteDir, name);
        const safeDir = await resolveSafeDirectoryTarget(path, realRoot, childAbs, hostIsWindows);
        if (!safeDir) continue;
        setEntry({
          path: entryRelPath,
          kind: "directory",
          ...(current.ignored ? { ignored: true } : {}),
        });
        const dirKey = canonicalKey(safeDir.realDir, hostIsWindows);
        if (current.depth < current.maxDepth && !visitedCanonicalDirs.has(dirKey)) {
          visitedCanonicalDirs.add(dirKey);
          enqueueDir({
            relativeDir: entryRelPath,
            absoluteDir: safeDir.realDir,
            depth: current.depth + 1,
            maxDepth: current.maxDepth,
            ignored: current.ignored,
            priority: directoryWalkPriority(name, current.ignored),
          });
        }
        continue;
      }

      if (dirent.isSymbolicLink()) {
        const childAbs = path.join(current.absoluteDir, name);
        const childReal = await NodeFSP.realpath(childAbs).catch(() => null);
        if (!childReal || !isPathWithinRoot(path, realRoot, childReal, hostIsWindows)) continue;
        const realRel = toPosixRelative(path, realRoot, childReal);
        if (
          !realRel ||
          hasGitSegment(realRel) ||
          isSensitiveMentionPath(realRel) ||
          isExcludedMentionPath(realRel)
        ) {
          continue;
        }
        const stat = await NodeFSP.stat(childReal).catch(() => null);
        if (!stat) continue;
        if (stat.isFile()) {
          if (isExcludedBuildArtifactFileName(name)) continue;
          setEntry({
            path: entryRelPath,
            kind: "file",
            ...(current.ignored ? { ignored: true } : {}),
            modifiedAtMs: Math.max(0, Math.floor(stat.mtimeMs)),
          });
        } else if (stat.isDirectory()) {
          setEntry({
            path: entryRelPath,
            kind: "directory",
            ...(current.ignored ? { ignored: true } : {}),
          });
          const dirKey = canonicalKey(childReal, hostIsWindows);
          if (current.depth < current.maxDepth && !visitedCanonicalDirs.has(dirKey)) {
            visitedCanonicalDirs.add(dirKey);
            enqueueDir({
              relativeDir: entryRelPath,
              absoluteDir: childReal,
              depth: current.depth + 1,
              maxDepth: current.maxDepth,
              ignored: current.ignored,
              priority: directoryWalkPriority(name, current.ignored),
            });
          }
        }
      }
    }
  }

  // Process loose ignored files with parent-directory realpath caching and strict time/entry budgets.
  const parentDirSafeCache = new Map<string, boolean>();
  const isParentDirSafe = async (relativeFilePath: string): Promise<boolean> => {
    const slashIdx = relativeFilePath.lastIndexOf("/");
    const parentRel = slashIdx >= 0 ? relativeFilePath.slice(0, slashIdx) : "";
    if (!parentRel) return true;
    const key = canonicalKey(parentRel, hostIsWindows);
    const cached = parentDirSafeCache.get(key);
    if (cached !== undefined) return cached;
    const safe =
      (await resolveSafeDirectoryTarget(
        path,
        realRoot,
        path.resolve(realRoot, parentRel),
        hostIsWindows,
      )) !== null;
    parentDirSafeCache.set(key, safe);
    return safe;
  };

  const addLooseIgnoredFiles = async (files: ReadonlyArray<string>, hydrateMtime: boolean) => {
    for (let offset = 0; offset < files.length; offset += STAT_BATCH_CONCURRENCY) {
      if (performance.now() >= deadline || entryMap.size >= MAX_WALK_ENTRIES) {
        truncated = true;
        break;
      }
      const batch = files.slice(offset, offset + STAT_BATCH_CONCURRENCY);
      const resolved = await Promise.all(
        batch.map(async (normalized) => {
          if (entryMap.has(canonicalKey(normalized, hostIsWindows))) return null;
          if (!(await isParentDirSafe(normalized))) return null;
          const candidateAbs = path.resolve(realRoot, normalized);
          const lstat = await NodeFSP.lstat(candidateAbs).catch(() => null);
          if (!lstat) return null;
          if (lstat.isSymbolicLink()) {
            const verified = await resolveValidMentionEntry({
              path,
              realRoot,
              rawPath: normalized,
              hostIsWindows,
              kindFilter: "file",
            });
            return verified ? { ...verified, ignored: true } : null;
          }
          if (!lstat.isFile()) return null;
          return {
            path: normalized,
            kind: "file" as const,
            ignored: true,
            ...(hydrateMtime ? { modifiedAtMs: Math.max(0, Math.floor(lstat.mtimeMs)) } : {}),
          };
        }),
      );
      for (const entry of resolved) {
        if (entry) setEntry(entry);
      }
    }
  };

  await addLooseIgnoredFiles(ignoredDocFiles, true);
  await addLooseIgnoredFiles(ignoredMiscFiles, false);

  // Hydrate mtime for top doc/result/ignored files while staying within a bounded batch.
  const allEntries = [...entryMap.values()];
  const statCandidates = allEntries
    .filter((entry) => entry.kind === "file" && entry.modifiedAtMs === undefined)
    .toSorted((left, right) => {
      const leftInfo = classifyComposerMentionEntry(left.path, left.kind);
      const rightInfo = classifyComposerMentionEntry(right.path, right.kind);
      const leftDoc = leftInfo.category === "doc_or_result" ? 0 : 1;
      const rightDoc = rightInfo.category === "doc_or_result" ? 0 : 1;
      if (leftDoc !== rightDoc) return leftDoc - rightDoc;
      if (left.ignored !== right.ignored) return left.ignored ? -1 : 1;
      if (leftInfo.priorityDir !== rightInfo.priorityDir) return leftInfo.priorityDir ? -1 : 1;
      return leftInfo.depth - rightInfo.depth;
    })
    .slice(0, INITIAL_STAT_LIMIT);

  const mtimes = new Map<string, number>();
  for (let offset = 0; offset < statCandidates.length; offset += STAT_BATCH_CONCURRENCY) {
    if (performance.now() >= deadline) break;
    const batch = statCandidates.slice(offset, offset + STAT_BATCH_CONCURRENCY);
    const resolved = await Promise.all(
      batch.map(async (entry) => {
        const verified = await resolveValidMentionEntry({
          path,
          realRoot,
          rawPath: entry.path,
          hostIsWindows,
          kindFilter: "file",
        });
        return verified?.modifiedAtMs !== undefined
          ? ([canonicalKey(entry.path, hostIsWindows), verified.modifiedAtMs] as const)
          : null;
      }),
    );
    for (const pair of resolved) {
      if (pair !== null) mtimes.set(pair[0], pair[1]);
    }
  }

  return {
    entries: allEntries.map((entry) => {
      const modifiedAtMs =
        entry.modifiedAtMs ?? mtimes.get(canonicalKey(entry.path, hostIsWindows));
      return modifiedAtMs !== undefined ? { ...entry, modifiedAtMs } : entry;
    }),
    truncated,
  };
}

export function makeComposerMentionSearcher(deps: {
  readonly path: Path.Path;
  readonly vcsProcess: VcsProcess.VcsProcess["Service"];
}) {
  const { path, vcsProcess } = deps;
  const cache = new Map<string, CachedLocalSnapshot>();
  const inFlight = new Map<string, Deferred.Deferred<Option.Option<CachedLocalSnapshot>>>();

  const invalidate = (normalizedCwd: string) => {
    cache.delete(normalizedCwd);
    inFlight.delete(normalizedCwd);
  };

  const listGitIgnoredRoots = Effect.fn("WorkspaceEntries.listComposerIgnoredRoots")(function* (
    cwd: string,
  ) {
    const result = yield* vcsProcess
      .run({
        operation: "WorkspaceEntries.listComposerIgnoredRoots",
        command: "git",
        args: [
          "-c",
          "core.fsmonitor=false",
          "ls-files",
          "--others",
          "--ignored",
          "--exclude-standard",
          "--directory",
          "--no-empty-directory",
          "-z",
        ],
        cwd,
        allowNonZeroExit: true,
        timeoutMs: 4_000,
        maxOutputBytes: 4 * 1024 * 1024,
      })
      .pipe(Effect.orElseSucceed(() => undefined));
    if (!result || result.exitCode !== 0) return [];
    return result.stdout
      .split("\0")
      .filter((entry) => entry.length > 0)
      .map((entry) => entry.replaceAll("\\", "/"));
  });

  const getLocalSnapshot = Effect.fn("WorkspaceEntries.getComposerLocalSnapshot")(function* (
    normalizedCwd: string,
    realRoot: string,
    hostIsWindows: boolean,
  ): Effect.fn.Return<CachedLocalSnapshot> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const now = yield* Clock.currentTimeMillis;
      const cached = cache.get(normalizedCwd);
      if (cached && now < cached.expiresAtMs) {
        return cached;
      }

      const existing = inFlight.get(normalizedCwd);
      if (existing) {
        const awaited = yield* Deferred.await(existing);
        if (Option.isSome(awaited) && cache.get(normalizedCwd) === awaited.value) {
          return awaited.value;
        }
        continue;
      }

      const deferred = yield* Deferred.make<Option.Option<CachedLocalSnapshot>>();
      inFlight.set(normalizedCwd, deferred);

      const built = yield* Effect.gen(function* () {
        const ignoredRoots = yield* listGitIgnoredRoots(normalizedCwd);
        const snapshot = yield* Effect.promise(() =>
          buildLocalMentionSnapshot({
            path,
            realRoot,
            ignoredRoots,
            hostIsWindows,
          }),
        );
        const finishedAt = yield* Clock.currentTimeMillis;
        return {
          ...snapshot,
          expiresAtMs: finishedAt + LOCAL_SNAPSHOT_TTL_MS,
        } satisfies CachedLocalSnapshot;
      }).pipe(
        Effect.onExit((exit) =>
          Effect.gen(function* () {
            const current = inFlight.get(normalizedCwd) === deferred;
            if (current) {
              inFlight.delete(normalizedCwd);
            }
            if (Exit.isSuccess(exit)) {
              if (current) {
                if (cache.size >= LOCAL_SNAPSHOT_MAX_WORKSPACES && !cache.has(normalizedCwd)) {
                  const oldestKey = cache.keys().next().value;
                  if (oldestKey !== undefined) cache.delete(oldestKey);
                }
                cache.set(normalizedCwd, exit.value);
              }
              yield* Deferred.succeed(deferred, Option.some(exit.value));
            } else {
              yield* Deferred.succeed(deferred, Option.none());
            }
          }),
        ),
      );
      return built;
    }
    return { entries: [], truncated: true, expiresAtMs: 0 };
  });

  const validateWorktreeEntry = Effect.fn("WorkspaceEntries.validateWorktreeMentionEntry")(
    function* (normalizedCwd: string, candidatePath: string) {
      const hostIsWindows = yield* HostProcess.isWindows;
      const realRoot = yield* Effect.promise(() =>
        NodeFSP.realpath(normalizedCwd).catch(() => normalizedCwd),
      );
      return yield* Effect.promise(() =>
        resolveValidMentionEntry({
          path,
          realRoot,
          rawPath: candidatePath,
          hostIsWindows,
          kindFilter: "file",
          allowWorktreeRoot: true,
        }),
      );
    },
  );

  const search = Effect.fn("WorkspaceEntries.searchComposerMentions")(function* (input: {
    readonly normalizedCwd: string;
    readonly request: ProjectSearchEntriesInput;
    readonly searchIndex: WorkspaceSearchIndex.WorkspaceSearchIndex["Service"];
  }): Effect.fn.Return<
    ProjectSearchEntriesResult,
    WorkspaceSearchIndex.WorkspaceSearchIndexSearchFailed
  > {
    const { normalizedCwd, request, searchIndex } = input;
    const hostIsWindows = yield* HostProcess.isWindows;
    const now = yield* Clock.currentTimeMillis;
    const realRoot = yield* Effect.promise(() =>
      NodeFSP.realpath(normalizedCwd).catch(() => normalizedCwd),
    );
    const normalizedQuery = normalizeSearchQuery(request.query, {
      trimLeadingPattern: PATH_QUERY_PREFIX_PATTERN,
    });
    const mentionQuery = normalizeComposerMentionQuery(request.query);
    const isEmptyQuery = mentionQuery.length === 0;

    // 1. Validate caller-provided priority paths (pinned / recent mentioned / recent opened) in O(1).
    const requestedPriorityPaths = request.priorityPaths ?? [];
    const uniquePriorityPaths: string[] = [];
    const seenPriority = new Set<string>();
    for (const rawPriority of requestedPriorityPaths) {
      const dedupeKey = canonicalKey(rawPriority, hostIsWindows);
      if (!seenPriority.has(dedupeKey)) {
        seenPriority.add(dedupeKey);
        uniquePriorityPaths.push(rawPriority);
      }
    }

    const priorityResults = yield* Effect.forEach(
      uniquePriorityPaths,
      (rawPath) =>
        Effect.promise(async () => ({
          rawPath,
          entry: await resolveValidMentionEntry({
            path,
            realRoot,
            rawPath,
            hostIsWindows,
            allowWorktreeRoot: /^\.worktrees[\\/]/i.test(rawPath),
          }),
        })),
      { concurrency: STAT_BATCH_CONCURRENCY },
    );
    const priorityChecks = (() => {
      const valid: ProjectEntry[] = [];
      const missing: string[] = [];
      for (const item of priorityResults) {
        if (!item.entry) {
          missing.push(item.rawPath);
        } else if (request.kind === undefined || item.entry.kind === request.kind) {
          valid.push(item.entry);
        }
      }
      return { valid, missing };
    })();

    // 2. Direct O(1) resolution for an explicit in-project normal relative path.
    const explicitEntry = !isEmptyQuery
      ? yield* Effect.promise(() =>
          resolveValidMentionEntry({
            path,
            realRoot,
            rawPath: request.query,
            hostIsWindows,
            ...(request.kind !== undefined ? { kindFilter: request.kind } : {}),
          }),
        )
      : null;

    // 3. Cached bounded local snapshot (ignored docs/results + shallow doc/result dirs).
    const localSnapshot = yield* getLocalSnapshot(normalizedCwd, realRoot, hostIsWindows);

    // 4. Regular fff workspace index candidates.
    const indexFetchLimit = isEmptyQuery
      ? Math.min(
          EMPTY_QUERY_INDEX_FETCH_MAX,
          Math.max(request.limit * 4, EMPTY_QUERY_INDEX_FETCH_MIN),
        )
      : Math.min(
          NON_EMPTY_QUERY_INDEX_FETCH_MAX,
          Math.max(request.limit * 3, NON_EMPTY_QUERY_INDEX_FETCH_MIN),
        );

    let indexResult = yield* searchIndex.search(
      normalizedQuery,
      indexFetchLimit,
      request.kind,
      request.imageOnly,
    );

    // For multi-segment queries like `plans/j3-pr` or `j3-report`, fallback to space-separated terms in fff.
    if (!isEmptyQuery && indexResult.entries.length < request.limit) {
      const splitTerms = mentionQuery.split(/[/\\\-_,:\s]+/).filter(Boolean);
      const fallbackQuery = splitTerms.join(" ");
      if (splitTerms.length >= 2 && fallbackQuery !== normalizedQuery) {
        const fallbackResult = yield* searchIndex.search(
          fallbackQuery,
          indexFetchLimit,
          request.kind,
          request.imageOnly,
        );
        if (fallbackResult.entries.length > 0) {
          indexResult = {
            entries: [...indexResult.entries, ...fallbackResult.entries],
            truncated: indexResult.truncated || fallbackResult.truncated,
          };
        }
      }
    }

    // 5. Merge candidates, filtering sensitive files and excluded heavy directories.
    const candidateMap = new Map<
      string,
      { readonly entry: ProjectEntry; readonly verified: boolean }
    >();
    const addCandidate = (entry: ProjectEntry, options?: { readonly verified?: boolean }) => {
      if (request.kind !== undefined && entry.kind !== request.kind) return;
      const normalized = normalizeMentionRelativePath(entry.path);
      if (
        !normalized ||
        isSensitiveMentionPath(normalized) ||
        (!options?.verified && isExcludedMentionPath(normalized))
      ) {
        return;
      }
      const key = canonicalKey(normalized, hostIsWindows);
      const existing = candidateMap.get(key);
      if (!existing) {
        candidateMap.set(key, {
          entry: { ...entry, path: normalized },
          verified: options?.verified === true,
        });
      } else {
        candidateMap.set(key, {
          entry:
            options?.verified === true
              ? { ...existing.entry, ...entry, path: normalized }
              : existing.entry.modifiedAtMs === undefined && entry.modifiedAtMs !== undefined
                ? { ...existing.entry, modifiedAtMs: entry.modifiedAtMs }
                : existing.entry,
          verified: existing.verified || options?.verified === true,
        });
      }
    };

    if (explicitEntry) {
      addCandidate(explicitEntry, { verified: true });
    }
    for (const entry of priorityChecks.valid) {
      addCandidate(entry, { verified: true });
    }
    for (const entry of localSnapshot.entries) {
      if (isEmptyQuery || scoreComposerFileQuery(entry.path, entry.kind, request.query) !== null) {
        addCandidate(entry);
      }
    }
    for (const entry of indexResult.entries) {
      addCandidate(entry);
    }

    // Preserve priority paths at the front of the server slice so client-pinned/recent files survive truncation.
    const priorityTimestamps = new Map<string, number>();
    const basePriorityTimestamp = priorityChecks.valid.length + 1;
    for (let index = 0; index < priorityChecks.valid.length; index += 1) {
      priorityTimestamps.set(priorityChecks.valid[index]!.path, basePriorityTimestamp - index);
    }

    const preRanked = rankComposerFileEntries(
      [...candidateMap.values()].map((item) => item.entry),
      {
        query: request.query,
        signals: { pinned: priorityTimestamps },
        nowMs: now,
        limit: Math.max(request.limit + QUERY_VALIDATE_BUFFER, QUERY_VALIDATE_MIN),
        caseInsensitivePaths: hostIsWindows,
      },
    );

    // Lazily validate enough top unverified candidates so freshly edited files behind stale cached mtimes still enter re-ranking.
    const validationTarget = Math.min(
      preRanked.length,
      Math.max(request.limit * 4, request.limit + QUERY_VALIDATE_BUFFER),
    );
    const validatedEntries: ProjectEntry[] = [];
    let validatedOffset = 0;
    while (validatedEntries.length < validationTarget && validatedOffset < preRanked.length) {
      const remainingNeeded = validationTarget - validatedEntries.length;
      const batchSize = Math.min(STAT_BATCH_CONCURRENCY, remainingNeeded);
      const batch = preRanked.slice(validatedOffset, validatedOffset + batchSize);
      validatedOffset += batch.length;
      const batchResults = yield* Effect.forEach(
        batch,
        (entry) => {
          const meta = candidateMap.get(canonicalKey(entry.path, hostIsWindows));
          if (meta?.verified) return Effect.succeed<ProjectEntry | null>(entry);
          return Effect.promise(async () => {
            const resolved = await resolveValidMentionEntry({
              path,
              realRoot,
              rawPath: entry.path,
              hostIsWindows,
              ...(request.kind !== undefined ? { kindFilter: request.kind } : {}),
            });
            if (!resolved) return null;
            return entry.ignored ? { ...resolved, ignored: true } : resolved;
          });
        },
        { concurrency: STAT_BATCH_CONCURRENCY },
      );
      for (const item of batchResults) {
        if (item !== null) {
          validatedEntries.push(item);
        }
      }
    }

    const ranked = rankComposerFileEntries(validatedEntries, {
      query: request.query,
      signals: { pinned: priorityTimestamps },
      nowMs: now,
      limit: request.limit,
      caseInsensitivePaths: hostIsWindows,
    });

    return {
      entries: ranked,
      truncated:
        indexResult.truncated ||
        localSnapshot.truncated ||
        validatedEntries.length > ranked.length ||
        validatedOffset < preRanked.length,
      ...(priorityChecks.missing.length > 0
        ? { missingPriorityPaths: priorityChecks.missing }
        : {}),
    };
  });

  return { invalidate, search, validateWorktreeEntry };
}
