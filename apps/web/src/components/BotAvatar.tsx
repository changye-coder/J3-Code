import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { BotAvatarConfig, BotAvatarPresetId, BotChatAvatarSize, BotDisplaySnapshot } from "@t3tools/contracts/bot";
import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { providerAccentForegroundColor } from "@t3tools/client-runtime/state/provider-instance-display";
import { resolveBotAvatarPreset } from "@t3tools/shared/botAvatars";
import { BotIcon } from "lucide-react";
import { useState, type CSSProperties } from "react";

import { BOT_AVATAR_PRESET_URLS } from "~/assets/botAvatars";
import { cn } from "~/lib/utils";

import { ProviderInstanceIcon } from "./chat/ProviderInstanceIcon";
import { useBotAvatarUrl } from "./useBotAvatarUrl";
import {
  botAvatarConfigFromSnapshot,
  normalizeBotAccentColor,
  type BotAvatarProviderFallback,
} from "./botDisplay";

export type BotAvatarSize =
  | "xs"
  | "sm"
  | "md"
  | "lg"
  | "chat"
  | "chat-sm"
  | "chat-md"
  | "chat-lg"
  | "chat-xl";

const SIZE_STYLES: Readonly<
  Record<
    BotAvatarSize,
    {
      readonly box: string;
      readonly icon: string;
      readonly badge: string;
      readonly badgePosition: string;
      readonly dot: string;
    }
  >
> = {
  xs: {
    box: "size-3.5",
    icon: "size-2.5",
    badge: "h-2.5 min-w-2.5 px-0.5 text-[7px]",
    badgePosition: "-top-1 -right-1",
    dot: "size-1.5",
  },
  sm: {
    box: "size-4",
    icon: "size-3",
    badge: "h-3 min-w-3 px-0.5 text-[8px]",
    badgePosition: "-top-1 -right-1",
    dot: "size-1.5",
  },
  md: {
    box: "size-6",
    icon: "size-4",
    badge: "h-3.5 min-w-3.5 px-0.5 text-[9px]",
    badgePosition: "-top-0.5 -right-0.5",
    dot: "size-2",
  },
  lg: {
    box: "size-9",
    icon: "size-6",
    badge: "h-4 min-w-4 px-1 text-[10px]",
    badgePosition: "-top-0.5 -right-0.5",
    dot: "size-2.5",
  },
  chat: {
    box: "size-8",
    icon: "size-5",
    badge: "h-3.5 min-w-3.5 px-1 text-[9px]",
    badgePosition: "-top-0.5 -right-0.5",
    dot: "size-2",
  },
  "chat-sm": {
    box: "size-5",
    icon: "size-3.5",
    badge: "h-3 min-w-3 px-0.5 text-[8px]",
    badgePosition: "-top-0.5 -right-0.5",
    dot: "size-1.5",
  },
  "chat-md": {
    box: "size-8",
    icon: "size-5",
    badge: "h-3.5 min-w-3.5 px-1 text-[9px]",
    badgePosition: "-top-0.5 -right-0.5",
    dot: "size-2",
  },
  "chat-lg": {
    box: "size-10",
    icon: "size-6",
    badge: "h-4 min-w-4 px-1 text-[10px]",
    badgePosition: "-top-0.5 -right-0.5",
    dot: "size-2.5",
  },
  "chat-xl": {
    box: "size-12",
    icon: "size-7",
    badge: "h-4.5 min-w-4.5 px-1 text-[10px]",
    badgePosition: "-top-0.5 -right-0.5",
    dot: "size-2.5",
  },
};

/** Maps the Collaboration chat avatar size setting to a BotAvatar variant. */
export function botAvatarSizeForChat(size: BotChatAvatarSize): BotAvatarSize {
  return `chat-${size}`;
}

const STATUS_DOT_CLASSES: Readonly<Record<NonNullable<BotAvatarProps["statusDot"]>, string>> = {
  info: "bg-info",
  success: "bg-success",
  warning: "bg-warning",
  destructive: "bg-destructive",
};

export interface BotAvatarProps {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly avatar?: BotAvatarConfig | null | undefined;
  readonly snapshot?: BotDisplaySnapshot | null | undefined;
  readonly presetId?: BotAvatarPresetId | null | undefined;
  readonly customAvatarUrl?: string | null | undefined;
  readonly badgeText?: string | null | undefined;
  readonly accentColor?: string | null | undefined;
  readonly model?: string | null | undefined;
  readonly driverKind?: ProviderDriverKind | null | undefined;
  readonly provider?: BotAvatarProviderFallback | null | undefined;
  readonly size?: BotAvatarSize | undefined;
  readonly statusDot?: "info" | "success" | "warning" | "destructive" | null | undefined;
  readonly className?: string | undefined;
  readonly imageClassName?: string | undefined;
}

export function BotAvatar(props: BotAvatarProps) {
  const size = props.size ?? "md";
  const sizing = SIZE_STYLES[size];
  const resolutionAvatar: BotAvatarConfig | null | undefined =
    props.avatar ??
    (props.snapshot != null ? botAvatarConfigFromSnapshot(props.snapshot) : undefined);
  const resolution = resolveBotAvatarPreset(resolutionAvatar, {
    model: props.model ?? null,
    driver: props.driverKind ?? null,
  });
  const explicitPresetId = props.presetId ?? null;
  const explicitCustomUrl = props.customAvatarUrl?.trim() || null;
  const customSource =
    explicitCustomUrl ??
    (explicitPresetId === null && resolution.source === "custom" ? resolution.dataUrl : null);
  const avatarUrl = useBotAvatarUrl(props.environmentId, customSource);
  const resolvedCustomSrc = avatarUrl.url;
  const imageSrc =
    customSource !== null
      ? resolvedCustomSrc
      : explicitPresetId !== null
        ? BOT_AVATAR_PRESET_URLS[explicitPresetId]
        : resolution.source === "preset" || resolution.source === "model"
          ? BOT_AVATAR_PRESET_URLS[resolution.presetId]
          : null;
  const rawBadge = props.badgeText ?? props.avatar?.badgeText ?? props.snapshot?.badgeText;
  const badge = rawBadge?.trim() ? rawBadge.trim() : null;
  const rawAccent = props.accentColor ?? props.avatar?.accentColor ?? props.snapshot?.accentColor;
  const accentColor = normalizeBotAccentColor(rawAccent);
  const badgeStyle: CSSProperties | undefined = accentColor
    ? {
        backgroundColor: accentColor,
        color: providerAccentForegroundColor(accentColor),
      }
    : undefined;
  const provider = props.provider ?? null;
  const dotClass = props.statusDot ? STATUS_DOT_CLASSES[props.statusDot] : null;
  const baseImageKey =
    customSource !== null
      ? (avatarUrl.sourceKey ?? `custom-pending:${props.environmentId ?? "none"}:${customSource}`)
      : imageSrc;
  const [trackedImageSource, setTrackedImageSource] = useState<{
    readonly key: string | null;
    readonly epoch: number;
  }>(() => ({ key: baseImageKey, epoch: 0 }));
  const trackedSource =
    trackedImageSource.key === baseImageKey
      ? trackedImageSource
      : { key: baseImageKey, epoch: trackedImageSource.epoch + 1 };
  if (trackedSource !== trackedImageSource) setTrackedImageSource(trackedSource);
  const imageResetKey = baseImageKey === null ? null : `${trackedSource.epoch}:${baseImageKey}`;
  const [imageRetry, setImageRetry] = useState<{
    readonly sourceKey: string | null;
    readonly status: "initial" | "retrying" | "retried" | "failed";
    readonly attempt: number;
  }>({ sourceKey: null, status: "initial", attempt: 0 });
  const retryMatches = imageRetry.sourceKey === imageResetKey;
  const retryStatus = retryMatches ? imageRetry.status : "initial";
  const retryAttempt = retryMatches ? imageRetry.attempt : 0;
  const showImage = imageSrc !== null && retryStatus !== "failed";
  const handleImageError = () => {
    if (imageSrc === null || imageResetKey === null || retryStatus === "retrying") return;
    if (avatarUrl.retryable && retryStatus === "initial") {
      const sourceKey = imageResetKey;
      setImageRetry({ sourceKey, status: "retrying", attempt: retryAttempt });
      void avatarUrl.retry().then((next) => {
        setImageRetry((current) =>
          current.sourceKey !== sourceKey || current.status !== "retrying"
            ? current
            : next === null
              ? { sourceKey, status: "failed", attempt: current.attempt }
              : { sourceKey, status: "retried", attempt: current.attempt + 1 },
        );
      });
      return;
    }
    setImageRetry({ sourceKey: imageResetKey, status: "failed", attempt: retryAttempt });
  };

  return (
    <span
      data-bot-avatar="true"
      data-bot-avatar-size={size}
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center rounded-full bg-muted",
        sizing.box,
        props.className,
      )}
    >
      {showImage ? (
        <img
          key={`${imageSrc}:${avatarUrl.attempt}:${retryAttempt}`}
          src={imageSrc}
          alt=""
          aria-hidden="true"
          decoding="async"
          draggable={false}
          onError={handleImageError}
          className={cn(
            "size-full rounded-full object-cover ring-1 ring-border/60",
            props.imageClassName,
          )}
        />
      ) : provider !== null ? (
        <span className="flex size-full items-center justify-center overflow-hidden rounded-full border border-border/60 bg-muted">
          <ProviderInstanceIcon
            driverKind={provider.driverKind}
            displayName={provider.displayName}
            {...(provider.accentColor ? { accentColor: provider.accentColor } : {})}
            {...(provider.acpRegistryAgentId
              ? { acpRegistryAgentId: provider.acpRegistryAgentId }
              : {})}
            {...(provider.acpRegistryIconUrl
              ? { acpRegistryIconUrl: provider.acpRegistryIconUrl }
              : {})}
            className="size-full"
            iconClassName={sizing.icon}
          />
        </span>
      ) : (
        <span className="flex size-full items-center justify-center rounded-full border border-border/60 bg-muted text-muted-foreground">
          <BotIcon aria-hidden="true" className={sizing.icon} />
        </span>
      )}
      {/* Phase 4 accessoryId overlays mount here, above the base image and below the badge. */}
      {badge !== null ? (
        <span
          data-bot-avatar-badge="true"
          aria-hidden="true"
          style={badgeStyle}
          className={cn(
            "pointer-events-none absolute z-10 flex max-w-12 items-center justify-center truncate rounded-full border border-background font-semibold leading-none shadow-sm",
            sizing.badgePosition,
            badgeStyle === undefined && "bg-primary text-primary-foreground",
            sizing.badge,
          )}
        >
          {badge}
        </span>
      ) : null}
      {dotClass !== null ? (
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute -right-px -bottom-px rounded-full ring-2 ring-background",
            dotClass,
            sizing.dot,
          )}
        />
      ) : null}
    </span>
  );
}
