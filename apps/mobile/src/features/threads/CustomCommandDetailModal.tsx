import type { ResolvedCustomCommandInvocation } from "@t3tools/client-runtime/state/composer-custom-commands";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { T, useGT } from "gt-react-native";
import { useState } from "react";
import { Modal, Pressable, ScrollView, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";

function MobileCopyButton(props: {
  readonly value: string;
  readonly label: string;
  readonly copiedLabel: string;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={copied ? props.copiedLabel : props.label}
      onPress={() => {
        void Clipboard.setStringAsync(props.value).then(() => {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
      className="rounded-md border border-border px-2 py-1 active:opacity-70"
    >
      <Text className="font-t3-medium text-xs text-foreground">
        {copied ? props.copiedLabel : props.label}
      </Text>
    </Pressable>
  );
}

export function CustomCommandDetailModal(props: {
  readonly invocation: ResolvedCustomCommandInvocation | null;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { invocation } = props;
  if (!invocation) return null;

  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={props.onClose}
    >
      <View className="flex-1 bg-background">
        <View className="flex-row items-center justify-between border-b border-border px-4 py-3">
          <View className="min-w-0 flex-1 flex-row items-center gap-2">
            <Text
              className="font-mono text-base font-t3-semibold text-foreground"
              numberOfLines={1}
            >
              /{invocation.commandName}
            </Text>
            <View className="rounded-full bg-surface-subtle px-2 py-0.5">
              <Text className="text-2xs font-t3-medium text-foreground-muted">
                <T>Read-only</T>
              </Text>
            </View>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Close`}
            onPress={props.onClose}
            className="rounded-md px-2.5 py-1 active:opacity-70"
          >
            <Text className="font-t3-medium text-sm text-primary">
              <T>Done</T>
            </Text>
          </Pressable>
        </View>

        <ScrollView className="flex-1" contentContainerClassName="gap-5 px-4 py-4 pb-10">
          <View className="gap-2">
            <View className="flex-row items-center justify-between gap-2">
              <Text className="font-t3-medium text-xs text-foreground-muted">
                <T>Original invocation</T>
              </Text>
              <MobileCopyButton
                value={invocation.rawInvocation}
                label={gt`Copy invocation`}
                copiedLabel={gt`Copied`}
              />
            </View>
            <View className="rounded-xl border border-border bg-surface-subtle p-3">
              <Text selectable className="font-mono text-xs leading-5 text-foreground">
                {invocation.rawInvocation}
              </Text>
            </View>
          </View>

          <View className="gap-2">
            <Text className="font-t3-medium text-xs text-foreground-muted">
              <T>Parameters</T>
            </Text>
            {invocation.parameters.length === 0 ? (
              <Text className="text-xs text-foreground-muted">
                <T>No parameters were used for this command.</T>
              </Text>
            ) : (
              <View className="overflow-hidden rounded-xl border border-border bg-surface-subtle">
                {invocation.parameters.map((parameter, index) => (
                  <View
                    key={parameter.name}
                    className={index > 0 ? "gap-1.5 border-t border-border p-3" : "gap-1.5 p-3"}
                  >
                    <View className="flex-row items-center justify-between gap-2">
                      <View className="min-w-0 flex-1 flex-row items-center gap-1.5">
                        <Text className="font-mono text-xs font-t3-medium text-foreground">
                          {parameter.name}
                        </Text>
                        {parameter.source === "default" ? (
                          <View className="rounded border border-border px-1.5 py-0.5">
                            <Text className="text-2xs text-foreground-muted">
                              <T>Default</T>
                            </Text>
                          </View>
                        ) : parameter.source === "empty" ? (
                          <View className="rounded border border-border px-1.5 py-0.5">
                            <Text className="text-2xs text-foreground-muted">
                              <T>Empty</T>
                            </Text>
                          </View>
                        ) : null}
                      </View>
                      {parameter.value.length > 0 ? (
                        <MobileCopyButton
                          value={parameter.value}
                          label={gt`Copy value`}
                          copiedLabel={gt`Copied`}
                        />
                      ) : null}
                    </View>
                    <Text selectable className="text-xs leading-5 text-foreground">
                      {parameter.value.length > 0 ? parameter.value : <T>Empty</T>}
                    </Text>
                  </View>
                ))}
              </View>
            )}
          </View>

          <View className="gap-2">
            <View className="flex-row items-center justify-between gap-2">
              <Text className="font-t3-medium text-xs text-foreground-muted">
                <T>Expanded prompt</T>
              </Text>
              <MobileCopyButton
                value={invocation.expandedPrompt}
                label={gt`Copy expanded prompt`}
                copiedLabel={gt`Copied`}
              />
            </View>
            <View className="rounded-xl border border-border bg-surface-subtle p-3">
              <Text selectable className="text-xs leading-5 text-foreground">
                {invocation.expandedPrompt}
              </Text>
            </View>
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}
