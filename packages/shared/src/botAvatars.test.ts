import { describe, expect, it } from "vite-plus/test";

import {
  BOT_AVATAR_PRESET_IDS,
  BOT_MODEL_TEMPERAMENT_HINTS,
  BOT_ROLE_TEMPLATES,
  resolveBotAutoBadges,
  resolveBotAvatarPreset,
  resolveModelBotAvatarPresetId,
} from "./botAvatars.ts";

describe("botAvatars", () => {
  it("ships the ten finalized avatar presets", () => {
    expect([...BOT_AVATAR_PRESET_IDS]).toEqual([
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
    ]);
    expect(Object.keys(BOT_MODEL_TEMPERAMENT_HINTS).sort()).toEqual(
      [...BOT_AVATAR_PRESET_IDS].sort(),
    );
    expect(BOT_ROLE_TEMPLATES.map((template) => template.id)).toEqual([
      "lead",
      "engineer",
      "reviewer",
      "helper",
    ]);
  });

  it("matches model slugs before falling back to provider drivers", () => {
    expect(resolveModelBotAvatarPresetId({ model: "claude-opus-4-6" })).toBe("claude");
    expect(resolveModelBotAvatarPresetId({ model: "gpt-5.4" })).toBe("chatgpt");
    expect(resolveModelBotAvatarPresetId({ model: "o3-mini" })).toBe("chatgpt");
    expect(resolveModelBotAvatarPresetId({ model: "codex-mini" })).toBe("chatgpt");
    expect(resolveModelBotAvatarPresetId({ model: "gemini-2.5-pro" })).toBe("gemini");
    expect(resolveModelBotAvatarPresetId({ model: "deepseek-v4.1-flash" })).toBe("deepseek");
    expect(resolveModelBotAvatarPresetId({ model: "grok-4" })).toBe("grok");
    expect(resolveModelBotAvatarPresetId({ model: "kimi-k2" })).toBe("kimi");
    expect(resolveModelBotAvatarPresetId({ model: "moonshot-v1" })).toBe("kimi");
    expect(resolveModelBotAvatarPresetId({ model: "glm-4.6" })).toBe("glm");
    expect(resolveModelBotAvatarPresetId({ model: "qwen3-coder" })).toBe("qwen");
    expect(resolveModelBotAvatarPresetId({ model: "minimax-m2" })).toBe("minimax");
    expect(resolveModelBotAvatarPresetId({ model: "muse-1" })).toBe("muse");
    // A slug match wins over the driver.
    expect(resolveModelBotAvatarPresetId({ model: "claude-opus", driver: "codex" })).toBe("claude");
    expect(resolveModelBotAvatarPresetId({ model: "custom", driver: "claudeAgent" })).toBe(
      "claude",
    );
    expect(resolveModelBotAvatarPresetId({ model: "custom", driver: "openai" })).toBe("chatgpt");
    expect(resolveModelBotAvatarPresetId({ model: "custom", driver: "antigravity" })).toBe(
      "gemini",
    );
    expect(resolveModelBotAvatarPresetId({ model: "custom", driver: "grok" })).toBe("grok");
    expect(resolveModelBotAvatarPresetId({ model: "custom", driver: "muse" })).toBe("muse");
    expect(resolveModelBotAvatarPresetId({ model: "unknown", driver: "opencode" })).toBeNull();
    expect(resolveModelBotAvatarPresetId({})).toBeNull();
  });

  it("resolves preset, model, custom, and fallback avatars", () => {
    expect(
      resolveBotAvatarPreset({ mode: "preset", presetId: "deepseek" }, { model: "gpt-5.4" }),
    ).toEqual({ source: "preset", presetId: "deepseek" });
    expect(resolveBotAvatarPreset({ mode: "preset" })).toEqual({
      source: "fallback",
      presetId: null,
    });
    expect(resolveBotAvatarPreset({ mode: "model" }, { model: "gemini-2.5" })).toEqual({
      source: "model",
      presetId: "gemini",
    });
    expect(resolveBotAvatarPreset(undefined, { model: "kimi-k2" })).toEqual({
      source: "model",
      presetId: "kimi",
    });
    expect(resolveBotAvatarPreset({ mode: "model" }, { model: "unknown" })).toEqual({
      source: "fallback",
      presetId: null,
    });
    expect(
      resolveBotAvatarPreset({
        mode: "custom",
        customDataUrl: "data:image/webp;base64,aGVsbG8=",
      }),
    ).toEqual({ source: "custom", dataUrl: "data:image/webp;base64,aGVsbG8=" });
    const serverPath = `/api/bot-avatars/${"a".repeat(64)}.webp`;
    expect(resolveBotAvatarPreset({ mode: "custom", customAvatarPath: serverPath })).toEqual({
      source: "custom",
      dataUrl: serverPath,
    });
    expect(
      resolveBotAvatarPreset({
        mode: "custom",
        customAvatarPath: `/api/bot-avatars/${"a".repeat(63)}.png`,
      }),
    ).toEqual({ source: "fallback", presetId: null });
    expect(resolveBotAvatarPreset({ mode: "custom", customDataUrl: "not-an-image" })).toEqual({
      source: "fallback",
      presetId: null,
    });
  });

  it("preserves explicit badges and auto-numbers matching avatars stably", () => {
    const claude = { mode: "preset" as const, presetId: "claude" as const };
    const gpt = { mode: "preset" as const, presetId: "chatgpt" as const };
    expect(
      resolveBotAutoBadges([
        { id: "a", avatar: claude },
        { id: "b", avatar: claude, badgeText: "前" },
        { id: "c", avatar: claude },
        { id: "d", avatar: gpt },
        { id: "e", avatar: { mode: "model" }, model: "gpt-5.4" },
      ]),
    ).toEqual([
      { id: "a", badgeText: "1", autoBadge: true },
      { id: "b", badgeText: "前", autoBadge: false },
      { id: "c", badgeText: "2", autoBadge: true },
      { id: "d", badgeText: "1", autoBadge: true },
      { id: "e", badgeText: "2", autoBadge: true },
    ]);
    expect(
      resolveBotAutoBadges([
        { id: "first", avatar: { mode: "model" }, model: "gemini-2.5" },
        { id: "second", avatar: { mode: "model" }, model: "gemini-2.5", badgeText: "审" },
        { id: "third", avatar: { mode: "model" }, model: "gemini-2.5" },
      ]),
    ).toEqual([
      { id: "first", badgeText: "1", autoBadge: true },
      { id: "second", badgeText: "审", autoBadge: false },
      { id: "third", badgeText: "2", autoBadge: true },
    ]);
    const custom = {
      mode: "custom" as const,
      customDataUrl: "data:image/png;base64,aGVsbG8=",
    };
    expect(
      resolveBotAutoBadges([
        { id: "x", avatar: custom },
        { id: "y", avatar: custom },
      ]),
    ).toEqual([
      { id: "x", badgeText: "1", autoBadge: true },
      { id: "y", badgeText: "2", autoBadge: true },
    ]);
  });
});
