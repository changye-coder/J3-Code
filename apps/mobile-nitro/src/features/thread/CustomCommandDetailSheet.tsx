import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type { ResolvedCustomCommandInvocation } from "@t3tools/client-runtime/state/composer-custom-commands";
import { T3UIKit } from "app-t3uikit";
import * as Atom from "effect/reactivity/Atom";
import { msg } from "gt-i18n";
import { renderRoot, Text, View, ViewController } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { GroupedSection } from "../../ui/Grouped.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { useTheme } from "../../ui/theme.ts";
import { copyText } from "../../ui/uikit.ts";

interface CustomCommandSheetTarget {
  readonly session: number;
  readonly invocation: ResolvedCustomCommandInvocation;
}

const sheetTargetAtom = Atom.make<CustomCommandSheetTarget | null>(null).pipe(Atom.keepAlive);
let sheet: ViewController | undefined;
let native: T3UIKit | undefined;
let sessions = 0;
const uikit = () => (native ??= new T3UIKit());

export function openCustomCommandDetailSheet(invocation: ResolvedCustomCommandInvocation): void {
  const session = ++sessions;
  const target: CustomCommandSheetTarget = { session, invocation };
  appAtomRegistry.set(sheetTargetAtom, target);
  if (sheet === undefined) {
    sheet = new ViewController();
    renderRoot(
      <RegistryContext.Provider value={appAtomRegistry}>
        <CustomCommandDetailSheetHost />
      </RegistryContext.Provider>,
      sheet,
    );
  }
  uikit().presentSheet(
    sheet,
    `/${invocation.commandName}`,
    "",
    () => {},
    () => {
      if (appAtomRegistry.get(sheetTargetAtom)?.session === session) {
        appAtomRegistry.set(sheetTargetAtom, null);
      }
    },
  );
}

function CopyActionRow(props: { readonly label: string; readonly value: string }) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={() => copyText(props.value)}
      layout={{
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        minHeight: 44,
        paddingLeft: 16,
        paddingRight: 16,
      }}
    >
      <Icon name="doc.on.doc" size={15} color={theme.icon} />
      <Text fontSize={15} color={theme.foreground} layout={{ flex: 1 }}>
        {props.label}
      </Text>
    </Pressable>
  );
}

function CustomCommandDetailSheetHost() {
  const target = useAtomValue(sheetTargetAtom);
  if (target === null) return null;
  return <CustomCommandDetailSheetContent key={target.session} invocation={target.invocation} />;
}

function CustomCommandDetailSheetContent(props: {
  readonly invocation: ResolvedCustomCommandInvocation;
}) {
  const theme = useTheme();
  const m = useMessages();
  const { invocation } = props;

  return (
    <ScrollPage
      gap={18}
      paddingTop={16}
      paddingBottom={28}
      paddingHorizontal={20}
      background={theme.sheet}
    >
      <GroupedSection title={m(msg("Original invocation"))}>
        <View layout={{ padding: 14 }}>
          <Text fontSize={14} lineHeight={20} color={theme.foreground}>
            {invocation.rawInvocation}
          </Text>
        </View>
        <CopyActionRow label={m(msg("Copy invocation"))} value={invocation.rawInvocation} />
      </GroupedSection>

      <GroupedSection title={m(msg("Parameters"))}>
        {invocation.parameters.length === 0 ? (
          <View layout={{ padding: 14 }}>
            <Text fontSize={14} color={theme.muted}>
              {m(msg("No parameters were used for this command."))}
            </Text>
          </View>
        ) : (
          invocation.parameters.map((parameter) => (
            <View
              key={parameter.name}
              layout={{
                paddingLeft: 16,
                paddingRight: 16,
                paddingTop: 12,
                paddingBottom: 12,
                gap: 4,
              }}
            >
              <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Text fontSize={13} fontWeight="semibold" color={theme.secondary}>
                  {parameter.name}
                </Text>
                {parameter.source === "default" ? (
                  <Text fontSize={11} color={theme.muted}>
                    {m(msg("Default"))}
                  </Text>
                ) : parameter.source === "empty" ? (
                  <Text fontSize={11} color={theme.muted}>
                    {m(msg("Empty"))}
                  </Text>
                ) : null}
              </View>
              <Text
                fontSize={14}
                lineHeight={20}
                color={parameter.value.length > 0 ? theme.foreground : theme.muted}
              >
                {parameter.value.length > 0 ? parameter.value : m(msg("Empty"))}
              </Text>
            </View>
          ))
        )}
      </GroupedSection>

      <GroupedSection title={m(msg("Expanded prompt"))}>
        <View layout={{ padding: 14 }}>
          <Text fontSize={14} lineHeight={20} color={theme.foreground}>
            {invocation.expandedPrompt}
          </Text>
        </View>
        <CopyActionRow label={m(msg("Copy expanded prompt"))} value={invocation.expandedPrompt} />
      </GroupedSection>
    </ScrollPage>
  );
}
