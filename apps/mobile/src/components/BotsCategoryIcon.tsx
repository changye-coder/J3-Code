import { useId } from "react";
import Svg, { Circle, ClipPath, Defs, G, Path, Rect } from "react-native-svg";

import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";

/** B2 Bots category icon matching `.plans/bot-avatars/bots-icon/bots-{light,dark}.svg`. */
export function BotsCategoryIcon(props: { readonly size?: number }) {
  const { themeAppearance } = useAppearancePreferences();
  const clipId = `bots-window-${useId().replaceAll(":", "")}`;
  const size = props.size ?? 24;
  const dark = themeAppearance === "dark";
  const face = dark ? "#fff" : "#45464E";
  const eye = dark ? "#45464E" : "#fff";
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32">
      <Defs>
        <ClipPath id={clipId}>
          <Path d="M2 2H30V30H8Q2 30 2 24Z" />
        </ClipPath>
      </Defs>
      <Circle clipPath={`url(#${clipId})`} cx="11.3" cy="21.5" r="14.3" fill={face} />
      <G fill={eye} transform="translate(14 19) rotate(17)">
        <Rect x="-7.35" y="-4" width="2.7" height="8" rx="1.35" />
        <Rect x="4.65" y="-4" width="2.7" height="8" rx="1.35" />
      </G>
      <Path
        d="M8 2H24Q30 2 30 8V24Q30 30 24 30H8Q2 30 2 24V8Q2 2 8 2Z"
        fill="none"
        stroke="#909196"
        strokeLinecap="round"
        strokeWidth="1.25"
      />
    </Svg>
  );
}
