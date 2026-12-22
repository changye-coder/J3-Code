import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";

import {
  BOT_AVATAR_CUSTOM_DATA_URL_MAX_CHARS,
  BOT_MEMORY_MAX_CHARS,
  BOT_PROJECT_MEMORY_MAX_CHARS,
  BOT_SOUL_MAX_CHARS,
  BotAvatarConfig,
  BotAvatarPresetId,
  BotBadgeText,
  BotDisplaySnapshot,
  BotGetProfileContentInput,
  BotHomeThreadError,
  BotId,
  BotOpenHomeThreadInput,
  BotOpenHomeThreadResult,
  BotPersonalMemoryContent,
  BotProjectMemoryContent,
  BotResetHomeThreadInput,
  BotResetHomeThreadResult,
  BotSoulContent,
  BotUpdateProfileContentInput,
  BotUpdateProjectMemoryInput,
  CollaborationBotProfile,
  CollaborationBots,
  CollaborationBotsPatch,
} from "./bot.ts";
import { AuthOrchestrationOperateScope } from "./auth.ts";
import { clientRpcRequiredScopes } from "./clientRpcPermissions.ts";
import { ExecutionEnvironmentCapabilities } from "./environment.ts";
import {
  OrchestratorMcpBotMemoryReadInput,
  OrchestratorMcpBotMemoryUpdateInput,
  OrchestratorMcpCapabilitiesResult,
  OrchestratorMcpDelegateTaskInput,
} from "./orchestratorMcp.ts";
import { OrchestrationV2ThreadShellPatch } from "./orchestrationV2.ts";
import { WS_METHODS } from "./rpc.ts";
import { ServerSettings, ServerSettingsPatch } from "./settings.ts";

const decodeBotId = Schema.decodeUnknownSync(BotId);
const decodeAvatarPresetId = Schema.decodeUnknownSync(BotAvatarPresetId);
const decodeAvatar = Schema.decodeUnknownSync(BotAvatarConfig);
const decodeBadge = Schema.decodeUnknownSync(BotBadgeText);
const decodeProfile = Schema.decodeUnknownSync(CollaborationBotProfile);
const decodeBots = Schema.decodeUnknownSync(CollaborationBots);
const decodeBotsPatch = Schema.decodeUnknownSync(CollaborationBotsPatch);
const decodeSnapshot = Schema.decodeUnknownSync(BotDisplaySnapshot);
const decodeServerSettings = Schema.decodeUnknownSync(ServerSettings);
const decodeServerSettingsPatch = Schema.decodeUnknownSync(ServerSettingsPatch);
const decodeThreadShellPatch = Schema.decodeUnknownSync(OrchestrationV2ThreadShellPatch);
const decodeCapabilities = Schema.decodeUnknownSync(OrchestratorMcpCapabilitiesResult);
const decodeDelegateInput = Schema.decodeUnknownSync(OrchestratorMcpDelegateTaskInput);
const decodeMemoryRead = Schema.decodeUnknownSync(OrchestratorMcpBotMemoryReadInput);
const decodeMemoryUpdate = Schema.decodeUnknownSync(OrchestratorMcpBotMemoryUpdateInput);
const decodeOpenHomeThreadInput = Schema.decodeUnknownSync(BotOpenHomeThreadInput);
const decodeOpenHomeThreadResult = Schema.decodeUnknownSync(BotOpenHomeThreadResult);
const decodeResetHomeThreadInput = Schema.decodeUnknownSync(BotResetHomeThreadInput);
const decodeResetHomeThreadResult = Schema.decodeUnknownSync(BotResetHomeThreadResult);
const decodeBotHomeThreadError = Schema.decodeUnknownSync(BotHomeThreadError);
const decodeUpdateProjectMemory = Schema.decodeUnknownSync(BotUpdateProjectMemoryInput);
const decodeCapabilitiesFlags = Schema.decodeUnknownSync(ExecutionEnvironmentCapabilities);
const decodeSoulContent = Schema.decodeSync(BotSoulContent);
const decodePersonalMemoryContent = Schema.decodeSync(BotPersonalMemoryContent);
const decodeProjectMemoryContent = Schema.decodeSync(BotProjectMemoryContent);
const decodeGetProfileContentInput = Schema.decodeSync(BotGetProfileContentInput);
const decodeUpdateProfileContentInput = Schema.decodeSync(BotUpdateProfileContentInput);

const fixedProfile = {
  id: "lead-bot",
  name: "  Lead  ",
  role: " Project lead ",
  roleKind: "lead",
  enabled: true,
  favorited: false,
  modelBinding: "fixed",
  modelSelection: { instanceId: "codex", model: "gpt-5.4" },
  memoryMode: "persistent",
  avatar: { mode: "model" },
  specialties: [" planning "],
  mountedSkills: [],
  updatedAt: "2026-12-14T00:00:00.000Z",
} as const;

describe("bot contracts", () => {
  it("accepts valid Bot ids and rejects unsafe or malformed ones", () => {
    expect(decodeBotId("lead-bot")).toBe("lead-bot");
    expect(decodeBotId("a1_b")).toBe("a1_b");
    expect(decodeBotId("a".repeat(48))).toBe("a".repeat(48));
    for (const invalid of [
      "",
      "-lead",
      "Lead",
      "a.b",
      "a".repeat(49),
      "__proto__",
      "constructor",
      "prototype",
    ]) {
      expect(() => decodeBotId(invalid)).toThrow();
    }
  });

  it("keeps exactly the ten finalized avatar presets", () => {
    const presets = [
      "claude",
      "chatgpt",
      "gemini",
      "deepseek",
      "grok",
      "kimi",
      "glm",
      "qwen",
      "minimax",
      "muse",
    ];
    for (const preset of presets) expect(decodeAvatarPresetId(preset)).toBe(preset);
    expect(() => decodeAvatarPresetId("openai")).toThrow();
    expect(() => decodeAvatarPresetId("deepseek-whale")).toThrow();
  });

  it("defaults avatar mode and validates data URLs, badges, and accent colors", () => {
    expect(decodeAvatar({})).toEqual({ mode: "model" });
    expect(
      decodeAvatar({
        mode: "custom",
        customDataUrl: "data:image/webp;base64,aGVsbG8=",
        badgeText: " 前 ",
        accentColor: "#A1b2C3",
        accessoryId: "visor",
      }),
    ).toEqual({
      mode: "custom",
      customDataUrl: "data:image/webp;base64,aGVsbG8=",
      badgeText: "前",
      accentColor: "#A1b2C3",
      accessoryId: "visor",
    });
    expect(decodeBadge("FE")).toBe("FE");
    expect(decodeBadge("审")).toBe("审");
    expect(() => decodeBadge("A B C")).toThrow();
    expect(() => decodeBadge(" ")).toThrow();
    expect(() =>
      decodeAvatar({
        mode: "custom",
        customDataUrl: `data:image/png;base64,${"A".repeat(BOT_AVATAR_CUSTOM_DATA_URL_MAX_CHARS)}`,
      }),
    ).toThrow();
    expect(
      decodeAvatar({
        mode: "custom",
        customAvatarPath: "/api/bot-avatars/" + "a".repeat(64) + ".png",
      }),
    ).toEqual({
      mode: "custom",
      customAvatarPath: "/api/bot-avatars/" + "a".repeat(64) + ".png",
    });
    for (const customDataUrl of [
      "data:image/svg+xml;base64,PHN2Zz4=",
      "https://example.com/avatar.png",
      "data:image/png;base64,",
      "/api/bot-avatars/" + "a".repeat(64) + ".png",
    ]) {
      expect(() => decodeAvatar({ mode: "custom", customDataUrl })).toThrow();
    }
    for (const customAvatarPath of [
      "/api/bot-avatars/../secret.png",
      "/api/bot-avatars/" + "a".repeat(63) + ".png",
      "data:image/png;base64,aGVsbG8=",
    ]) {
      expect(() => decodeAvatar({ mode: "custom", customAvatarPath })).toThrow();
    }
    for (const accentColor of ["red", "#fff", "#12345g", " #ffffff "]) {
      expect(() => decodeAvatar({ accentColor })).toThrow();
    }
  });

  it("defaults profile fields and requires a model selection for fixed-model Bots", () => {
    expect(decodeProfile(fixedProfile)).toEqual({
      id: "lead-bot",
      name: "Lead",
      role: "Project lead",
      roleKind: "lead",
      enabled: true,
      favorited: false,
      modelBinding: "fixed",
      modelSelection: { instanceId: "codex", model: "gpt-5.4" },
      memoryMode: "persistent",
      avatar: { mode: "model" },
      specialties: ["planning"],
      mountedSkills: [],
      updatedAt: "2026-12-14T00:00:00.000Z",
    });
    expect(
      decodeProfile({
        id: "helper",
        name: "Helper",
        role: "Ephemeral helper",
        modelBinding: "auto",
        updatedAt: "2026-12-14T00:00:00.000Z",
      }),
    ).toMatchObject({
      roleKind: "both",
      enabled: true,
      favorited: false,
      modelSelection: null,
      memoryMode: "persistent",
      avatar: { mode: "model" },
      specialties: [],
      mountedSkills: [],
    });
    expect(() =>
      decodeProfile({
        id: "broken",
        name: "Broken",
        role: "Fixed without model",
        modelBinding: "fixed",
        updatedAt: "2026-12-14T00:00:00.000Z",
      }),
    ).toThrow();
    expect(() =>
      decodeProfile({ ...fixedProfile, specialties: Array.from({ length: 7 }, () => "x") }),
    ).toThrow();
    expect(() =>
      decodeProfile({ ...fixedProfile, mountedSkills: Array.from({ length: 9 }, () => "x") }),
    ).toThrow();
    expect(() => decodeProfile({ ...fixedProfile, name: "x".repeat(33) })).toThrow();
    expect(() => decodeProfile({ ...fixedProfile, role: "x".repeat(49) })).toThrow();
  });

  it("bounds the Bot registry and requires keys to match profile ids", () => {
    expect(decodeBots({ "lead-bot": fixedProfile })["lead-bot"]?.id).toBe("lead-bot");
    expect(() => decodeBots({ "other-id": fixedProfile })).toThrow();
    const tooMany = Object.fromEntries(
      Array.from({ length: 33 }, (_, index) => {
        const id = `bot-${index}`;
        return [id, { ...fixedProfile, id }] as const;
      }),
    );
    expect(() => decodeBots(tooMany)).toThrow();
    const protoKeyed = JSON.parse(
      `{"__proto__": ${JSON.stringify({ ...fixedProfile, id: "__proto__" })}}`,
    ) as unknown;
    expect(() => decodeBots(protoKeyed)).toThrow();
    expect(() => decodeBots({ constructor: { ...fixedProfile, id: "constructor" } })).toThrow();
    expect(() => decodeBots({ prototype: { ...fixedProfile, id: "prototype" } })).toThrow();
    expect(decodeBotsPatch({ "lead-bot": fixedProfile, retired: null })).toEqual({
      "lead-bot": decodeProfile(fixedProfile),
      retired: null,
    });
    expect(() => decodeBotsPatch({ "other-id": fixedProfile })).toThrow();
  });

  it("round-trips display snapshots and thread shell bot patches", () => {
    const snapshot = {
      name: "Lead",
      role: "Project lead",
      avatarPresetId: "claude",
      badgeText: "前",
      accentColor: "#123456",
    } as const;
    expect(decodeSnapshot(snapshot)).toEqual(snapshot);
    const customAvatarUrl = "/api/bot-avatars/" + "a".repeat(64) + ".webp";
    expect(decodeSnapshot({ ...snapshot, customAvatarUrl })).toEqual({
      ...snapshot,
      customAvatarUrl,
    });
    for (const invalid of ["https://external.example/avatar.png", "/api/bot-avatars/../secret"])
      expect(() => decodeSnapshot({ ...snapshot, customAvatarUrl: invalid })).toThrow();
    expect(
      decodeSnapshot({
        ...snapshot,
        customAvatarUrl: "data:image/png;base64,aGVsbG8=",
      }),
    ).toMatchObject({ customAvatarUrl: "data:image/png;base64,aGVsbG8=" });
    expect(decodeThreadShellPatch({ botId: "lead-bot", botSnapshot: snapshot })).toEqual({
      botId: "lead-bot",
      botSnapshot: snapshot,
    });
    expect(decodeThreadShellPatch({ botId: null, botSnapshot: null })).toEqual({
      botId: null,
      botSnapshot: null,
    });
    expect(decodeThreadShellPatch({})).toEqual({});
    expect(decodeThreadShellPatch({ botHomeChat: true })).toEqual({ botHomeChat: true });
    expect(decodeThreadShellPatch({ botHomeChat: false })).toEqual({ botHomeChat: false });
  });

  it("decodes Home Chat RPC contracts, errors, and guarded mutation scopes", () => {
    expect(decodeOpenHomeThreadInput({ botId: "lead-bot" })).toEqual({ botId: "lead-bot" });
    expect(() => decodeOpenHomeThreadInput({})).toThrow();
    expect(decodeOpenHomeThreadResult({ threadId: "thread-home", created: true })).toEqual({
      threadId: "thread-home",
      created: true,
    });
    expect(decodeResetHomeThreadInput({ botId: "lead-bot" })).toEqual({ botId: "lead-bot" });
    expect(
      decodeResetHomeThreadInput({ botId: "lead-bot", expectedThreadId: "thread-home" }),
    ).toEqual({ botId: "lead-bot", expectedThreadId: "thread-home" });
    expect(() => decodeResetHomeThreadInput({ botId: "lead-bot", expectedThreadId: "" })).toThrow();
    expect(decodeResetHomeThreadResult({ threadId: "thread-new", previousThreadId: null })).toEqual(
      { threadId: "thread-new", previousThreadId: null },
    );
    expect(
      decodeResetHomeThreadResult({ threadId: "thread-new", previousThreadId: "thread-old" }),
    ).toEqual({ threadId: "thread-new", previousThreadId: "thread-old" });
    expect(
      decodeBotHomeThreadError({
        _tag: "BotHomeThreadError",
        reason: "not_persistent",
        message: "Temporary Bots have no Home Chat.",
      }),
    ).toMatchObject({ reason: "not_persistent" });
    expect(() =>
      decodeBotHomeThreadError({
        _tag: "BotHomeThreadError",
        reason: "unknown",
        message: "no",
      }),
    ).toThrow();
    expect(WS_METHODS.botOpenHomeThread).toBe("bot.openHomeThread");
    expect(WS_METHODS.botResetHomeThread).toBe("bot.resetHomeThread");
    for (const method of [WS_METHODS.botOpenHomeThread, WS_METHODS.botResetHomeThread]) {
      expect(clientRpcRequiredScopes(method, { botId: "lead-bot" })).toEqual([
        AuthOrchestrationOperateScope,
      ]);
    }
  });

  it("defaults botModeEnabled off and round-trips settings and patches", () => {
    expect(decodeServerSettings({}).botModeEnabled).toBe(false);
    expect(
      decodeServerSettings({ collaboration: { bots: { "lead-bot": fixedProfile } } }).collaboration
        .bots,
    ).toEqual({
      "lead-bot": decodeProfile(fixedProfile),
    });
    expect(decodeServerSettingsPatch({ botModeEnabled: true })).toEqual({ botModeEnabled: true });
    expect(
      decodeServerSettingsPatch({
        collaboration: { bots: { "lead-bot": fixedProfile, retired: null } },
      }),
    ).toEqual({
      collaboration: { bots: { "lead-bot": decodeProfile(fixedProfile), retired: null } },
    });
    expect(decodeCapabilitiesFlags({})).toEqual(
      expect.objectContaining({ repositoryIdentity: false }),
    );
    expect(decodeCapabilitiesFlags({ botMode: true }).botMode).toBe(true);
  });

  it("enforces memory character limits and RPC update shapes", () => {
    expect(() => decodeSoulContent("x".repeat(BOT_SOUL_MAX_CHARS + 1))).toThrow();
    expect(() => decodePersonalMemoryContent("x".repeat(BOT_MEMORY_MAX_CHARS + 1))).toThrow();
    expect(() =>
      decodeProjectMemoryContent("x".repeat(BOT_PROJECT_MEMORY_MAX_CHARS + 1)),
    ).toThrow();
    expect(decodeGetProfileContentInput({ botId: "lead-bot", projectId: "p" })).toEqual({
      botId: "lead-bot",
      projectId: "p",
    });
    expect(
      decodeUpdateProfileContentInput({
        botId: "lead-bot",
        soul: "be direct",
        projectMemory: "notes",
        clientRequestId: "req-1",
      }),
    ).toEqual({
      botId: "lead-bot",
      soul: "be direct",
      projectMemory: "notes",
      clientRequestId: "req-1",
    });
    expect(decodeUpdateProjectMemory({ projectId: "p", content: "progress" })).toEqual({
      projectId: "p",
      content: "progress",
      mode: "replace",
    });
    expect(() =>
      decodeUpdateProjectMemory({
        projectId: "p",
        content: "x".repeat(BOT_PROJECT_MEMORY_MAX_CHARS + 1),
      }),
    ).toThrow();
  });

  it("exposes optional Bot capability, delegate, and memory tool contracts", () => {
    const capabilities = decodeCapabilities({
      parentThreadId: null,
      inheritedProviderInstanceId: null,
      inheritedModel: null,
      runtimeMode: "full-access",
      interactionMode: "default",
      providers: [],
      features: {
        appOwnedSubagents: true,
        asyncPolling: true,
        cancellation: true,
        batchThreadCreation: true,
        threadManagement: true,
        incrementalThreadRead: true,
        scheduledTasks: true,
        maxBatchThreads: 4,
      },
    });
    expect(capabilities.bots).toBeUndefined();
    const withBots = decodeCapabilities({
      ...capabilities,
      bots: [
        {
          id: "lead-bot",
          name: "Lead",
          role: "Project lead",
          roleKind: "lead",
          modelBinding: "fixed",
          fixedModel: { instanceId: "codex", model: "gpt-5.4" },
          memoryMode: "persistent",
          specialties: ["planning"],
          mountedSkills: [],
          hasPersonalMemory: true,
        },
      ],
    });
    expect(withBots.bots?.[0]?.fixedModel).toEqual({ instanceId: "codex", model: "gpt-5.4" });
    expect(decodeDelegateInput({ task: "review", botId: "lead-bot" })).toMatchObject({
      botId: "lead-bot",
    });
    expect(
      decodeMemoryUpdate({
        scope: "project_shared",
        mode: "append",
        content: "milestone",
        clientRequestId: "req-2",
      }),
    ).toEqual({
      scope: "project_shared",
      mode: "append",
      content: "milestone",
      clientRequestId: "req-2",
    });
    expect(decodeMemoryRead({ scope: "bot_global" })).toEqual({ scope: "bot_global" });
    expect(decodeMemoryRead({ scope: "project_shared", projectId: "project-1" })).toEqual({
      scope: "project_shared",
      projectId: "project-1",
    });
    expect(
      decodeMemoryUpdate({
        scope: "bot_project",
        projectId: "project-1",
        mode: "replace",
        content: "notes",
      }),
    ).toEqual({
      scope: "bot_project",
      projectId: "project-1",
      mode: "replace",
      content: "notes",
    });
  });
});
