import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { BotId, CollaborationBotProfile } from "@t3tools/contracts/bot";
import { resolveModelShortName } from "@t3tools/client-runtime/provider-clients";
import { CheckIcon, StarIcon } from "lucide-react";
import { T, useGT } from "gt-react";
import { memo } from "react";

import { BotAvatar } from "../BotAvatar";
import { botAvatarModel, botAvatarProviderFromEntry } from "../botDisplay";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { ComboboxItem } from "../ui/combobox";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { cn } from "~/lib/utils";
import { getDisplayModelName, type ModelEsque } from "./providerIconUtils";
import { botPickerBotKey } from "./modelPickerKeys";
import type { ProviderInstanceEntry } from "../../providerInstances";

export const BotListRow = memo(function BotListRow(props: {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly index: number;
  readonly bot: CollaborationBotProfile;
  readonly isSelected: boolean;
  /** In Favorites every Bot is starred, so the star shows only on hover. */
  readonly favoriteStarOnHover?: boolean | undefined;
  readonly canToggleFavorite?: boolean | undefined;
  readonly onToggleFavorite?: ((botId: BotId) => void) | undefined;
  readonly badgeText?: string | null | undefined;
  readonly instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly modelOptionsByInstance: ReadonlyMap<string, ReadonlyArray<ModelEsque>>;
  readonly disabledReason?: string | null | undefined;
}) {
  const gt = useGT();
  const modelSelection = props.bot.modelSelection;
  const entry =
    modelSelection === null
      ? undefined
      : props.instanceEntries.find(
          (candidate) => candidate.instanceId === modelSelection.instanceId,
        );
  const modelOption =
    modelSelection === null
      ? undefined
      : props.modelOptionsByInstance
          .get(modelSelection.instanceId)
          ?.find((option) => option.slug === modelSelection.model);
  const modelName =
    props.bot.modelBinding === "fixed" && modelSelection !== null
      ? modelOption !== undefined
        ? getDisplayModelName({
            slug: modelOption.slug,
            name: modelOption.name,
            ...(modelOption.shortName ? { shortName: modelOption.shortName } : {}),
          })
        : (resolveModelShortName({ name: modelSelection.model }, entry?.driverKind) ??
          modelSelection.model)
      : gt`Auto-dispatch`;
  const provider = entry === undefined ? null : botAvatarProviderFromEntry(entry);

  const row = (
    <ComboboxItem
      hideIndicator
      selectedFill={false}
      index={props.index}
      value={botPickerBotKey(props.bot.id)}
      disabled={Boolean(props.disabledReason)}
      className={cn(
        "group relative w-full !min-w-0 max-w-full cursor-pointer",
        props.disabledReason &&
          "data-disabled:pointer-events-auto data-disabled:cursor-not-allowed",
      )}
    >
      <BotAvatar
        environmentId={props.environmentId}
        avatar={props.bot.avatar}
        badgeText={props.badgeText ?? props.bot.avatar.badgeText ?? null}
        model={botAvatarModel(props.bot, null)}
        driverKind={entry?.driverKind}
        provider={provider}
        size="sm"
      />
      <div className="flex min-w-0 flex-1 items-center gap-1.5 text-left">
        <div
          className="max-w-[58%] shrink-0 truncate text-sm font-normal leading-snug"
          onPointerEnter={(event) => {
            const name = event.currentTarget;
            name.title = name.scrollWidth > name.clientWidth ? props.bot.name : "";
          }}
        >
          {props.bot.name}
          <span className="sr-only">, {props.bot.role}</span>
        </div>
        {props.isSelected ? <CheckIcon className="size-3.5 shrink-0" aria-hidden="true" /> : null}
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground/80">
          {props.bot.role}
          <span className="text-muted-foreground/60"> · {modelName}</span>
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {props.canToggleFavorite && props.onToggleFavorite ? (
          <SharedTooltipTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost-muted"
                disabled={Boolean(props.disabledReason)}
                onClick={(event) => {
                  event.stopPropagation();
                  props.onToggleFavorite?.(props.bot.id);
                }}
                onKeyDown={(event) => {
                  if (event.key !== "Escape") event.stopPropagation();
                }}
                aria-label={props.bot.favorited ? gt`Remove from favorites` : gt`Add to favorites`}
              >
                <StarIcon
                  className={cn(
                    "size-3.5 sm:size-3",
                    props.bot.favorited && "fill-current text-warning",
                    (!props.bot.favorited || props.favoriteStarOnHover === true) &&
                      "opacity-0 group-hover:opacity-100 group-data-highlighted:opacity-100 in-focus-visible:opacity-100 pointer-coarse:opacity-100",
                  )}
                />
              </Button>
            }
            label={props.bot.favorited ? gt`Remove from favorites` : gt`Add to favorites`}
            align="center"
          />
        ) : props.bot.favorited ? (
          <StarIcon aria-hidden="true" className="size-3 fill-current text-warning" />
        ) : null}
        {props.disabledReason ? (
          <Badge variant="outline" size="sm">
            <T>Unavailable</T>
          </Badge>
        ) : null}
        {props.bot.memoryMode === "ephemeral" ? (
          <span className="shrink-0 rounded border border-border/70 px-1 py-px text-3xs leading-none text-muted-foreground">
            <T>Ephemeral</T>
          </span>
        ) : null}
      </div>
    </ComboboxItem>
  );
  if (!props.disabledReason) return row;
  return (
    <SharedTooltipTrigger
      render={row}
      label={props.disabledReason}
      side="left"
      align="center"
      disabled={false}
    />
  );
});
