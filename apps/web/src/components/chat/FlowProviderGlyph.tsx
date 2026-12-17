import {
  resolveCustomProviderIconDataUrl,
  resolveOfficialAcpRegistryIconUrl,
  type ProviderDriverKind,
} from "@t3tools/contracts";
import { providerClients } from "@t3tools/client-runtime/provider-clients";
import type { ProviderIcon } from "@t3tools/provider-core/client";
import { BotIcon } from "lucide-react";
import { type CSSProperties, useId } from "react";

import {
  AnthropicIcon,
  AntigravityIcon,
  ClaudeAI,
  CursorIcon,
  KiroIcon,
  OllamaIcon,
  OpenAI,
  OpenRouterIcon,
  type Icon,
} from "../Icons";

const BRAND_ICONS: Partial<Record<ProviderDriverKind, Icon>> = {
  ["codex" as ProviderDriverKind]: OpenAI,
  ["claudeAgent" as ProviderDriverKind]: ClaudeAI,
  ["antigravity" as ProviderDriverKind]: AntigravityIcon,
  ["openai" as ProviderDriverKind]: OpenAI,
  ["anthropic" as ProviderDriverKind]: AnthropicIcon,
  ["openrouter" as ProviderDriverKind]: OpenRouterIcon,
  ["ollama" as ProviderDriverKind]: OllamaIcon,
  ["cursor" as ProviderDriverKind]: CursorIcon,
  ["kiro" as ProviderDriverKind]: KiroIcon,
};

function FlowPackageIcon(props: {
  readonly icon: ProviderIcon;
  readonly x: number;
  readonly y: number;
  readonly size: number;
}) {
  const rawId = useId().replaceAll(":", "");
  const { icon } = props;
  return (
    <svg
      x={props.x}
      y={props.y}
      width={props.size}
      height={props.size}
      viewBox={icon.viewBox}
      fill="none"
      aria-hidden="true"
      className="fill-(--icon-light) dark:fill-(--icon-dark)"
      style={
        {
          "--icon-light": icon.fill.light,
          "--icon-dark": icon.fill.dark,
        } as CSSProperties
      }
    >
      {icon.paths.some((path) => path.gradient) ? (
        <defs>
          {icon.paths.map((path) =>
            path.gradient ? (
              <linearGradient
                key={path.d}
                id={`${rawId}-${path.d.length}`}
                x1={path.gradient.x1}
                y1={path.gradient.y1}
                x2={path.gradient.x2}
                y2={path.gradient.y2}
                gradientUnits="userSpaceOnUse"
              >
                {path.gradient.stops.map((stop) => (
                  <stop key={stop.offset} offset={stop.offset} stopColor={stop.color} />
                ))}
              </linearGradient>
            ) : null,
          )}
        </defs>
      ) : null}
      {icon.paths.map((path) => (
        <path
          key={path.d}
          d={path.d}
          fillRule={path.fillRule}
          fill={path.gradient ? `url(#${rawId}-${path.d.length})` : undefined}
          className={path.fill ? "fill-(--path-light) dark:fill-(--path-dark)" : undefined}
          style={
            path.fill
              ? ({
                  "--path-light": path.fill.light,
                  "--path-dark": path.fill.dark,
                } as CSSProperties)
              : undefined
          }
        />
      ))}
    </svg>
  );
}

/** Real provider artwork for flow nodes, rendered inside the graph's SVG. */
export function FlowProviderGlyph(props: {
  readonly driverKind: ProviderDriverKind | null;
  readonly iconUrl?: string | null | undefined;
  readonly cx: number;
  readonly cy: number;
  readonly size: number;
}) {
  const half = props.size / 2;
  const x = props.cx - half;
  const y = props.cy - half;
  const customDataUrl = resolveCustomProviderIconDataUrl(props.iconUrl ?? null);
  const acpIconUrl =
    props.driverKind === "acpRegistry"
      ? resolveOfficialAcpRegistryIconUrl(props.iconUrl ?? null)
      : null;
  const imageUrl = customDataUrl ?? acpIconUrl;
  if (imageUrl !== null) {
    return (
      <image
        href={imageUrl}
        x={x}
        y={y}
        width={props.size}
        height={props.size}
        preserveAspectRatio="xMidYMid meet"
        aria-hidden="true"
      />
    );
  }
  const packageIcon =
    props.driverKind === null ? undefined : providerClients.get(props.driverKind)?.icon;
  if (packageIcon !== undefined) {
    return <FlowPackageIcon icon={packageIcon} x={x} y={y} size={props.size} />;
  }
  const BrandIcon = props.driverKind === null ? undefined : BRAND_ICONS[props.driverKind];
  if (BrandIcon !== undefined) {
    return (
      <BrandIcon
        x={x}
        y={y}
        width={props.size}
        height={props.size}
        preserveAspectRatio="xMidYMid meet"
        aria-hidden="true"
        className="text-foreground"
      />
    );
  }
  return (
    <BotIcon
      x={x}
      y={y}
      width={props.size}
      height={props.size}
      aria-hidden="true"
      className="text-muted-foreground"
    />
  );
}
