import * as DateTime from "effect/DateTime";
import {
  BOT_MEMORY_MAX_CHARS,
  BOT_PROJECT_MEMORY_MAX_CHARS,
  BOT_SOUL_MAX_CHARS,
  BotId,
  BotMemoryError,
  type BotGetProfileContentInput,
  type BotUpdateProfileContentInput,
  type BotGetProjectMemoryInput,
  type BotUpdateProjectMemoryInput,
  type BotDisplaySnapshot,
  type CollaborationBotProfile,
  type OrchestratorMcpBotMemoryScope,
} from "@t3tools/contracts";
import { resolveBotAvatarPreset } from "@t3tools/shared/botAvatars";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Digest from "effect/crypto/Digest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { retryWindowsRenameLock } from "@t3tools/shared/atomicWrite";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";

export function displaySnapshot(
  bot: CollaborationBotProfile,
  selection = bot.modelSelection,
  customAvatarUrl?: string,
): BotDisplaySnapshot {
  const avatar = resolveBotAvatarPreset(bot.avatar, selection);
  return {
    name: bot.name,
    role: bot.role,
    ...(avatar.source === "custom"
      ? customAvatarUrl
        ? { customAvatarUrl }
        : {}
      : avatar.presetId
        ? { avatarPresetId: avatar.presetId }
        : {}),
    ...(bot.avatar.badgeText ? { badgeText: bot.avatar.badgeText } : {}),
    ...(bot.avatar.accentColor ? { accentColor: bot.avatar.accentColor } : {}),
  };
}

const unavailable = (message = "Bot memory unavailable.", cause?: unknown) =>
  new BotMemoryError({ reason: "unavailable", message, cause });
const ioError = (cause: unknown) => unavailable("Bot storage unavailable.", cause);
const avatarPattern = /^([a-f0-9]{64})\.(png|jpg|webp)$/;
function imageType(bytes: Uint8Array) {
  const at = (offset: number, ...signature: number[]) =>
    signature.every((v, i) => bytes[offset + i] === v);
  if (bytes.length >= 24 && at(0, 137, 80, 78, 71, 13, 10, 26, 10) && at(12, 73, 72, 68, 82))
    return "png";
  if (bytes.length >= 12 && at(0, 255, 216, 255) && at(bytes.length - 2, 255, 217)) return "jpg";
  if (bytes.length >= 20 && at(0, 82, 73, 70, 70) && at(8, 87, 69, 66, 80, 86, 80, 56))
    return "webp";
  return undefined;
}
const isBotId = Schema.is(BotId);
const validId = (id: string) =>
  id.length > 0 &&
  id.trim() === id &&
  !id.includes("..") &&
  !/[. ]$|[\\/:*?"<>|\p{Cc}]/u.test(id) &&
  !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(id);
type Versions = {
  globalMemoryUpdatedAt: string | null;
  projectMemoryUpdatedAt: string | null;
  projectSharedUpdatedAt: string | null;
};
const versionKey = {
  bot_global: "globalMemoryUpdatedAt",
  bot_project: "projectMemoryUpdatedAt",
  project_shared: "projectSharedUpdatedAt",
} as const;
type ProfileUpdate = BotUpdateProfileContentInput & { mode?: "append" | "replace" };

const make = Effect.gen(function* () {
  const settings = yield* ServerSettings.ServerSettingsService;
  const fs = yield* FileSystem.FileSystem;
  const digest = yield* Digest.Digest;
  const platform = yield* HostProcess.Platform;
  const hash = (input: Uint8Array | string) =>
    digest
      .digestHex(Digest.sha256, typeof input === "string" ? new TextEncoder().encode(input) : input)
      .pipe(Effect.mapError(ioError));
  const path = yield* Path.Path;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const canonicalState = yield* fs
    .realPath(stateDir)
    .pipe(Effect.orElseSucceed(() => path.resolve(stateDir)));
  const root = path.resolve(canonicalState, "bots");
  const context = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const locks = new Map<string, { mutex: Semaphore.Semaphore; users: number }>();
  const lock =
    (key: string) =>
    <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.acquireUseRelease(
        Effect.sync(() => {
          const entry = locks.get(key) ?? { mutex: Semaphore.makeUnsafe(1), users: 0 };
          entry.users++;
          locks.set(key, entry);
          return entry;
        }),
        (entry) => entry.mutex.withPermits(1)(effect),
        (entry) =>
          Effect.sync(() => {
            if (--entry.users === 0) locks.delete(key);
          }),
      );
  type SessionMemory = {
    readonly identityOrdinal: number;
    readonly runOrdinal: number;
    readonly versions: Partial<Versions>;
    readonly acknowledged: Record<keyof Versions, number>;
  };
  const seen = new Map<string, SessionMemory>();
  const remember = (session: string, versions: SessionMemory) => {
    seen.delete(session);
    seen.set(session, versions);
    if (seen.size > 4096) seen.delete(seen.keys().next().value ?? "");
  };
  const checked = Effect.fn("BotMemoryService.checked")(function* (...parts: string[]) {
    let current = canonicalState;
    for (const part of ["bots", ...parts]) {
      current = path.resolve(current, part);
      if (current !== root && !current.startsWith(root + path.sep))
        return yield* unavailable("Invalid Bot path.");
      const link = yield* fs.readLink(current).pipe(
        Effect.catchIf(
          (error) =>
            error.reason._tag === "NotFound" ||
            (error.cause instanceof Error &&
              "code" in error.cause &&
              error.cause.code === "EINVAL"),
          () => Effect.succeed(null),
        ),
        Effect.mapError(ioError),
      );
      if (link !== null) return yield* unavailable("Bot storage cannot follow links.");
    }
    return current;
  });
  const authorize = Effect.fn("BotMemoryService.authorize")(function* (
    input: BotGetProfileContentInput | BotGetProjectMemoryInput,
  ) {
    if (
      (input.projectId !== undefined && !validId(input.projectId)) ||
      ("botId" in input && (!isBotId(input.botId) || !validId(input.botId)))
    )
      return yield* unavailable("Invalid Bot or project id.");
    const config = yield* (settings.getBotSettings ?? settings.getSettings).pipe(
      Effect.mapError(ioError),
    );
    if (!config.botModeEnabled) return yield* unavailable("Bot mode is disabled.");
    if ("botId" in input && !Object.hasOwn(config.collaboration.bots, input.botId))
      return yield* new BotMemoryError({ reason: "not_found", message: "Unknown Bot." });
    return "botId" in input ? config.collaboration.bots[input.botId] : undefined;
  });
  const readAvatar = Effect.fn("BotMemoryService.readAvatar")(function* (name: string) {
    const match = avatarPattern.exec(name);
    if (!match) return yield* unavailable("Invalid avatar name.");
    const file = yield* checked("avatars", name);
    const info = yield* fs.stat(file).pipe(Effect.mapError(ioError));
    if (info.size > 49152n) return yield* unavailable("Invalid avatar size.");
    const bytes = yield* fs.readFile(file).pipe(Effect.mapError(ioError));
    if (imageType(bytes) !== match[2] || (yield* hash(bytes)) !== match[1])
      return yield* unavailable("Invalid avatar.");
    return { bytes, contentType: match[2] === "jpg" ? "image/jpeg" : "image/" + match[2] };
  });
  const snapshot = Effect.fn("BotMemoryService.snapshot")(function* (
    bot: CollaborationBotProfile,
    selection = bot.modelSelection,
  ) {
    const avatar = resolveBotAvatarPreset(bot.avatar, selection);
    if (avatar.source !== "custom") return displaySnapshot(bot, selection);
    const [header, encoded] = avatar.dataUrl.split(",");
    const bytes = Buffer.from(encoded ?? "", "base64");
    if (bytes.toString("base64") !== encoded) return yield* unavailable("Invalid avatar encoding.");
    const ext = imageType(bytes);
    if (!ext || header !== "data:image/" + (ext === "jpg" ? "jpeg" : ext) + ";base64")
      return yield* unavailable("Invalid Bot avatar image.");
    const name = (yield* hash(bytes)) + "." + ext;
    yield* lock("avatar:" + name)(
      Effect.scoped(
        Effect.gen(function* () {
          const target = yield* checked("avatars", name);
          if (yield* fs.exists(target).pipe(Effect.mapError(ioError))) return;
          const directory = path.dirname(target);
          yield* fs.makeDirectory(directory, { recursive: true }).pipe(Effect.mapError(ioError));
          const temp = yield* fs.makeTempFileScoped({ directory }).pipe(Effect.mapError(ioError));
          yield* fs.writeFile(temp, bytes).pipe(Effect.mapError(ioError));
          yield* fs
            .rename(temp, target)
            .pipe(retryWindowsRenameLock(platform), Effect.mapError(ioError));
        }),
      ),
    );
    return displaySnapshot(bot, selection, "/api/bot-avatars/" + name);
  });
  const versionsByFile = new Map<string, { digest: string; time: number }>();
  const read = Effect.fn("BotMemoryService.read")(function* (parts: string[] | undefined) {
    if (!parts) return { content: "", updatedAt: null };
    const file = yield* checked(...parts);
    const info = yield* fs.stat(file).pipe(
      Effect.catchIf(
        (e) => e.reason._tag === "NotFound",
        () => Effect.succeed(null),
      ),
      Effect.mapError(ioError),
    );
    if (!info) return { content: "", updatedAt: null };
    if (info.size > BigInt(BOT_PROJECT_MEMORY_MAX_CHARS * 4))
      return yield* unavailable("Bot memory file is too large.");
    const content = yield* fs.readFileString(file).pipe(Effect.mapError(ioError));
    const fingerprint = yield* hash(content);
    const last = versionsByFile.get(file);
    const modified = info.mtime._tag === "Some" ? info.mtime.value.getTime() : 0;
    const time =
      last?.digest === fingerprint ? last.time : Math.max(modified, (last?.time ?? 0) + 1);
    versionsByFile.set(file, { digest: fingerprint, time });
    return { content, updatedAt: DateTime.formatIso(DateTime.makeUnsafe(time)) };
  });
  const prepare = Effect.fn("BotMemoryService.prepare")(function* (
    parts: string[] | undefined,
    content: string | undefined,
    maxChars: number,
    mode = "replace",
  ) {
    if (content === undefined) return;
    if (!parts) return yield* unavailable("Project required.");
    const previous = yield* read(parts);
    const next =
      mode === "append" ? [previous.content, content.trim()].filter(Boolean).join("\n") : content;
    if (next.length > maxChars)
      return yield* new BotMemoryError({
        reason: "limit_exceeded",
        maxChars,
        message: "Memory exceeds " + maxChars + ' characters. Compact with mode: "replace".',
      });
    if (next.trim() === previous.content.trim()) return;
    return { filePath: yield* checked(...parts), contents: next };
  });
  const profilePaths = ({ botId, projectId }: BotGetProfileContentInput) => {
    const base = ["profiles", botId];
    return {
      soul: [...base, "soul.md"],
      global: [...base, "memory.md"],
      project: projectId === undefined ? undefined : [...base, "projects", projectId + ".md"],
    };
  };
  const shared = (projectId: string) => ["projects", projectId, "memory.md"];
  const profileContent = Effect.fn("BotMemoryService.profileContent")(function* (
    input: BotGetProfileContentInput,
    personal: boolean,
  ) {
    const files = profilePaths(input);
    const soul = yield* read(files.soul);
    const global = yield* read(personal ? files.global : undefined);
    const project = yield* read(personal ? files.project : undefined);
    return {
      botId: input.botId,
      soul: soul.content,
      soulUpdatedAt: soul.updatedAt,
      globalMemory: global.content,
      globalMemoryUpdatedAt: global.updatedAt,
      projectMemory: project.content,
      projectMemoryUpdatedAt: project.updatedAt,
    };
  });
  const getProfileContent = Effect.fn("BotMemoryService.getProfileContent")(function* (
    input: BotGetProfileContentInput,
  ) {
    return yield* lock(input.botId)(
      Effect.gen(function* () {
        const bot = yield* authorize(input);
        return yield* profileContent(input, bot?.memoryMode === "persistent");
      }),
    );
  });
  const getProjectMemory = Effect.fn("BotMemoryService.getProjectMemory")(function* (
    input: BotGetProjectMemoryInput,
  ) {
    return yield* lock("project:" + input.projectId)(
      Effect.gen(function* () {
        yield* authorize(input);
        return { ...(yield* read(shared(input.projectId))), projectId: input.projectId };
      }),
    );
  });
  const versions = Effect.fn("BotMemoryService.versions")(function* (
    input: BotGetProfileContentInput,
    personal = true,
  ) {
    const profile = personal ? yield* getProfileContent(input) : undefined;
    const sharedMemory =
      input.projectId === undefined
        ? undefined
        : yield* getProjectMemory({ projectId: input.projectId });
    return {
      globalMemoryUpdatedAt: profile?.globalMemoryUpdatedAt ?? null,
      projectMemoryUpdatedAt: profile?.projectMemoryUpdatedAt ?? null,
      projectSharedUpdatedAt: sharedMemory?.updatedAt ?? null,
    };
  });
  const receipts = new Map<string, string>();
  const commit = Effect.fn("BotMemoryService.commit")(function* (
    key: string,
    requestId: string | undefined,
    payload: readonly (string | undefined)[],
    prepareWrites: Effect.Effect<
      readonly ({ filePath: string; contents: string } | undefined)[],
      BotMemoryError
    >,
  ) {
    const id = requestId ? key + "\0" + requestId : undefined;
    const fingerprint = id
      ? yield* hash(payload.map((v) => (v === undefined ? "-" : v.length + ":" + v)).join(""))
      : "";
    if (id && receipts.has(id)) {
      if (receipts.get(id) !== fingerprint)
        return yield* unavailable("clientRequestId already used with different content.");
      return;
    }
    const writes = yield* prepareWrites;
    for (const write of writes)
      if (write)
        yield* writeFileStringAtomically(write).pipe(
          Effect.provide(context),
          Effect.mapError(ioError),
        );
    if (id) {
      receipts.set(id, fingerprint);
      if (receipts.size > 256) receipts.delete(receipts.keys().next().value ?? "");
    }
  });
  const updateProfileContent = Effect.fn("BotMemoryService.updateProfileContent")(function* (
    input: ProfileUpdate,
  ) {
    return yield* lock(input.botId)(
      Effect.gen(function* () {
        const bot = yield* authorize(input);
        const personal = bot?.memoryMode === "persistent";
        if (!personal && (input.globalMemory !== undefined || input.projectMemory !== undefined))
          return yield* unavailable(
            "Ephemeral Bots have no personal memory. Only SOUL can be edited.",
          );
        const files = profilePaths(input);
        const key = [
          input.botId,
          input.projectMemory === undefined ? "" : input.projectId,
          input.soul !== undefined,
          input.globalMemory !== undefined,
          input.projectMemory !== undefined,
        ].join("\0");
        yield* commit(
          key,
          input.clientRequestId,
          [input.mode ?? "replace", input.soul, input.globalMemory, input.projectMemory],
          Effect.all([
            prepare(files.soul, input.soul, BOT_SOUL_MAX_CHARS),
            prepare(files.global, input.globalMemory, BOT_MEMORY_MAX_CHARS, input.mode),
            prepare(files.project, input.projectMemory, BOT_MEMORY_MAX_CHARS, input.mode),
          ]),
        );
        return yield* profileContent(input, personal);
      }),
    );
  });
  const updateProjectMemory = Effect.fn("BotMemoryService.updateProjectMemory")(function* (
    input: BotUpdateProjectMemoryInput,
  ) {
    const key = "project:" + input.projectId;
    return yield* lock(key)(
      Effect.gen(function* () {
        yield* authorize(input);
        const parts = shared(input.projectId);
        yield* commit(
          key,
          input.clientRequestId,
          [input.mode, input.content],
          Effect.all([prepare(parts, input.content, BOT_PROJECT_MEMORY_MAX_CHARS, input.mode)]),
        );
        return { ...(yield* read(parts)), projectId: input.projectId };
      }),
    );
  });
  let known: ReadonlySet<string> | undefined;
  const reconcile = Effect.fn("BotMemoryService.reconcile")(function* (
    bots: Readonly<Record<string, CollaborationBotProfile>>,
  ) {
    const profiles = yield* checked("profiles");
    const ids =
      known ??
      new Set(
        yield* fs.readDirectory(profiles).pipe(
          Effect.catchIf(
            (e) => e.reason._tag === "NotFound",
            () => Effect.succeed([]),
          ),
          Effect.mapError(ioError),
        ),
      );
    const next = new Set(Object.keys(bots));
    for (const id of ids) {
      if (next.has(id) || !isBotId(id) || !validId(id)) continue;
      yield* lock(id)(
        Effect.gen(function* () {
          for (const key of receipts.keys()) if (key.startsWith(id + "\0")) receipts.delete(key);
          const dir = yield* checked("profiles", id);
          if (!(yield* fs.exists(dir)) || (yield* fs.stat(dir)).type !== "Directory") return;
          for (const file of versionsByFile.keys())
            if (file.startsWith(dir + path.sep)) versionsByFile.delete(file);
          yield* fs
            .remove(dir, { recursive: true, force: true })
            .pipe(retryWindowsRenameLock(platform));
        }),
      ).pipe(Effect.ignore({ log: true }));
    }
    known = next;
  });
  if (settings.observeBotProfiles)
    yield* settings
      .observeBotProfiles((bots) => reconcile(bots).pipe(Effect.ignore({ log: true })))
      .pipe(Effect.ignore({ log: true }));
  const markSeen = (
    session: string,
    scope: OrchestratorMcpBotMemoryScope,
    stamp: string | null,
  ) => {
    const current = seen.get(session);
    const key = versionKey[scope];
    if (current && current.versions[key] !== stamp) {
      current.versions[key] = stamp;
      current.acknowledged[key] = current.runOrdinal;
    }
  };
  const prompt = Effect.fn("BotMemoryService.prompt")(function* (
    session: string,
    bot: CollaborationBotProfile,
    projectId: BotGetProfileContentInput["projectId"],
    fresh: boolean,
    runOrdinal = 1,
  ) {
    const input = { botId: bot.id, ...(projectId === undefined ? {} : { projectId }) };
    const personal = bot.memoryMode === "persistent";
    const prior = seen.get(session);
    if (!fresh) {
      const current = yield* versions(input, personal);
      const changed = (Object.keys(versionKey) as OrchestratorMcpBotMemoryScope[]).filter(
        (scope) => prior && prior.versions[versionKey[scope]] !== current[versionKey[scope]],
      );
      if (prior) {
        const acknowledged = { ...prior.acknowledged };
        for (const scope of changed) acknowledged[versionKey[scope]] = runOrdinal;
        remember(session, { ...prior, versions: current, acknowledged, runOrdinal });
      }
      return changed.length
        ? "Memory changed: " +
            changed.map((scope) => scope + " at " + current[versionKey[scope]]).join(", ") +
            ". Use t3_bot_memory_read (via tool_search/tool_call if deferred) if relevant."
        : "";
    }
    const profile = yield* getProfileContent(input);
    const project = projectId === undefined ? undefined : yield* getProjectMemory({ projectId });
    remember(session, {
      identityOrdinal: runOrdinal,
      runOrdinal,
      acknowledged: {
        globalMemoryUpdatedAt: runOrdinal,
        projectMemoryUpdatedAt: runOrdinal,
        projectSharedUpdatedAt: runOrdinal,
      },
      versions: {
        globalMemoryUpdatedAt: personal ? profile.globalMemoryUpdatedAt : null,
        projectMemoryUpdatedAt: personal ? profile.projectMemoryUpdatedAt : null,
        projectSharedUpdatedAt: project?.updatedAt ?? null,
      },
    });
    return [
      "<j3_bot_identity>",
      bot.name + " (" + bot.role + ")",
      profile.soul && "SOUL\n" + profile.soul,
      personal && profile.globalMemory && "Global MEMORY\n" + profile.globalMemory,
      personal && profile.projectMemory && "Project MEMORY\n" + profile.projectMemory,
      project?.content && "Shared project MEMORY\n" + project.content,
      bot.mountedSkills.length && "Skills: " + bot.mountedSkills.join(", "),
      personal
        ? "You have persistent personal memory. Use bot_global across projects and bot_project for this project, even as a worker."
        : "You are ephemeral and have no personal memory.",
      "Read shared project memory with scope project_shared. Main threads and delegated leads can update it. Delegated workers have read-only access to that scope.",
      "Use t3_bot_memory_read and t3_bot_memory_update (via tool_search/tool_call if deferred). Writes work outside plan and approval-required modes.",
      personal
        ? "When the user asks you to remember something, save a concise note. Also save durable preferences, conventions, gotchas, or milestones worth reusing. Use personal memory unless it is for the whole team."
        : "Keep personal notes out of project_shared.",
      "Never store raw logs or real credentials (API keys, passwords, auth tokens).",
      "</j3_bot_identity>",
    ]
      .filter(Boolean)
      .join("\n");
  });
  return {
    snapshot,
    readAvatar,
    hasIdentity: (session: string) => seen.has(session),
    clearSession: (session: string, retainedOrdinal = 0) => {
      const entry = seen.get(session);
      if (!entry) return;
      if (entry.identityOrdinal > retainedOrdinal) {
        seen.delete(session);
        return;
      }
      // A discarded notice or tool result is no longer in the provider's history.
      for (const key of Object.values(versionKey)) {
        if (entry.acknowledged[key] > retainedOrdinal) delete entry.versions[key];
      }
    },
    restoreOnRefusal: (session: string) => {
      const prior = seen.get(session);
      return Effect.sync(() => {
        if (prior) remember(session, prior);
        else seen.delete(session);
      });
    },
    getProfileContent,
    getProjectMemory,
    updateProfileContent,
    updateProjectMemory,
    versions,
    prompt,
    markSeen,
  };
});
export class BotMemoryService extends Context.Service<
  BotMemoryService,
  Effect.Success<typeof make>
>()("t3/bots/BotMemoryService") {}
export const layer = Layer.effect(BotMemoryService, make).pipe(
  Layer.provide(NodeCrypto.layerDigest),
);
