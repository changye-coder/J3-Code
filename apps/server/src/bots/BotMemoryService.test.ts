// oxlint-disable-next-line effecttsgo/node-builtin-import -- Windows requires a junction for an unprivileged directory link.
import * as NodeFSP from "node:fs/promises";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import { CollaborationBotProfile } from "@t3tools/contracts/bot";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as ServerSettings from "../serverSettings.ts";
import * as ServerConfig from "../config.ts";
import * as BotMemoryService from "./BotMemoryService.ts";

const bot = Schema.decodeSync(CollaborationBotProfile)({
  id: "alpha",
  name: "Alpha",
  role: "Reviewer",
  modelBinding: "auto",
  mountedSkills: ["review"],
  updatedAt: "2026-01-01T00:00:00Z",
});
const projectId = ProjectId.make("project-one");
const profile = { botId: bot.id, projectId };
const layer = BotMemoryService.layer.pipe(
  Layer.provideMerge(
    ServerSettings.layerTest({ botModeEnabled: true, collaboration: { bots: { alpha: bot } } }),
  ),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "bot-memory-" })),
  Layer.provideMerge(NodeServices.layer),
);

it.effect(
  "serializes concurrent appends, deduplicates retries and refuses over-limit writes without truncation",
  () =>
    Effect.gen(function* () {
      const service = yield* BotMemoryService.BotMemoryService;
      yield* Effect.forEach(
        ["first", "second", "first"],
        (content) =>
          service.updateProjectMemory({
            projectId,
            content,
            clientRequestId: content,
            mode: "append",
          }),
        { concurrency: "unbounded" },
      );
      const saved = yield* service.getProjectMemory({ projectId });
      expect(saved.content.split("\n").sort()).toEqual(["first", "second"]);
      expect(
        yield* service
          .updateProjectMemory({ projectId, content: "x".repeat(6000), mode: "append" })
          .pipe(Effect.flip),
      ).toMatchObject({ reason: "limit_exceeded", maxChars: 6000 });
      expect(yield* service.getProjectMemory({ projectId })).toEqual(saved);
      expect(
        yield* service
          .updateProfileContent({ ...profile, soul: "s".repeat(2501) })
          .pipe(Effect.flip),
      ).toMatchObject({ maxChars: 2500 });
      yield* service.updateProfileContent({ ...profile, globalMemory: "m".repeat(4000) });
      expect(
        yield* service
          .updateProfileContent({ ...profile, globalMemory: "!", mode: "append" })
          .pipe(Effect.flip),
      ).toMatchObject({ maxChars: 4000 });
    }).pipe(Effect.provide(layer)),
);

it.effect("isolates project paths, disabled mode and missing profiles", () =>
  Effect.gen(function* () {
    const service = yield* BotMemoryService.BotMemoryService;
    for (const id of ["..", "../out", "dir\\x", "C:out", "x\u0000", "con", "a..b"]) {
      expect(
        yield* service.getProjectMemory({ projectId: ProjectId.make(id) }).pipe(Effect.flip),
      ).toMatchObject({ reason: "unavailable" });
    }
    expect(yield* service.getProfileContent({ botId: "missing" }).pipe(Effect.flip)).toMatchObject({
      reason: "not_found",
    });
    yield* service.updateProfileContent({ ...profile, projectMemory: "private" });
    expect(
      (yield* service.getProfileContent({ ...profile, projectId: ProjectId.make("other") }))
        .projectMemory,
    ).toBe("");
    const settings = yield* ServerSettings.ServerSettingsService;
    yield* settings.updateSettings({ botModeEnabled: false });
    expect(yield* service.getProfileContent(profile).pipe(Effect.flip)).toMatchObject({
      reason: "unavailable",
    });
    yield* settings.updateSettings({ botModeEnabled: true });
    expect((yield* service.getProfileContent(profile)).projectMemory).toBe("private");
  }).pipe(Effect.provide(layer)),
);

it.effect("keeps the identity prefix stable and reports only unseen changes once per session", () =>
  Effect.gen(function* () {
    const service = yield* BotMemoryService.BotMemoryService;
    yield* service.updateProfileContent({
      ...profile,
      soul: "voice",
      globalMemory: "personal",
      projectMemory: "local",
    });
    yield* service.updateProjectMemory({ projectId, content: "shared", mode: "replace" });
    const fresh = yield* service.prompt("a", bot, projectId, true);
    expect(fresh).not.toContain("Projects you can work with");
    expect(fresh).toMatch(
      /<j3_bot_identity>.*voice.*personal.*local.*shared.*review.*<\/j3_bot_identity>/s,
    );
    expect(yield* service.prompt("b", bot, projectId, true)).toBe(fresh);
    expect(fresh).toMatch(/persistent personal memory.*bot_global.*bot_project.*worker/);
    expect(fresh).toMatch(/asks you to remember.*save a concise note/);
    const ephemeral = yield* service.prompt(
      "c",
      { ...bot, memoryMode: "ephemeral" },
      projectId,
      true,
    );
    expect(ephemeral).toContain("ephemeral and have no personal memory");
    expect(ephemeral).not.toMatch(
      /bot_global|bot_project|Global MEMORY|Project MEMORY|\npersonal\n|\nlocal\n/,
    );
    for (const prompt of [fresh, ephemeral]) {
      expect(prompt).toContain("Writes work outside plan and approval-required modes.");
      expect(prompt).toMatch(/project_shared.*leads.*workers.*read-only/);
      expect(prompt).toContain(
        "Never store raw logs or real credentials (API keys, passwords, auth tokens)",
      );
      expect(prompt).toMatch(/t3_bot_memory_read.*t3_bot_memory_update.*tool_search\/tool_call/);
    }
    expect(yield* service.prompt("a", bot, projectId, false)).toBe("");
    const updated = yield* service.updateProfileContent({ ...profile, globalMemory: "changed" });
    service.markSeen("a", "bot_global", updated.globalMemoryUpdatedAt);
    expect(yield* service.prompt("a", bot, projectId, false)).toBe("");
    const note = yield* service.prompt("b", bot, projectId, false, 2);
    expect(note).toContain("bot_global at " + updated.globalMemoryUpdatedAt);
    expect(note).toContain("t3_bot_memory_read (via tool_search/tool_call if deferred)");
    expect(note).not.toMatch(/j3_bot_identity|\n|project_shared/);
    expect(yield* service.prompt("b", bot, projectId, false, 3)).toBe("");
    service.clearSession("b", 2);
    expect(yield* service.prompt("b", bot, projectId, false, 3)).toBe("");
    service.clearSession("b", 1);
    expect(service.hasIdentity("b")).toBe(true);
    expect(yield* service.prompt("b", bot, projectId, false, 4)).toBe(note);
    expect(yield* service.prompt("b", bot, projectId, false, 5)).toBe("");
    const local = yield* service.updateProfileContent({ ...profile, projectMemory: "revised" });
    service.markSeen("b", "bot_project", local.projectMemoryUpdatedAt);
    service.clearSession("b", 4);
    const afterTool = yield* service.prompt("b", bot, projectId, false, 6);
    expect(afterTool).toContain("bot_project at " + local.projectMemoryUpdatedAt);
    expect(afterTool).not.toMatch(/bot_global|project_shared|j3_bot_identity/);
    yield* service.prompt("after-slash", bot, projectId, true, 2);
    yield* service.prompt("after-slash", bot, projectId, false, 3);
    service.clearSession("after-slash", 2);
    expect(service.hasIdentity("after-slash")).toBe(true);
    service.clearSession("after-slash", 1);
    expect(service.hasIdentity("after-slash")).toBe(false);
    service.clearSession("a");
    expect(service.hasIdentity("a")).toBe(false);
    expect(service.hasIdentity("b")).toBe(true);
  }).pipe(Effect.provide(layer)),
);

it.effect("removes only the deleted profile and invalidates its cached writes", () =>
  Effect.gen(function* () {
    const settings = yield* ServerSettings.ServerSettingsService;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const config = yield* ServerConfig.ServerConfig;
    const orphan = path.join(config.stateDir, "bots", "profiles", "orphan");
    yield* fs.makeDirectory(orphan, { recursive: true });
    yield* Effect.gen(function* () {
      const service = yield* BotMemoryService.BotMemoryService;
      yield* service.updateProfileContent({
        ...profile,
        soul: "private",
        clientRequestId: "first",
      });
      yield* service.updateProjectMemory({ projectId, mode: "replace", content: "shared" });
      yield* settings.updateSettings({ collaboration: { bots: { alpha: null } } });
      yield* settings.updateSettings({ collaboration: { bots: { alpha: bot } } });
      expect(yield* fs.exists(orphan)).toBe(false);
      expect(yield* fs.exists(path.join(config.stateDir, "bots", "profiles", "alpha"))).toBe(false);
      expect((yield* service.getProjectMemory({ projectId })).content).toBe("shared");
      expect(
        (yield* service.updateProfileContent({ ...profile, soul: "new", clientRequestId: "first" }))
          .soul,
      ).toBe("new");
    }).pipe(Effect.provide(BotMemoryService.layer));
  }).pipe(
    Effect.provide(
      Layer.merge(
        ServerSettings.layerTest({ botModeEnabled: true, collaboration: { bots: { alpha: bot } } }),
        ServerConfig.layerTest(process.cwd(), { prefix: "bot-delete-" }),
      ).pipe(Layer.provideMerge(NodeServices.layer)),
    ),
  ),
);

it.effect(
  "preflights all scopes, returns live siblings on replay and preserves no-op versions",
  () =>
    Effect.gen(function* () {
      const service = yield* BotMemoryService.BotMemoryService;
      const request = {
        ...profile,
        globalMemory: "one",
        mode: "append",
        clientRequestId: "global",
      } as const;
      const first = yield* service.updateProfileContent(request);
      yield* service.updateProfileContent({ ...profile, soul: "new", projectMemory: "local" });
      const retry = yield* service.updateProfileContent({
        ...request,
        projectId: ProjectId.make("other"),
      });
      expect(retry).toMatchObject({
        soul: "new",
        globalMemory: "one",
        projectMemory: "",
        globalMemoryUpdatedAt: first.globalMemoryUpdatedAt,
      });
      yield* service.updateProfileContent({ ...request, globalMemory: "two" }).pipe(Effect.flip);
      yield* service
        .updateProfileContent({
          ...profile,
          soul: "bad",
          globalMemory: "two",
          projectMemory: "z".repeat(4000),
          mode: "append",
        })
        .pipe(Effect.flip);
      const same = yield* service.updateProfileContent({
        ...profile,
        globalMemory: " ",
        mode: "append",
      });
      expect(same).toMatchObject({
        soul: "new",
        globalMemory: "one",
        globalMemoryUpdatedAt: first.globalMemoryUpdatedAt,
      });
      let time = first.globalMemoryUpdatedAt!;
      for (const globalMemory of ["two", "three", "one"]) {
        const next = yield* service.updateProfileContent({ ...profile, globalMemory });
        expect(Date.parse(next.globalMemoryUpdatedAt!)).toBeGreaterThan(Date.parse(time));
        time = next.globalMemoryUpdatedAt!;
      }
    }).pipe(Effect.provide(layer)),
);

it.effect("ephemeral profiles allow SOUL but hide previous memory and refuse personal writes", () =>
  Effect.gen(function* () {
    const service = yield* BotMemoryService.BotMemoryService;
    yield* service.updateProfileContent({
      ...profile,
      globalMemory: "hidden",
      projectMemory: "private",
    });
    yield* (yield* ServerSettings.ServerSettingsService).updateSettings({
      collaboration: { bots: { alpha: { ...bot, memoryMode: "ephemeral" } } },
    });
    const updated = yield* service.updateProfileContent({ ...profile, soul: "voice" });
    expect(updated).toMatchObject({
      soul: "voice",
      globalMemory: "",
      projectMemory: "",
      globalMemoryUpdatedAt: null,
      projectMemoryUpdatedAt: null,
    });
    for (const patch of [{ globalMemory: "no" }, { projectMemory: "no" }])
      expect(
        (yield* service.updateProfileContent({ ...profile, ...patch }).pipe(Effect.flip)).message,
      ).toContain("Ephemeral");
    expect(yield* service.getProfileContent(profile)).toEqual(updated);
  }).pipe(Effect.provide(layer)),
);

it.effect("stores one immutable avatar per digest independently of Bot deletion", () =>
  Effect.gen(function* () {
    const service = yield* BotMemoryService.BotMemoryService;
    const customDataUrl =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const custom = { ...bot, avatar: { mode: "custom" as const, customDataUrl } };
    const snapshot = yield* service.snapshot(custom);
    expect(snapshot.customAvatarUrl).toMatch(/^\/api\/bot-avatars\/[a-f0-9]{64}\.png$/);
    expect(yield* service.snapshot(custom)).toEqual(snapshot);
    yield* (yield* ServerSettings.ServerSettingsService).updateSettings({
      collaboration: { bots: { alpha: null } },
    });
    const avatar = yield* service.readAvatar(snapshot.customAvatarUrl!.split("/").at(-1)!);
    expect(avatar.contentType).toBe("image/png");
    expect(Buffer.from(avatar.bytes).toString("base64")).toBe(customDataUrl.split(",")[1]);
    yield* service.readAvatar("../memory.md").pipe(Effect.flip);
    yield* service
      .snapshot({ ...bot, avatar: { mode: "custom", customDataUrl: "data:image/png;base64,YWJj" } })
      .pipe(Effect.flip);
  }).pipe(Effect.provide(layer)),
);

it.effect("rejects an intermediate directory link for reads, writes and cleanup", () =>
  Effect.gen(function* () {
    const service = yield* BotMemoryService.BotMemoryService;
    const config = yield* ServerConfig.ServerConfig;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const outside = path.join(config.stateDir, "outside");
    const root = path.join(config.stateDir, "bots", "profiles");
    yield* fs.makeDirectory(root, { recursive: true });
    yield* fs.makeDirectory(outside);
    const file = path.join(outside, "soul.md");
    yield* fs.writeFileString(file, "safe");
    yield* Effect.promise(() => NodeFSP.symlink(outside, path.join(root, bot.id), "junction"));
    yield* service.getProfileContent(profile).pipe(Effect.flip);
    yield* service.updateProfileContent({ ...profile, soul: "changed" }).pipe(Effect.flip);
    yield* (yield* ServerSettings.ServerSettingsService).updateSettings({
      collaboration: { bots: { alpha: null } },
    });
    expect(yield* fs.readFileString(file)).toBe("safe");
  }).pipe(Effect.provide(layer)),
);

it.effect("injects SOUL, global memory and a compact project directory for Bot Home Chat", () =>
  Effect.gen(function* () {
    const service = yield* BotMemoryService.BotMemoryService;
    yield* service.updateProfileContent({
      ...profile,
      soul: "home-soul",
      globalMemory: "home-global",
      projectMemory: "secret-local",
    });
    yield* service.updateProjectMemory({ projectId, content: "secret-shared", mode: "replace" });
    const projects = Array.from({ length: 30 }, (_, index) => ({
      projectId: ProjectId.make(`project-${String(index).padStart(2, "0")}`),
      title: `Project ${String(index).padStart(2, "0")}`,
      updatedAt: `2026-01-${String(index + 1).padStart(2, "0")}T00:00:00.000Z`,
    })).reverse();
    const prompt = yield* service.prompt("home", bot, undefined, true, 1, {
      homeChat: true,
      projects,
    });
    expect(prompt).toContain("<j3_bot_identity>");
    expect(prompt).toContain("home-soul");
    expect(prompt).toContain("home-global");
    expect(prompt).not.toContain("secret-local");
    expect(prompt).not.toContain("secret-shared");
    expect(prompt).not.toContain("Project MEMORY");
    expect(prompt).not.toContain("Shared project MEMORY");
    expect(prompt).toContain("project-29: Project 29");
    expect(prompt).toContain("project-05: Project 05");
    expect(prompt).not.toContain("project-04: Project 04");
    expect(prompt).toContain("... and 5 more projects");
    expect(prompt).toContain("pass projectId with bot_project or project_shared");
    expect(prompt).toContain("pass projectId to t3_bot_memory_read");
    expect(prompt).not.toContain("bot_project for this project");

    const empty = yield* service.prompt("home-empty", bot, undefined, true, 1, {
      homeChat: true,
      projects: [],
    });
    expect(empty).toContain("No projects are available yet");
    expect(empty).toContain("Use bot_global");
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "tracks cross-project memory versions in both directions without rewriting the identity prefix",
  () =>
    Effect.gen(function* () {
      const service = yield* BotMemoryService.BotMemoryService;
      const otherProject = ProjectId.make("project-two");
      yield* service.updateProfileContent({
        ...profile,
        soul: "voice",
        globalMemory: "global",
        projectId,
        projectMemory: "local",
      });
      yield* service.updateProjectMemory({ projectId, mode: "replace", content: "shared" });

      const homeFresh = yield* service.prompt("home", bot, undefined, true, 1, {
        homeChat: true,
        projects: [],
      });
      const trackedProfile = yield* service.getProfileContent({ botId: bot.id, projectId });
      const trackedShared = yield* service.getProjectMemory({ projectId });
      service.markSeen("home", "bot_project", trackedProfile.projectMemoryUpdatedAt, projectId);
      service.markSeen("home", "project_shared", trackedShared.updatedAt, projectId);

      // A project thread changes the project memories.
      yield* service.updateProfileContent({
        ...profile,
        projectId,
        projectMemory: "revised by project",
      });
      yield* service.updateProjectMemory({
        projectId,
        mode: "replace",
        content: "shared revised",
      });
      const homeNote = yield* service.prompt("home", bot, undefined, false, 2, {
        homeChat: true,
      });
      expect(homeNote).toContain("bot_project (project-one) at ");
      expect(homeNote).toContain("project_shared (project-one) at ");
      expect(homeNote).not.toContain("project-two");
      expect(homeNote).not.toContain("<j3_bot_identity>");
      expect(yield* service.prompt("home", bot, undefined, false, 3, { homeChat: true })).toBe("");
      // The established first-turn prefix stays exactly what it was.
      const homeAgain = yield* service.prompt("home-fresh-2", bot, undefined, true, 1, {
        homeChat: true,
        projects: [],
      });
      expect(homeAgain).toBe(
        yield* service.prompt("home-fresh-3", bot, undefined, true, 1, {
          homeChat: true,
          projects: [],
        }),
      );
      expect(homeFresh).toBe(homeAgain);

      // A project thread tracks its own memories and sees the Home Chat's writes.
      yield* service.prompt("project-session", bot, projectId, true, 1);
      const projectProfile = yield* service.getProfileContent({ botId: bot.id, projectId });
      const projectShared = yield* service.getProjectMemory({ projectId });
      service.markSeen("project-session", "bot_project", projectProfile.projectMemoryUpdatedAt);
      service.markSeen("project-session", "project_shared", projectShared.updatedAt);
      expect(yield* service.prompt("project-session", bot, projectId, false, 2)).toBe("");
      yield* service.updateProfileContent({
        ...profile,
        projectId,
        projectMemory: "from home",
      });
      yield* service.updateProjectMemory({
        projectId,
        mode: "replace",
        content: "shared from home",
      });
      const projectNote = yield* service.prompt("project-session", bot, projectId, false, 3);
      expect(projectNote).toContain("bot_project at ");
      expect(projectNote).toContain("project_shared at ");
      expect(projectNote).not.toContain("project-one");
      expect(projectNote).not.toContain("j3_bot_identity");
      expect(yield* service.prompt("project-session", bot, projectId, false, 4)).toBe("");

      // Once the Home Chat has seen a write, only later changes notify it again.
      const seenProfile = yield* service.getProfileContent({ botId: bot.id, projectId });
      const seenShared = yield* service.getProjectMemory({ projectId });
      service.markSeen("home", "bot_project", seenProfile.projectMemoryUpdatedAt, projectId);
      service.markSeen("home", "project_shared", seenShared.updatedAt, projectId);
      expect(yield* service.prompt("home", bot, undefined, false, 4, { homeChat: true })).toBe("");
      yield* service.updateProjectMemory({
        projectId,
        mode: "replace",
        content: "changed again",
      });
      const homeChangedAgain = yield* service.prompt("home", bot, undefined, false, 5, {
        homeChat: true,
      });
      expect(homeChangedAgain).toContain("project_shared (project-one) at ");
      expect(homeChangedAgain).not.toContain("bot_project");

      yield* service.updateProfileContent({ ...profile, globalMemory: "global changed" });
      const homeGlobal = yield* service.prompt("home", bot, undefined, false, 6, {
        homeChat: true,
      });
      expect(homeGlobal).toContain("bot_global at ");

      // Rolled-back tool results stop tracking the project version they acknowledged.
      yield* service.prompt("rollback", bot, undefined, true, 1, {
        homeChat: true,
        projects: [],
      });
      yield* service.prompt("rollback", bot, undefined, false, 3, { homeChat: true });
      yield* service.updateProfileContent({
        ...profile,
        projectId: otherProject,
        projectMemory: "other initial",
      });
      const otherProfile = yield* service.getProfileContent({
        botId: bot.id,
        projectId: otherProject,
      });
      service.markSeen(
        "rollback",
        "bot_project",
        otherProfile.projectMemoryUpdatedAt,
        otherProject,
      );
      yield* service.updateProfileContent({
        ...profile,
        projectId: otherProject,
        projectMemory: "other changed",
      });
      service.clearSession("rollback", 2);
      expect(yield* service.prompt("rollback", bot, undefined, false, 4, { homeChat: true })).toBe(
        "",
      );
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "rollback restores the last retained acknowledgment for flat and project-scoped memory",
  () =>
    Effect.gen(function* () {
      const service = yield* BotMemoryService.BotMemoryService;
      yield* service.updateProfileContent({ ...profile, globalMemory: "flat-v1" });
      yield* service.prompt("history-flat", bot, projectId, true, 1);
      yield* service.updateProfileContent({ ...profile, globalMemory: "flat-v2" });
      const flatNotice = yield* service.prompt("history-flat", bot, projectId, false, 2);
      expect(flatNotice).toContain("bot_global at ");
      service.clearSession("history-flat", 1);
      expect(yield* service.prompt("history-flat", bot, projectId, false, 2)).toBe(flatNotice);

      const homeProject = ProjectId.make("history-project");
      yield* service.updateProfileContent({
        ...profile,
        projectId: homeProject,
        projectMemory: "project-v1",
      });
      yield* service.updateProjectMemory({
        projectId: homeProject,
        mode: "replace",
        content: "shared-v1",
      });
      yield* service.prompt("history-home", bot, undefined, true, 1, {
        homeChat: true,
        projects: [],
      });
      const initialProfile = yield* service.getProfileContent({
        botId: bot.id,
        projectId: homeProject,
      });
      const initialShared = yield* service.getProjectMemory({ projectId: homeProject });
      service.markSeen(
        "history-home",
        "bot_project",
        initialProfile.projectMemoryUpdatedAt,
        homeProject,
      );
      service.markSeen("history-home", "project_shared", initialShared.updatedAt, homeProject);
      yield* service.updateProfileContent({
        ...profile,
        projectId: homeProject,
        projectMemory: "project-v2",
      });
      yield* service.updateProjectMemory({
        projectId: homeProject,
        mode: "replace",
        content: "shared-v2",
      });
      const homeNotice = yield* service.prompt("history-home", bot, undefined, false, 2, {
        homeChat: true,
      });
      expect(homeNotice).toContain(`bot_project (${homeProject}) at `);
      expect(homeNotice).toContain(`project_shared (${homeProject}) at `);
      service.clearSession("history-home", 1);
      expect(
        yield* service.prompt("history-home", bot, undefined, false, 2, { homeChat: true }),
      ).toBe(homeNotice);
    }).pipe(Effect.provide(layer)),
);

it.effect("tracks project memory with reserved object keys without collisions", () =>
  Effect.gen(function* () {
    const service = yield* BotMemoryService.BotMemoryService;
    const projects = ["__proto__", "constructor", "prototype", "toString"].map((id) =>
      ProjectId.make(id),
    );
    for (const id of projects) {
      yield* service.updateProfileContent({
        ...profile,
        projectId: id,
        projectMemory: "initial",
      });
      yield* service.updateProjectMemory({ projectId: id, mode: "replace", content: "initial" });
    }
    yield* service.prompt("reserved-keys", bot, undefined, true, 1, {
      homeChat: true,
      projects: [],
    });
    for (const id of projects) {
      const currentProfile = yield* service.getProfileContent({ botId: bot.id, projectId: id });
      const currentShared = yield* service.getProjectMemory({ projectId: id });
      service.markSeen("reserved-keys", "bot_project", currentProfile.projectMemoryUpdatedAt, id);
      service.markSeen("reserved-keys", "project_shared", currentShared.updatedAt, id);
    }
    for (const id of projects) {
      yield* service.updateProfileContent({
        ...profile,
        projectId: id,
        projectMemory: "changed",
      });
      yield* service.updateProjectMemory({ projectId: id, mode: "replace", content: "changed" });
    }
    const notice = yield* service.prompt("reserved-keys", bot, undefined, false, 2, {
      homeChat: true,
    });
    for (const id of projects) {
      expect(notice).toContain(`bot_project (${id}) at `);
      expect(notice).toContain(`project_shared (${id}) at `);
    }
  }).pipe(Effect.provide(layer)),
);

it.effect("restoreOnRefusal restores the exact memory snapshot captured before a prompt", () =>
  Effect.gen(function* () {
    const service = yield* BotMemoryService.BotMemoryService;
    yield* service.updateProfileContent({ ...profile, globalMemory: "snapshot-v1" });
    yield* service.prompt("refusal", bot, projectId, true, 1);
    const restore = service.restoreOnRefusal("refusal");
    yield* service.updateProfileContent({ ...profile, globalMemory: "snapshot-v2" });
    const notice = yield* service.prompt("refusal", bot, projectId, false, 2);
    expect(notice).toContain("bot_global at ");
    yield* restore;
    expect(yield* service.prompt("refusal", bot, projectId, false, 2)).toBe(notice);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "demoted Home Chat prunes foreign project memory tracking and stops emitting notices",
  () =>
    Effect.gen(function* () {
      const service = yield* BotMemoryService.BotMemoryService;
      const foreignProject = ProjectId.make("foreign-project");
      yield* service.updateProfileContent({
        ...profile,
        projectId: foreignProject,
        projectMemory: "v1",
      });
      yield* service.prompt("demoted-home", bot, undefined, true, 1, {
        homeChat: true,
        projects: [],
      });
      const current = yield* service.getProfileContent({
        botId: bot.id,
        projectId: foreignProject,
      });
      service.markSeen(
        "demoted-home",
        "bot_project",
        current.projectMemoryUpdatedAt,
        foreignProject,
      );
      yield* service.updateProfileContent({
        ...profile,
        projectId: foreignProject,
        projectMemory: "v2",
      });
      const notice = yield* service.prompt("demoted-home", bot, undefined, false, 2, {
        homeChat: false,
      });
      expect(notice).not.toContain(foreignProject);
    }).pipe(Effect.provide(layer)),
);

it.effect("clearSession retains base-scope tracking even after more than 256 acknowledgments", () =>
  Effect.gen(function* () {
    const service = yield* BotMemoryService.BotMemoryService;
    yield* service.updateProfileContent({ ...profile, globalMemory: "v0" });
    yield* service.prompt("long-session", bot, projectId, true, 1);
    for (let ordinal = 2; ordinal <= 265; ordinal++) {
      service.markSeen(
        "long-session",
        "bot_global",
        `2026-01-01T00:00:${String(ordinal % 60).padStart(2, "0")}.${String(ordinal).padStart(3, "0")}Z`,
      );
    }
    service.clearSession("long-session", 2);
    yield* service.updateProfileContent({ ...profile, globalMemory: "after-rollback" });
    const notice = yield* service.prompt("long-session", bot, projectId, false, 3);
    expect(notice).toContain("bot_global at ");
  }).pipe(Effect.provide(layer)),
);
