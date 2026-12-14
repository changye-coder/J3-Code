import { msg } from "gt-i18n";
import { ScrollView, ScrollViewContent, Text, useRootContext } from "nitro-ui-renderer";

import { WelcomeIntro } from "./WelcomeIntro.tsx";
import { useMessages } from "../../i18n/messages.ts";
import { useViewControllerSize } from "../../navigation/createSheetStackNavigator.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useSafeArea } from "../../ui/safeArea.ts";

const buttonLayout = {
  minHeight: 54,
  alignSelf: "stretch",
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "center",
  gap: 10,
  paddingLeft: 16,
  paddingRight: 16,
  paddingTop: 12,
  paddingBottom: 12,
} as const;

export function WelcomeScreen(props: {
  readonly onPair: () => void;
  readonly onDownloadTailscale: () => void;
}) {
  const m = useMessages();
  const { width, height } = useViewControllerSize(useRootContext());
  const insets = useSafeArea("top", "bottom", "left", "right");
  const availableHeight = Math.max(0, height - insets.top - insets.bottom);
  const artWidth = Math.min(600, Math.max(0, width - insets.left - insets.right));
  return (
    <ScrollView
      style={{ background: "#000000" }}
      contentInsetAdjustmentBehavior="never"
      showsVerticalScrollIndicator={false}
    >
      <ScrollViewContent
        layout={{
          alignItems: "center",
          justifyContent: "center",
          minHeight: height,
          paddingTop: insets.top,
          paddingLeft: insets.left,
          paddingRight: insets.right,
          paddingBottom: insets.bottom + 24,
        }}
      >
        <WelcomeIntro
          width={Math.min(artWidth, (Math.max(140, availableHeight - 322) * 640) / 380)}
        >
          <Text
            fontSize={32}
            lineHeight={39}
            fontWeight="bold"
            color="#ffffff"
            numberOfLines={0}
            textAlign="center"
          >
            {m(msg`Welcome to ${{ product: "J3 Code" }}`)}
          </Text>
          <Text
            fontSize={16}
            lineHeight={23}
            color="#aaa9b2"
            numberOfLines={0}
            textAlign="center"
            layout={{ marginTop: 12, maxWidth: 300 }}
          >
            {m(
              msg(
                "Connect directly to your computer. For remote access outside your local network, install Tailscale first.",
              ),
            )}
          </Text>
          <Pressable
            onPress={props.onPair}
            layout={{
              marginTop: 32,
              ...buttonLayout,
            }}
            style={{ background: "#ffffff", cornerRadius: 18 }}
          >
            <Text
              fontSize={17}
              fontWeight="bold"
              color="#000000"
              numberOfLines={0}
              textAlign="center"
              layout={{ flexShrink: 1 }}
            >
              {m(msg("Connect to your computer"))}
            </Text>
            <Icon name="arrow.right" size={17} color="#000000" />
          </Pressable>
          <Pressable
            onPress={props.onDownloadTailscale}
            layout={{
              ...buttonLayout,
              minHeight: 50,
              gap: 8,
              marginTop: 12,
              borderWidth: 1,
            }}
            style={{
              background: "rgba(255, 255, 255, 0.08)",
              borderColor: "rgba(255, 255, 255, 0.14)",
              cornerRadius: 18,
            }}
          >
            <Text
              fontSize={15}
              fontWeight="medium"
              color="#ffffff"
              numberOfLines={0}
              textAlign="center"
              layout={{ flexShrink: 1 }}
            >
              {m(msg("Download Tailscale"))}
            </Text>
            <Icon name="arrow.up.right" size={14} color="#aaa9b2" />
          </Pressable>
          <Text
            fontSize={12}
            color="#7a7982"
            numberOfLines={1}
            textAlign="center"
            layout={{ marginTop: 8 }}
          >
            tailscale.com/download
          </Text>
        </WelcomeIntro>
      </ScrollViewContent>
    </ScrollView>
  );
}
