import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { IsoDateTime, ProjectId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";
import { CollaborationWorkerIsolation } from "./providerPolicy.ts";

export const BOT_AVATAR_PRESET_IDS = [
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
] as const;
export const BotAvatarPresetId = Schema.Literals(BOT_AVATAR_PRESET_IDS);
export type BotAvatarPresetId = typeof BotAvatarPresetId.Type;

export const BOT_ID_MAX_LENGTH = 48;
export const BotId = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(BOT_ID_MAX_LENGTH),
  Schema.isPattern(/^(?!__proto__$|constructor$|prototype$)[a-z0-9][a-z0-9_-]*$/),
);
export type BotId = typeof BotId.Type;

export const MAX_COLLABORATION_BOTS = 32;
export const BOT_AVATAR_CUSTOM_DATA_URL_MAX_CHARS = 65_536;
const BOT_AVATAR_CUSTOM_DATA_URL_PATTERN =
  /^data:image\/(?:png|webp|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;

export const BotAvatarCustomDataUrl = Schema.String.check(
  Schema.isMaxLength(BOT_AVATAR_CUSTOM_DATA_URL_MAX_CHARS),
  Schema.isPattern(BOT_AVATAR_CUSTOM_DATA_URL_PATTERN),
);

const BotAvatarServerPath = Schema.String.check(
  Schema.isPattern(/^\/api\/bot-avatars\/[0-9a-f]{64}\.(?:png|jpg|webp)$/),
);

const BotAvatarCustomSource = Schema.Union([BotAvatarCustomDataUrl, BotAvatarServerPath]);

export const BotAccentColor = Schema.String.check(Schema.isPattern(/^#[0-9a-fA-F]{6}$/));

interface GraphemeSegmenter {
  segment(input: string): Iterable<unknown>;
}
const IntlWithSegmenter = Intl as typeof Intl & {
  readonly Segmenter?: new (
    locales?: undefined,
    options?: { readonly granularity: "grapheme" },
  ) => GraphemeSegmenter;
};

export function countVisibleBadgeGraphemes(value: string): number {
  if (IntlWithSegmenter.Segmenter !== undefined) {
    const segments = new IntlWithSegmenter.Segmenter(undefined, { granularity: "grapheme" });
    let count = 0;
    for (const entry of segments.segment(value)) {
      const text = (entry as { readonly segment?: unknown }).segment;
      if (typeof text === "string" && text.trim().length > 0) count += 1;
    }
    return count;
  }
  let count = 0;
  for (const character of value) {
    if (/[\p{M}‌‍️\s]/u.test(character)) continue;
    count += 1;
  }
  return count;
}

/** Matches `BotBadgeText`: 1-2 visible graphemes within 16 UTF-16 code units. */
export function isValidBotBadgeText(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 16) return false;
  const count = countVisibleBadgeGraphemes(trimmed);
  return count >= 1 && count <= 2;
}

/** 1–2 visible graphemes, such as `前`, `审`, `1`, or `FE`. */
export const BotBadgeText = TrimmedNonEmptyString.check(
  Schema.isMaxLength(16),
  Schema.makeFilter((value) => {
    const count = countVisibleBadgeGraphemes(value);
    return (count >= 1 && count <= 2) || "Badge text must be 1-2 visible characters.";
  }),
);
export type BotBadgeText = typeof BotBadgeText.Type;

export const BotAvatarMode = Schema.Literals(["model", "preset", "custom"]);
export type BotAvatarMode = typeof BotAvatarMode.Type;

export const BotChatAvatarSize = Schema.Literals(["sm", "md", "lg", "xl"]);
export type BotChatAvatarSize = typeof BotChatAvatarSize.Type;

export const BotAvatarConfig = Schema.Struct({
  mode: BotAvatarMode.pipe(Schema.withDecodingDefault(Effect.succeed("model" as const))),
  presetId: Schema.optionalKey(BotAvatarPresetId),
  customDataUrl: Schema.optionalKey(BotAvatarCustomDataUrl),
  customAvatarPath: Schema.optionalKey(BotAvatarServerPath),
  badgeText: Schema.optionalKey(BotBadgeText),
  accentColor: Schema.optionalKey(BotAccentColor),
  /** Reserved slot for Phase 4 role accessory overlays. */
  accessoryId: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(64))),
});
export type BotAvatarConfig = typeof BotAvatarConfig.Type;

export const BotRoleKind = Schema.Literals(["lead", "worker", "both"]);
export type BotRoleKind = typeof BotRoleKind.Type;

export const BotModelBinding = Schema.Literals(["fixed", "auto"]);
export type BotModelBinding = typeof BotModelBinding.Type;

export const BotMemoryMode = Schema.Literals(["persistent", "ephemeral"]);
export type BotMemoryMode = typeof BotMemoryMode.Type;

export const CollaborationBotProfile = Schema.Struct({
  id: BotId,
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(32)),
  role: TrimmedNonEmptyString.check(Schema.isMaxLength(48)),
  roleKind: BotRoleKind.pipe(Schema.withDecodingDefault(Effect.succeed("both" as const))),
  enabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  favorited: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  modelBinding: BotModelBinding,
  modelSelection: Schema.NullOr(ModelSelection).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  memoryMode: BotMemoryMode.pipe(Schema.withDecodingDefault(Effect.succeed("persistent" as const))),
  avatar: BotAvatarConfig.pipe(
    Schema.withDecodingDefault(Effect.succeed({ mode: "model" as const })),
  ),
  specialties: Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(48)))
    .check(Schema.isMaxLength(6))
    .pipe(Schema.withDecodingDefault(Effect.succeed([]))),
  mountedSkills: Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(64)))
    .check(Schema.isMaxLength(8))
    .pipe(Schema.withDecodingDefault(Effect.succeed([]))),
  defaultIsolation: Schema.optionalKey(CollaborationWorkerIsolation),
  updatedAt: IsoDateTime,
}).check(
  Schema.makeFilter((profile) =>
    profile.modelBinding !== "fixed" || profile.modelSelection !== null
      ? true
      : "A fixed-model Bot requires a model selection.",
  ),
);
export type CollaborationBotProfile = typeof CollaborationBotProfile.Type;

const isBotId = Schema.is(BotId);

export const CollaborationBots = Schema.Record(Schema.String, CollaborationBotProfile)
  .check(Schema.isMaxProperties(MAX_COLLABORATION_BOTS))
  .check(
    Schema.makeFilter((bots) =>
      Object.entries(bots).every(([key, bot]) => isBotId(key) && bot.id === key)
        ? true
        : "Each Bot profile key must be a valid Bot id matching its profile id.",
    ),
  );
export type CollaborationBots = typeof CollaborationBots.Type;

export const CollaborationBotsPatch = Schema.Record(
  Schema.String,
  Schema.NullOr(CollaborationBotProfile),
)
  .check(Schema.isMaxProperties(MAX_COLLABORATION_BOTS))
  .check(
    Schema.makeFilter((bots) =>
      Object.entries(bots).every(([key, bot]) => isBotId(key) && (bot === null || bot.id === key))
        ? true
        : "Each Bot profile key must be a valid Bot id matching its profile id.",
    ),
  );
export type CollaborationBotsPatch = typeof CollaborationBotsPatch.Type;

export const BotDisplaySnapshot = Schema.Struct({
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(32)),
  role: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(48))),
  avatarPresetId: Schema.optionalKey(BotAvatarPresetId),
  customAvatarUrl: Schema.optionalKey(BotAvatarCustomSource),
  badgeText: Schema.optionalKey(BotBadgeText),
  accentColor: Schema.optionalKey(BotAccentColor),
});
export type BotDisplaySnapshot = typeof BotDisplaySnapshot.Type;

export const BOT_SOUL_MAX_CHARS = 2_500;
export const BOT_MEMORY_MAX_CHARS = 4_000;
export const BOT_PROJECT_MEMORY_MAX_CHARS = 6_000;

export const BotSoulContent = Schema.String.check(Schema.isMaxLength(BOT_SOUL_MAX_CHARS));
export const BotPersonalMemoryContent = Schema.String.check(
  Schema.isMaxLength(BOT_MEMORY_MAX_CHARS),
);
export const BotProjectMemoryContent = Schema.String.check(
  Schema.isMaxLength(BOT_PROJECT_MEMORY_MAX_CHARS),
);
export const BotMemoryClientRequestId = TrimmedNonEmptyString.check(Schema.isMaxLength(256));

export const BotGetProfileContentInput = Schema.Struct({
  botId: BotId,
  projectId: Schema.optionalKey(ProjectId),
});
export type BotGetProfileContentInput = typeof BotGetProfileContentInput.Type;

export const BotProfileContentResult = Schema.Struct({
  botId: BotId,
  soul: Schema.String,
  globalMemory: Schema.String,
  projectMemory: Schema.String,
  soulUpdatedAt: Schema.NullOr(IsoDateTime),
  globalMemoryUpdatedAt: Schema.NullOr(IsoDateTime),
  projectMemoryUpdatedAt: Schema.NullOr(IsoDateTime),
});
export type BotProfileContentResult = typeof BotProfileContentResult.Type;

export const BotGetProjectMemoryInput = Schema.Struct({
  projectId: ProjectId,
});
export type BotGetProjectMemoryInput = typeof BotGetProjectMemoryInput.Type;

export const BotProjectMemoryResult = Schema.Struct({
  projectId: ProjectId,
  content: Schema.String,
  updatedAt: Schema.NullOr(IsoDateTime),
});
export type BotProjectMemoryResult = typeof BotProjectMemoryResult.Type;

export const BotUpdateProfileContentInput = Schema.Struct({
  botId: BotId,
  soul: Schema.optionalKey(BotSoulContent),
  globalMemory: Schema.optionalKey(BotPersonalMemoryContent),
  projectId: Schema.optionalKey(ProjectId),
  projectMemory: Schema.optionalKey(BotPersonalMemoryContent),
  clientRequestId: Schema.optionalKey(BotMemoryClientRequestId),
});
export type BotUpdateProfileContentInput = typeof BotUpdateProfileContentInput.Type;

export const BotUpdateProjectMemoryMode = Schema.Literals(["replace", "append"]);
export type BotUpdateProjectMemoryMode = typeof BotUpdateProjectMemoryMode.Type;

export const BotUpdateProjectMemoryInput = Schema.Struct({
  projectId: ProjectId,
  content: BotProjectMemoryContent,
  mode: BotUpdateProjectMemoryMode.pipe(
    Schema.withDecodingDefault(Effect.succeed("replace" as const)),
  ),
  clientRequestId: Schema.optionalKey(BotMemoryClientRequestId),
});
export type BotUpdateProjectMemoryInput = typeof BotUpdateProjectMemoryInput.Type;

export const BotMemoryErrorReason = Schema.Literals(["not_found", "limit_exceeded", "unavailable"]);
export type BotMemoryErrorReason = typeof BotMemoryErrorReason.Type;

export class BotMemoryError extends Schema.TaggedError<BotMemoryError>()("BotMemoryError", {
  message: Schema.String,
  reason: BotMemoryErrorReason,
  cause: Schema.optional(Schema.Defect()),
  maxChars: Schema.optionalKey(Schema.Int),
}) {}

export const BotOpenHomeThreadInput = Schema.Struct({
  botId: BotId,
});
export type BotOpenHomeThreadInput = typeof BotOpenHomeThreadInput.Type;

export const BotOpenHomeThreadResult = Schema.Struct({
  threadId: ThreadId,
  created: Schema.Boolean,
});
export type BotOpenHomeThreadResult = typeof BotOpenHomeThreadResult.Type;

export const BotResetHomeThreadInput = Schema.Struct({
  botId: BotId,
  /** The Home Chat thread the caller intends to reset; protects newer replacements from stale clicks. */
  expectedThreadId: Schema.optionalKey(ThreadId),
});
export type BotResetHomeThreadInput = typeof BotResetHomeThreadInput.Type;

export const BotResetHomeThreadResult = Schema.Struct({
  threadId: ThreadId,
  previousThreadId: Schema.NullOr(ThreadId),
});
export type BotResetHomeThreadResult = typeof BotResetHomeThreadResult.Type;

export const BotHomeThreadErrorReason = Schema.Literals([
  "not_found",
  "bot_mode_disabled",
  "bot_disabled",
  "not_persistent",
  "unavailable",
]);
export type BotHomeThreadErrorReason = typeof BotHomeThreadErrorReason.Type;

export class BotHomeThreadError extends Schema.TaggedError<BotHomeThreadError>()(
  "BotHomeThreadError",
  {
    message: Schema.String,
    reason: BotHomeThreadErrorReason,
    cause: Schema.optional(Schema.Defect()),
  },
) {}
