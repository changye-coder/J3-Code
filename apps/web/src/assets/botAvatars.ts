import type { BotAvatarPresetId } from "@t3tools/contracts/bot";

import chatgpt from "./bot-avatars/chatgpt.webp";
import claude from "./bot-avatars/claude.webp";
import deepseek from "./bot-avatars/deepseek.webp";
import gemini from "./bot-avatars/gemini.webp";
import glm from "./bot-avatars/glm.webp";
import grok from "./bot-avatars/grok.webp";
import kimi from "./bot-avatars/kimi.webp";
import minimax from "./bot-avatars/minimax.webp";
import muse from "./bot-avatars/muse.webp";
import qwen from "./bot-avatars/qwen.webp";

export const BOT_AVATAR_PRESET_URLS: Readonly<Record<BotAvatarPresetId, string>> = {
  chatgpt,
  claude,
  deepseek,
  gemini,
  glm,
  grok,
  kimi,
  minimax,
  muse,
  qwen,
};
