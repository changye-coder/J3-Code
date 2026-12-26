import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { BotAvatarConfig } from "@t3tools/contracts/bot";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { useGT, useMessages } from "gt-react-native";
import {
  buildTraitsTriggerDisplay,
  getPromptControlledTraits,
} from "@t3tools/client-runtime/model-traits";
import type { ModelOption } from "../lib/modelOptions";
import { resolveProviderOptionDescriptors } from "../lib/providerOptions";
import { botEditableOptionDescriptors } from "../lib/botOptions";
import { BotAvatar, type MobileBotAvatarProvider } from "./BotAvatar";
import { AppText as Text } from "./ui/AppText";
import { ComposerInlineControl } from "./ComposerToolbar";
import { ProviderIcon, ProviderInstanceIcon, providerInstanceNameLabel } from "./ProviderIcon";

export function ComposerModelControl(props: {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly activeBot?: {
    readonly name: string;
    readonly role: string;
    readonly avatar: BotAvatarConfig;
    readonly badgeText?: string | null | undefined;
    readonly model?: string | null | undefined;
    readonly driver?: string | null | undefined;
    readonly provider?: MobileBotAvatarProvider | null | undefined;
  } | null;
  readonly modelOption: ModelOption | null;
  readonly selection: ModelSelection | null;
  readonly provider: ProviderDriverKind | undefined;
  readonly reportedSelection?: ModelSelection | null | undefined;
  readonly prompt: string;
  readonly surfaceColor: string;
  readonly disabled?: boolean;
  readonly size?: "regular" | "large";
  readonly iconOnly?: boolean;
  readonly botIdentityLocked?: boolean;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const activeBot = props.activeBot ?? null;
  const botBound = props.botIdentityLocked === true || activeBot !== null;
  const allDescriptors = resolveProviderOptionDescriptors({
    capabilities: props.modelOption?.capabilities,
    selections: props.selection?.options,
  });
  const descriptors = botEditableOptionDescriptors(allDescriptors, { botBound });
  const promptTraits = getPromptControlledTraits(descriptors, props.prompt);
  const summary = props.provider
    ? buildTraitsTriggerDisplay(
        {
          descriptors,
          primarySelectDescriptorId: promptTraits.primarySelectDescriptor?.id ?? null,
          ultrathinkPromptControlled: promptTraits.ultrathinkPromptControlled,
          modelSelection: props.selection,
          reportedModelSelection: props.reportedSelection,
        },
        m,
      ).label
    : "";
  const badge = props.modelOption?.providerBadge;
  const modelLabel = props.modelOption?.label ?? props.selection?.model ?? gt`Choose model`;
  const label = activeBot ? activeBot.name : modelLabel;
  const providerNameLabel =
    activeBot === null && badge
      ? providerInstanceNameLabel({
          provider: props.modelOption?.providerDriver,
          iconUrl: props.modelOption?.providerIconUrl,
          displayName: badge.displayName,
          showBadge: badge.showBadge,
        })
      : null;
  const shortLabel = props.modelOption?.shortName ?? modelLabel;
  return (
    <ComposerInlineControl
      accessibilityLabel={[
        gt`Model and reasoning settings`,
        activeBot?.name ?? label,
        activeBot?.role ?? null,
        activeBot === null ? label : null,
        badge?.showBadge ? badge.displayName : null,
        summary,
      ]
        .filter(Boolean)
        .join(", ")}
      size={props.size}
      disabled={props.disabled}
      accessibilityHint={
        props.botIdentityLocked
          ? gt`Home Chat is bound to this Bot. You can adjust thinking level and options for its model.`
          : undefined
      }
      emphasized
      renderIcon={(size) =>
        activeBot !== null ? (
          <BotAvatar
            environmentId={props.environmentId}
            avatar={activeBot.avatar}
            badgeText={activeBot.badgeText}
            model={activeBot.model}
            driver={activeBot.driver}
            provider={activeBot.provider}
            size={Math.max(16, size)}
          />
        ) : badge?.showBadge ? (
          <ProviderInstanceIcon
            iconUrl={props.modelOption?.providerIconUrl}
            provider={props.modelOption?.providerDriver}
            displayName={badge.displayName}
            accentColor={badge.accentColor}
            badgeText={badge.initials}
            showBadge
            surfaceColor={props.surfaceColor}
            size={size}
          />
        ) : (
          <ProviderIcon
            iconUrl={props.modelOption?.providerIconUrl}
            provider={props.modelOption?.providerDriver}
            size={size}
          />
        )
      }
      label={activeBot !== null ? activeBot.name : (providerNameLabel ?? shortLabel)}
      labelEllipsizeMode={providerNameLabel ? "middle" : undefined}
      iconOnly={props.iconOnly}
      suffixWidth={providerNameLabel ? 96 : undefined}
      suffix={
        providerNameLabel ? (
          <Text
            className={
              props.size === "large"
                ? "text-sm text-foreground-muted"
                : "text-xs text-foreground-muted"
            }
            numberOfLines={1}
          >
            {shortLabel}
            {summary ? ` · ${summary}` : ""}
          </Text>
        ) : summary ? (
          <Text
            className={
              props.size === "large"
                ? "text-sm text-foreground-muted"
                : "text-xs text-foreground-muted"
            }
            numberOfLines={1}
          >
            {summary}
          </Text>
        ) : undefined
      }
      maxWidth="100%"
      onPress={props.onPress}
    />
  );
}
