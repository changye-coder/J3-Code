import { useAtomValue } from "@effect/atom-react";
import { useIsFocused, useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useEffect } from "react";
import { Pressable, StatusBar, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { WelcomeIntro } from "../../components/ui/WelcomeIntro";
import { environmentCatalog } from "../../connection/catalog";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";

const TAILSCALE_DOWNLOAD_URL = "https://tailscale.com/download";

export function WelcomeRouteScreen() {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const pair = gt`Connect to your computer`;
  const downloadTailscale = gt`Download Tailscale`;
  const focused = useIsFocused();
  const paired = useAtomValue(
    environmentCatalog.catalogValueAtom,
    (catalog) => catalog.entries.size > 0,
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Pairing finishes outside this screen. Dismiss Welcome once an environment exists.
  useEffect(() => {
    if (focused && paired) navigation.goBack();
  }, [focused, navigation, paired]);

  return (
    <View className="flex-1 bg-black">
      {focused ? <StatusBar barStyle="light-content" /> : null}
      <ScreenScrollView
        contentInsetAdjustmentBehavior="never"
        showsVerticalScrollIndicator={false}
        alwaysBounceVertical={false}
        contentContainerStyle={{
          flexGrow: 1,
          justifyContent: "center",
          alignItems: "center",
          paddingTop: insets.top,
          paddingBottom: Math.max(insets.bottom, 20) + 24,
          paddingLeft: insets.left,
          paddingRight: insets.right,
        }}
      >
        <WelcomeIntro>
          <Text
            accessibilityRole="header"
            className="text-center font-t3-bold text-white"
            style={{ fontSize: 32, lineHeight: 39, letterSpacing: -1.25 }}
          >
            {gt`Welcome to ${{ product: "J3 Code" }}`}
          </Text>
          <Text
            className="mt-3 max-w-[300px] text-center"
            style={{ fontSize: 16, lineHeight: 23, color: "#aaa9b2" }}
          >
            {gt`Connect directly to your computer. For remote access outside your local network, install Tailscale first.`}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={pair}
            accessibilityHint={gt`Pair with a QR code or address`}
            onPress={() => navigation.navigate("ConnectionsNew", { mode: "direct" })}
            className="mt-8 min-h-[54px] w-full flex-row items-center justify-center gap-2.5 rounded-[18px] bg-white px-4 py-3 active:opacity-75"
          >
            <Text className="shrink text-center font-t3-bold text-black" style={{ fontSize: 17 }}>
              {pair}
            </Text>
            <SymbolView name="arrow.right" size={17} weight="semibold" tintColor="#000000" />
          </Pressable>
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={downloadTailscale}
            accessibilityHint={gt`Open the official Tailscale download page`}
            onPress={() => {
              void tryOpenExternalUrl(TAILSCALE_DOWNLOAD_URL, "external-link");
            }}
            className="mt-3 min-h-[50px] w-full flex-row items-center justify-center gap-2 rounded-[18px] border px-4 py-3 active:opacity-75"
            style={{
              backgroundColor: "rgba(255, 255, 255, 0.08)",
              borderColor: "rgba(255, 255, 255, 0.14)",
            }}
          >
            <Text className="shrink text-center font-t3-medium text-white" style={{ fontSize: 15 }}>
              {downloadTailscale}
            </Text>
            <SymbolView name="arrow.up.right" size={14} weight="semibold" tintColor="#aaa9b2" />
          </Pressable>
          <Text className="mt-2 text-center" style={{ fontSize: 12, color: "#7a7982" }}>
            tailscale.com/download
          </Text>
        </WelcomeIntro>
      </ScreenScrollView>
    </View>
  );
}
