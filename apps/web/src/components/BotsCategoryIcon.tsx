import { useId } from "react";

import { cn } from "~/lib/utils";

/**
 * The B2 Bots category icon: a round face peeking from the bottom-left of a rounded
 * window, with capsule eyes rotated 17 degrees clockwise. Geometry matches
 * `.plans/bot-avatars/bots-icon/bots-light.svg` and `bots-dark.svg`.
 */
export function BotsCategoryIcon(props: { readonly className?: string; readonly title?: string }) {
  const rawId = useId().replaceAll(":", "");
  const clipId = `bots-window-${rawId}`;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 32 32"
      role={props.title === undefined ? undefined : "img"}
      aria-hidden={props.title === undefined ? true : undefined}
      aria-label={props.title}
      className={cn("size-5 shrink-0", props.className)}
    >
      <defs>
        <clipPath id={clipId}>
          <path d="M2 2H30V30H8Q2 30 2 24Z" />
        </clipPath>
      </defs>
      <circle
        clipPath={`url(#${clipId})`}
        cx="11.3"
        cy="21.5"
        r="14.3"
        className="fill-bots-icon-face"
      />
      <g transform="translate(14 19) rotate(17)" className="fill-bots-icon-eye">
        <rect x="-7.35" y="-4" width="2.7" height="8" rx="1.35" />
        <rect x="4.65" y="-4" width="2.7" height="8" rx="1.35" />
      </g>
      <path
        d="M8 2H24Q30 2 30 8V24Q30 30 24 30H8Q2 30 2 24V8Q2 2 8 2Z"
        fill="none"
        strokeLinecap="round"
        className="stroke-bots-icon-frame"
        strokeWidth="1.25"
      />
    </svg>
  );
}
