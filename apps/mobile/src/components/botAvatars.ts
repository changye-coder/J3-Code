import type { BotAvatarPresetId } from "@t3tools/contracts/bot";
import type { ImageSourcePropType } from "react-native";

export const BOT_AVATAR_PRESET_SOURCES: Readonly<Record<BotAvatarPresetId, ImageSourcePropType>> = {
  chatgpt: require("../../assets/bot-avatars/chatgpt.webp"),
  claude: require("../../assets/bot-avatars/claude.webp"),
  deepseek: require("../../assets/bot-avatars/deepseek.webp"),
  gemini: require("../../assets/bot-avatars/gemini.webp"),
  glm: require("../../assets/bot-avatars/glm.webp"),
  grok: require("../../assets/bot-avatars/grok.webp"),
  kimi: require("../../assets/bot-avatars/kimi.webp"),
  minimax: require("../../assets/bot-avatars/minimax.webp"),
  muse: require("../../assets/bot-avatars/muse.webp"),
  qwen: require("../../assets/bot-avatars/qwen.webp"),
};
