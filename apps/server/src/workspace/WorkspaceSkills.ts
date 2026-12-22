// oxlint-disable effecttsgo/node-builtin-import -- atomic temp-file writes and symlink checks need Node fs/promises
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";

import {
  WORKSPACE_SKILL_ROOTS,
  WORKSPACE_SKILL_SLUG_PATTERN,
  type ProjectCreateSkillInput,
  type ProjectCreateSkillResult,
  type ProjectDeleteSkillInput,
  type ProjectDeleteSkillResult,
  type ProjectSkillFailureReason,
  type WorkspaceSkillRoot,
} from "@t3tools/contracts";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Hex from "effect/encoding/Hex";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";
import * as KnownWorkspaces from "./KnownWorkspaces.ts";
import * as WorkspaceEntries from "./WorkspaceEntries.ts";

const ALLOWED_ROOTS = new Set<string>(WORKSPACE_SKILL_ROOTS);
const WINDOWS_RESERVED_NAMES = new Set([
  "con",
  "prn",
  "aux",
  "nul",
  "com1",
  "com2",
  "com3",
  "com4",
  "com5",
  "com6",
  "com7",
  "com8",
  "com9",
  "lpt1",
  "lpt2",
  "lpt3",
  "lpt4",
  "lpt5",
  "lpt6",
  "lpt7",
  "lpt8",
  "lpt9",
]);
const SKILL_FILE_NAME = "SKILL.md";
const MANAGED_RECEIPTS_FILE_NAME = "managed-workspace-skills.json";
const MAX_MANAGED_RECEIPTS = 2048;

const ManagedSkillReceipt = Schema.Struct({
  workspaceRoot: Schema.String,
  root: Schema.Literals(WORKSPACE_SKILL_ROOTS),
  slug: Schema.String,
  fileName: Schema.Literal(SKILL_FILE_NAME),
  sha256: Schema.String,
  createdAt: Schema.String,
});
type ManagedSkillReceipt = typeof ManagedSkillReceipt.Type;

const ManagedSkillReceiptStore = Schema.Struct({
  version: Schema.Literal(1),
  entries: Schema.Array(ManagedSkillReceipt),
});
const receiptStoreJson = Schema.fromJsonString(ManagedSkillReceiptStore, { space: 2 });
const decodeReceiptStore = Schema.decodeUnknownOption(receiptStoreJson);
const encodeReceiptStore = Schema.encodeEffect(receiptStoreJson);

export class WorkspaceSkillError extends Schema.TaggedError<WorkspaceSkillError>()(
  "WorkspaceSkillError",
  {
    cwd: Schema.String,
    relativePath: Schema.String,
    reason: Schema.Literals([
      "conflict",
      "invalid-slug",
      "not-found",
      "not-empty",
      "unmanaged",
      "modified",
      "outside-root",
      "symlink",
      "unknown-workspace",
      "io",
    ]),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "conflict":
        return `A skill already exists at '${this.relativePath}'. Choose a different skill ID.`;
      case "invalid-slug":
        return `Skill ID is invalid or reserved for '${this.relativePath}'.`;
      case "not-found":
        return `Skill '${this.relativePath}' was not found.`;
      case "not-empty":
        return `Refused to delete '${this.relativePath}' because its folder contains additional files.`;
      case "unmanaged":
        return `Refused to delete '${this.relativePath}' because it was not created by this server.`;
      case "modified":
        return `Refused to delete '${this.relativePath}' because its contents changed since creation.`;
      case "outside-root":
        return `Skill path '${this.relativePath}' resolves outside the workspace root.`;
      case "symlink":
        return `Refused to modify '${this.relativePath}' through a symbolic link or junction.`;
      case "unknown-workspace":
        return `Workspace '${this.cwd}' is not registered.`;
      case "io":
        return `Failed to update skill '${this.relativePath}'.`;
    }
  }
}

const isWorkspaceSkillError = Schema.is(WorkspaceSkillError);

export class WorkspaceSkills extends Context.Service<
  WorkspaceSkills,
  {
    readonly createSkill: (
      input: ProjectCreateSkillInput,
    ) => Effect.Effect<ProjectCreateSkillResult, WorkspaceSkillError>;
    readonly deleteSkill: (
      input: ProjectDeleteSkillInput,
    ) => Effect.Effect<ProjectDeleteSkillResult, WorkspaceSkillError>;
  }
>()("t3/workspace/WorkspaceSkills") {}

function isValidSkillSlug(slug: string): boolean {
  if (!WORKSPACE_SKILL_SLUG_PATTERN.test(slug)) return false;
  const lowered = slug.toLowerCase();
  if (WINDOWS_RESERVED_NAMES.has(lowered)) return false;
  if (lowered === "anthropic-skills" || lowered.startsWith("anthropic-skills:")) return false;
  return true;
}

function isInsideRealRoot(path: Path.Path, realWorkspaceRoot: string, targetPath: string): boolean {
  const relative = path.relative(realWorkspaceRoot, targetPath);
  return !(
    relative.length === 0 ||
    relative.startsWith(`..${path.sep}`) ||
    relative === ".." ||
    path.isAbsolute(relative)
  );
}

const isGitMetadataSegment = (segment: string): boolean => {
  const normalized = (segment.split(":")[0] ?? "").replace(/[. ]+$/, "").toUpperCase();
  return normalized === ".GIT" || normalized === "GIT~1";
};

function formatFrontmatterScalar(value: string): string {
  // fx strips only outer quotes without unescaping `\"` or `\\`, so prefer quotes that need no escapes.
  if (!value.includes('"') && !value.includes("\\")) {
    return `"${value}"`;
  }
  if (!value.includes("'")) {
    return `'${value}'`;
  }
  const safeBareYaml =
    !/^[-?:,[\]{}#&*!|>'"%@`]/.test(value) &&
    !/['"]$/.test(value) &&
    !value.includes(": ") &&
    !value.includes(" #") &&
    !value.endsWith(":");
  if (safeBareYaml) {
    return value;
  }
  return JSON.stringify(value);
}

/**
 * Formats SKILL.md with single-line safe frontmatter so Claude, Codex, Cursor,
 * Antigravity, OpenCode, Pi, and fx's line-based parser all read it cleanly.
 */
export function formatWorkspaceSkillMarkdown(input: {
  readonly slug: string;
  readonly description: string;
  readonly instructions: string;
}): string {
  const singleLineDescription = input.description
    .replaceAll(/\r?\n+/g, " ")
    .replaceAll(/\s+/g, " ")
    .trim();
  const body = input.instructions.replaceAll(/\r\n/g, "\n").trim();
  return [
    "---",
    `name: ${input.slug}`,
    `description: ${formatFrontmatterScalar(singleLineDescription)}`,
    "---",
    "",
    body,
    "",
  ].join("\n");
}

function skillError(
  cwd: string,
  relativePath: string,
  reason: ProjectSkillFailureReason,
  cause?: unknown,
): WorkspaceSkillError {
  return new WorkspaceSkillError({
    cwd,
    relativePath,
    reason,
    ...(cause === undefined ? {} : { cause }),
  });
}

const WINDOWS_RMDIR_RETRY_CODES = new Set(["EBUSY", "EPERM", "EACCES", "ENOTEMPTY"]);
const WINDOWS_RMDIR_RETRY_DELAYS = ["40 millis", "80 millis", "140 millis", "220 millis"] as const;

const rmdirWithWindowsRetry = Effect.fnUntraced(function* (
  dirPath: string,
  isWindows: boolean,
  cwd: string,
  relativePath: string,
) {
  for (let attempt = 0; ; attempt += 1) {
    const removed = yield* Effect.tryPromise({
      try: () => NodeFSP.rmdir(dirPath),
      catch: (cause) => skillError(cwd, relativePath, "io", cause),
    }).pipe(Effect.result);
    if (removed._tag === "Success") return;
    const code = errnoCode(removed.failure.cause);
    const delay = WINDOWS_RMDIR_RETRY_DELAYS[attempt];
    if (
      !isWindows ||
      delay === undefined ||
      code === undefined ||
      !WINDOWS_RMDIR_RETRY_CODES.has(code)
    ) {
      return yield* removed.failure;
    }
    yield* Effect.sleep(delay);
  }
});

function errnoCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error
    ? String((error as NodeJS.ErrnoException).code)
    : undefined;
}

function normalizeWorkspaceReceiptKey(workspaceRoot: string, isWindows: boolean): string {
  const normalized = workspaceRoot.replaceAll("\\", "/").replace(/\/+$/g, "");
  return isWindows ? normalized.toLowerCase() : normalized;
}

function matchesReceipt(
  entry: ManagedSkillReceipt,
  input: {
    readonly workspaceRoot: string;
    readonly root: WorkspaceSkillRoot;
    readonly slug: string;
  },
  isWindows: boolean,
): boolean {
  return (
    normalizeWorkspaceReceiptKey(entry.workspaceRoot, isWindows) ===
      normalizeWorkspaceReceiptKey(input.workspaceRoot, isWindows) &&
    entry.root === input.root &&
    // Always compare slug case-sensitively so a differently-cased folder never matches.
    entry.slug === input.slug &&
    entry.fileName === SKILL_FILE_NAME
  );
}

const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const serverConfig = yield* ServerConfig.ServerConfig;
  const digest = yield* Digest.Digest;
  const knownWorkspaces = yield* KnownWorkspaces.KnownWorkspaces;
  const workspaceEntries = yield* WorkspaceEntries.WorkspaceEntries;

  const isWindows = platform === "win32";
  const receiptsPath = path.join(serverConfig.stateDir, MANAGED_RECEIPTS_FILE_NAME);
  const receiptLock = yield* Semaphore.make(1);

  const sha256Hex = (bytes: Uint8Array, cwd: string, relativePath: string) =>
    digest.digest(Digest.sha256, bytes).pipe(
      Effect.map(Hex.encode),
      Effect.mapError((cause) => skillError(cwd, relativePath, "io", cause)),
    );

  const readReceipts = Effect.fnUntraced(function* (cwd: string, relativePath: string) {
    const raw = yield* Effect.tryPromise({
      try: async (): Promise<string | null> => {
        try {
          return await NodeFSP.readFile(receiptsPath, "utf8");
        } catch (error) {
          if (errnoCode(error) === "ENOENT") return null;
          throw error;
        }
      },
      catch: (cause) => skillError(cwd, relativePath, "io", cause),
    });
    if (raw === null) return [];
    const decoded = decodeReceiptStore(raw);
    if (decoded._tag === "Some") return decoded.value.entries;
    const corruptDigest = yield* sha256Hex(new TextEncoder().encode(raw), cwd, relativePath);
    const backupPath = `${receiptsPath}.corrupt-${corruptDigest.slice(0, 8)}.bak`;
    const backupSaved = yield* Effect.promise(() =>
      NodeFSP.copyFile(receiptsPath, backupPath, NodeFS.constants.COPYFILE_EXCL).then(
        () => true,
        (error) => errnoCode(error) === "EEXIST",
      ),
    );
    return yield* skillError(
      cwd,
      relativePath,
      "io",
      new Error(
        backupSaved
          ? `Corrupted managed workspace skills receipt store at ${receiptsPath}; preserved backup at ${backupPath}.`
          : `Corrupted managed workspace skills receipt store at ${receiptsPath}.`,
      ),
    );
  });

  const writeReceipts = Effect.fnUntraced(function* (
    entries: ReadonlyArray<ManagedSkillReceipt>,
    cwd: string,
    relativePath: string,
  ) {
    const payload = yield* encodeReceiptStore({
      version: 1,
      entries: entries.slice(-MAX_MANAGED_RECEIPTS),
    }).pipe(Effect.mapError((cause) => skillError(cwd, relativePath, "io", cause)));
    yield* writeFileStringAtomically({
      filePath: receiptsPath,
      contents: `${payload}\n`,
    }).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
      Effect.provideService(HostProcess.Platform, platform),
      Effect.mapError((cause) => skillError(cwd, relativePath, "io", cause)),
    );
  });

  const assertKnownWorkspace = (cwd: string, relativePath: string) =>
    knownWorkspaces
      .assertContains(cwd)
      .pipe(Effect.mapError((cause) => skillError(cwd, relativePath, "unknown-workspace", cause)));

  const resolveRealWorkspaceRoot = (cwd: string, relativePath: string) =>
    Effect.tryPromise({
      try: () => NodeFSP.realpath(path.resolve(cwd)),
      catch: (cause) => skillError(cwd, relativePath, "io", cause),
    });

  /**
   * Walks every directory segment from realWorkspaceRoot, rejecting symbolic links,
   * NTFS junctions, non-directories, `.git`, and (when `requireExactCase` is true)
   * case-mismatched directory names on case-insensitive filesystems.
   */
  const assertSegmentsSafe = (input: {
    readonly cwd: string;
    readonly relativePath: string;
    readonly realWorkspaceRoot: string;
    readonly segments: ReadonlyArray<string>;
    readonly requireExactCase: boolean;
  }) =>
    Effect.tryPromise({
      try: async () => {
        let current = input.realWorkspaceRoot;
        for (const segment of input.segments) {
          if (isGitMetadataSegment(segment)) {
            throw skillError(input.cwd, input.relativePath, "outside-root");
          }
          const parent = current;
          current = path.join(parent, segment);
          let stats: NodeFS.Stats | null = null;
          try {
            stats = await NodeFSP.lstat(current);
          } catch (error) {
            if (errnoCode(error) === "ENOENT") {
              if (input.requireExactCase) {
                throw skillError(input.cwd, input.relativePath, "not-found", error);
              }
              break;
            }
            throw error;
          }
          if (stats.isSymbolicLink()) {
            throw skillError(input.cwd, input.relativePath, "symlink");
          }
          if (!stats.isDirectory()) {
            throw skillError(
              input.cwd,
              input.relativePath,
              input.requireExactCase ? "not-found" : "conflict",
            );
          }
          if (input.requireExactCase) {
            const parentEntries = await NodeFSP.readdir(parent);
            if (!parentEntries.includes(segment)) {
              throw skillError(input.cwd, input.relativePath, "not-found");
            }
          }
          const resolved = await NodeFSP.realpath(current);
          if (!isInsideRealRoot(path, input.realWorkspaceRoot, resolved)) {
            throw skillError(input.cwd, input.relativePath, "outside-root");
          }
        }
      },
      catch: (cause) =>
        isWorkspaceSkillError(cause)
          ? cause
          : skillError(input.cwd, input.relativePath, "io", cause),
    });

  const createSkill: WorkspaceSkills["Service"]["createSkill"] = Effect.fn(
    "WorkspaceSkills.createSkill",
  )(function* (input) {
    const slug = input.slug.trim();
    const relativePath = `${input.root}/${slug}/${SKILL_FILE_NAME}`;
    if (!ALLOWED_ROOTS.has(input.root) || !isValidSkillSlug(slug)) {
      return yield* skillError(input.cwd, relativePath, "invalid-slug");
    }

    yield* assertKnownWorkspace(input.cwd, relativePath);
    const realWorkspaceRoot = yield* resolveRealWorkspaceRoot(input.cwd, relativePath);
    const rootSegments = input.root.split("/");
    const rootDirectory = path.join(realWorkspaceRoot, ...rootSegments);
    const skillDirectory = path.join(rootDirectory, slug);
    const skillFilePath = path.join(skillDirectory, SKILL_FILE_NAME);

    if (
      !isInsideRealRoot(path, realWorkspaceRoot, rootDirectory) ||
      !isInsideRealRoot(path, realWorkspaceRoot, skillDirectory)
    ) {
      return yield* skillError(input.cwd, relativePath, "outside-root");
    }

    const contents = formatWorkspaceSkillMarkdown({
      slug,
      description: input.description,
      instructions: input.instructions,
    });
    const contentBytes = new TextEncoder().encode(contents);
    const contentDigest = yield* sha256Hex(contentBytes, input.cwd, relativePath);

    yield* receiptLock.withPermits(1)(
      Effect.gen(function* () {
        yield* assertSegmentsSafe({
          cwd: input.cwd,
          relativePath,
          realWorkspaceRoot,
          segments: [...rootSegments, slug],
          requireExactCase: false,
        });

        // Reject exact or case-insensitive collisions before creating anything.
        yield* Effect.tryPromise({
          try: async () => {
            try {
              const existingEntries = await NodeFSP.readdir(rootDirectory);
              const loweredSlug = slug.toLowerCase();
              if (existingEntries.some((entry) => entry.toLowerCase() === loweredSlug)) {
                throw skillError(input.cwd, relativePath, "conflict");
              }
            } catch (error) {
              if (isWorkspaceSkillError(error)) throw error;
              if (errnoCode(error) !== "ENOENT") throw error;
            }
          },
          catch: (cause) =>
            isWorkspaceSkillError(cause) ? cause : skillError(input.cwd, relativePath, "io", cause),
        });

        let createdSkillDirectory = false;
        yield* Effect.tryPromise({
          try: async () => {
            await NodeFSP.mkdir(rootDirectory, { recursive: true });
            const rootStats = await NodeFSP.lstat(rootDirectory);
            if (rootStats.isSymbolicLink() || !rootStats.isDirectory()) {
              throw skillError(input.cwd, relativePath, "symlink");
            }
            const resolvedRoot = await NodeFSP.realpath(rootDirectory);
            if (!isInsideRealRoot(path, realWorkspaceRoot, resolvedRoot)) {
              throw skillError(input.cwd, relativePath, "outside-root");
            }

            try {
              await NodeFSP.mkdir(skillDirectory);
            } catch (error) {
              if (errnoCode(error) === "EEXIST") {
                throw skillError(input.cwd, relativePath, "conflict", error);
              }
              throw error;
            }
            createdSkillDirectory = true;

            const dirStats = await NodeFSP.lstat(skillDirectory);
            if (dirStats.isSymbolicLink() || !dirStats.isDirectory()) {
              throw skillError(input.cwd, relativePath, "symlink");
            }

            try {
              await NodeFSP.writeFile(skillFilePath, contentBytes, {
                flag:
                  NodeFS.constants.O_WRONLY |
                  NodeFS.constants.O_CREAT |
                  NodeFS.constants.O_EXCL |
                  (NodeFS.constants.O_NOFOLLOW ?? 0),
              });
            } catch (error) {
              if (errnoCode(error) === "EEXIST") {
                throw skillError(input.cwd, relativePath, "conflict", error);
              }
              throw error;
            }
          },
          catch: (cause) =>
            isWorkspaceSkillError(cause) ? cause : skillError(input.cwd, relativePath, "io", cause),
        }).pipe(
          Effect.tapError(() =>
            createdSkillDirectory
              ? rmdirWithWindowsRetry(skillDirectory, isWindows, input.cwd, relativePath).pipe(
                  Effect.ignore,
                )
              : Effect.void,
          ),
        );

        const cleanupCreatedSkill = Effect.promise(() =>
          NodeFSP.unlink(skillFilePath).catch(() => undefined),
        ).pipe(
          Effect.andThen(
            rmdirWithWindowsRetry(skillDirectory, isWindows, input.cwd, relativePath).pipe(
              Effect.ignore,
            ),
          ),
        );
        const existingReceipts = yield* readReceipts(input.cwd, relativePath).pipe(
          Effect.tapError(() => cleanupCreatedSkill),
        );
        const filtered = existingReceipts.filter(
          (entry) =>
            !matchesReceipt(
              entry,
              { workspaceRoot: realWorkspaceRoot, root: input.root, slug },
              isWindows,
            ),
        );
        const nextReceipt: ManagedSkillReceipt = {
          workspaceRoot: realWorkspaceRoot,
          root: input.root,
          slug,
          fileName: SKILL_FILE_NAME,
          sha256: contentDigest,
          createdAt: DateTime.formatIso(yield* DateTime.now),
        };
        yield* writeReceipts([...filtered, nextReceipt], input.cwd, relativePath).pipe(
          Effect.tapError(() => cleanupCreatedSkill),
        );
      }),
    );

    yield* workspaceEntries.refresh(input.cwd);
    return {
      relativePath,
      path: skillFilePath,
      root: input.root,
      slug,
    };
  });

  const deleteSkill: WorkspaceSkills["Service"]["deleteSkill"] = Effect.fn(
    "WorkspaceSkills.deleteSkill",
  )(function* (input) {
    const slug = input.slug.trim();
    const relativePath = `${input.root}/${slug}/${SKILL_FILE_NAME}`;
    if (!ALLOWED_ROOTS.has(input.root) || !isValidSkillSlug(slug)) {
      return yield* skillError(input.cwd, relativePath, "invalid-slug");
    }

    yield* assertKnownWorkspace(input.cwd, relativePath);
    const realWorkspaceRoot = yield* resolveRealWorkspaceRoot(input.cwd, relativePath);
    const rootSegments = input.root.split("/");
    const rootDirectory = path.join(realWorkspaceRoot, ...rootSegments);
    const skillDirectory = path.join(rootDirectory, slug);
    const skillFilePath = path.join(skillDirectory, SKILL_FILE_NAME);

    if (
      !isInsideRealRoot(path, realWorkspaceRoot, rootDirectory) ||
      !isInsideRealRoot(path, realWorkspaceRoot, skillDirectory)
    ) {
      return yield* skillError(input.cwd, relativePath, "outside-root");
    }

    yield* receiptLock.withPermits(1)(
      Effect.gen(function* () {
        const receipts = yield* readReceipts(input.cwd, relativePath);
        const receipt = receipts.find((entry) =>
          matchesReceipt(
            entry,
            { workspaceRoot: realWorkspaceRoot, root: input.root, slug },
            isWindows,
          ),
        );
        if (!receipt) {
          return yield* skillError(input.cwd, relativePath, "unmanaged");
        }

        // Verify every segment exists with exact case and zero symlinks/junctions.
        yield* assertSegmentsSafe({
          cwd: input.cwd,
          relativePath,
          realWorkspaceRoot,
          segments: [...rootSegments, slug],
          requireExactCase: true,
        });

        const fileBytes = yield* Effect.tryPromise({
          try: async () => {
            const entries = await NodeFSP.readdir(skillDirectory);
            if (entries.length === 0) {
              throw skillError(input.cwd, relativePath, "not-found");
            }
            if (entries.length !== 1) {
              throw skillError(input.cwd, relativePath, "not-empty");
            }
            if (entries[0] !== SKILL_FILE_NAME) {
              throw skillError(input.cwd, relativePath, "not-found");
            }

            const fileStats = await NodeFSP.lstat(skillFilePath);
            if (fileStats.isSymbolicLink()) {
              throw skillError(input.cwd, relativePath, "symlink");
            }
            if (!fileStats.isFile()) {
              throw skillError(input.cwd, relativePath, "not-empty");
            }

            const handle = await NodeFSP.open(
              skillFilePath,
              NodeFS.constants.O_RDONLY | (NodeFS.constants.O_NOFOLLOW ?? 0),
            );
            try {
              const handleStats = await handle.stat();
              if (!handleStats.isFile()) {
                throw skillError(input.cwd, relativePath, "not-empty");
              }
              return await handle.readFile();
            } finally {
              await handle.close();
            }
          },
          catch: (cause) =>
            isWorkspaceSkillError(cause) ? cause : skillError(input.cwd, relativePath, "io", cause),
        });

        const actualDigest = yield* sha256Hex(fileBytes, input.cwd, relativePath);
        if (actualDigest !== receipt.sha256) {
          return yield* skillError(input.cwd, relativePath, "modified");
        }

        yield* Effect.tryPromise({
          try: () => NodeFSP.unlink(skillFilePath),
          catch: (cause) => skillError(input.cwd, relativePath, "io", cause),
        });
        yield* rmdirWithWindowsRetry(skillDirectory, isWindows, input.cwd, relativePath);

        const remainingReceipts = receipts.filter(
          (entry) =>
            !matchesReceipt(
              entry,
              { workspaceRoot: realWorkspaceRoot, root: input.root, slug },
              isWindows,
            ),
        );
        yield* writeReceipts(remainingReceipts, input.cwd, relativePath);
      }),
    );

    yield* workspaceEntries.refresh(input.cwd);
    return {
      relativePath,
      deleted: true as const,
    };
  });

  return WorkspaceSkills.of({ createSkill, deleteSkill });
});

export const layer = Layer.effect(WorkspaceSkills, make);
