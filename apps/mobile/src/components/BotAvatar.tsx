import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { BotAvatarConfig, BotAvatarPresetId, BotChatAvatarSize, BotDisplaySnapshot } from "@t3tools/contracts/bot";
import { providerAccentForegroundColor } from "@t3tools/client-runtime/state/provider-instance-display";
import { isBotAvatarServerPath, resolveBotAvatarPreset } from "@t3tools/shared/botAvatars";
import { Image, type ImageSource } from "expo-image";
import { useState } from "react";
import { View } from "react-native";

import { cn } from "../lib/cn";
import { BOT_AVATAR_PRESET_SOURCES } from "./botAvatars";
import { ProviderIcon } from "./ProviderIcon";
import { SymbolView } from "./ui/AppSymbol";
import { AppText as Text } from "./ui/AppText";
import { useBotAvatarUrl } from "./useBotAvatarUrl";

/** Pixel diameter for the Collaboration chat avatar size setting. */
export function botAvatarPixelSizeForChat(size: BotChatAvatarSize): number {
  if (size === "sm") return 20;
  if (size === "lg") return 36;
  if (size === "xl") return 44;
  return 28;
}

export type MobileBotAvatarProvider = {
  readonly driver: string;
  readonly iconUrl?: string | null | undefined;
  readonly displayName?: string | undefined;
  readonly accentColor?: string | null | undefined;
};

export function botAvatarConfigFromSnapshot(snapshot: BotDisplaySnapshot): BotAvatarConfig {
  return {
    mode:
      snapshot.avatarPresetId !== undefined
        ? "preset"
        : snapshot.customAvatarUrl !== undefined
          ? "custom"
          : "model",
    ...(snapshot.avatarPresetId === undefined ? {} : { presetId: snapshot.avatarPresetId }),
    ...(snapshot.customAvatarUrl === undefined
      ? {}
      : isBotAvatarServerPath(snapshot.customAvatarUrl)
        ? { customAvatarPath: snapshot.customAvatarUrl }
        : { customDataUrl: snapshot.customAvatarUrl }),
    ...(snapshot.badgeText === undefined ? {} : { badgeText: snapshot.badgeText }),
    ...(snapshot.accentColor === undefined ? {} : { accentColor: snapshot.accentColor }),
  };
}

export function BotAvatar(props: {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly avatar?: BotAvatarConfig | null | undefined;
  readonly snapshot?: BotDisplaySnapshot | null | undefined;
  readonly model?: string | null | undefined;
  readonly driver?: string | null | undefined;
  readonly provider?: MobileBotAvatarProvider | null | undefined;
  readonly badgeText?: string | null | undefined;
  readonly accentColor?: string | null | undefined;
  readonly size?: number | undefined;
  readonly className?: string | undefined;
}) {
  const size = props.size ?? 24;
  const resolutionAvatar =
    props.avatar ??
    (props.snapshot != null ? botAvatarConfigFromSnapshot(props.snapshot) : undefined);
  const resolution = resolveBotAvatarPreset(resolutionAvatar, {
    model: props.model ?? null,
    driver: props.driver ?? props.provider?.driver ?? null,
  });
  const customRaw = resolution.source === "custom" ? resolution.dataUrl : null;
  const avatarUrl = useBotAvatarUrl(props.environmentId, customRaw);
  const resolvedCustomUrl = avatarUrl.url;
  const presetResolution =
    resolution.source === "preset" || resolution.source === "model" ? resolution : null;
  const presetSource = presetResolution
    ? (BOT_AVATAR_PRESET_SOURCES[presetResolution.presetId] as ImageSource | number)
    : null;
  const imageCacheKey =
    resolvedCustomUrl !== null
      ? (resolvedCustomUrl.split("?", 1)[0] ?? resolvedCustomUrl)
      : undefined;
  const source: ImageSource | number | null =
    resolvedCustomUrl !== null
      ? {
          uri: resolvedCustomUrl,
          ...(imageCacheKey === undefined ? {} : { cacheKey: imageCacheKey }),
        }
      : presetSource;
  const baseImageKey =
    customRaw !== null
      ? (avatarUrl.sourceKey ?? `custom-pending:${props.environmentId ?? "none"}:${customRaw}`)
      : presetResolution !== null
        ? `preset:${presetResolution.presetId}`
        : null;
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
  const showImage = source !== null && retryStatus !== "failed";
  const handleImageError = () => {
    if (source === null || imageResetKey === null || retryStatus === "retrying") return;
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
  const badge = (
    props.badgeText ??
    props.avatar?.badgeText ??
    props.snapshot?.badgeText ??
    ""
  ).trim();
  const accentColor = props.accentColor ?? props.avatar?.accentColor ?? props.snapshot?.accentColor;
  return (
    <View
      data-bot-avatar="true"
      className={cn("relative items-center justify-center rounded-full bg-subtle", props.className)}
      style={{ width: size, height: size }}
    >
      {showImage ? (
        <Image
          key={`${imageResetKey ?? "none"}:${avatarUrl.attempt}:${retryAttempt}`}
          accessibilityIgnoresInvertColors
          cachePolicy="memory-disk"
          contentFit="cover"
          source={source}
          onError={handleImageError}
          style={{ width: size, height: size, borderRadius: size / 2 }}
        />
      ) : props.provider ? (
        <View
          className="items-center justify-center overflow-hidden rounded-full border border-border-subtle bg-grouped-card"
          style={{ width: size, height: size }}
        >
          <ProviderIcon
            provider={props.provider.driver}
            iconUrl={props.provider.iconUrl}
            size={Math.max(12, size - 4)}
          />
        </View>
      ) : (
        <View
          className="items-center justify-center rounded-full border border-border-subtle bg-grouped-card"
          style={{ width: size, height: size }}
        >
          <SymbolView
            name="person.crop.circle"
            size={Math.max(12, size - 6)}
            tintColorClassName="accent-foreground-muted"
          />
        </View>
      )}
      {badge.length > 0 ? (
        <View
          className="absolute items-center justify-center rounded-full border border-screen"
          style={{
            top: -3,
            right: -3,
            minWidth: Math.max(12, Math.round(size * 0.5)),
            height: Math.max(12, Math.round(size * 0.5)),
            paddingHorizontal: 2,
            backgroundColor: accentColor ?? "#171717",
          }}
        >
          <Text
            style={{
              color: accentColor ? providerAccentForegroundColor(accentColor) : "#ffffff",
              fontSize: Math.max(7, Math.round(size * 0.3)),
              fontWeight: "600",
            }}
            numberOfLines={1}
          >
            {badge}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

export function botAvatarPresetSource(presetId: BotAvatarPresetId) {
  return BOT_AVATAR_PRESET_SOURCES[presetId];
}
