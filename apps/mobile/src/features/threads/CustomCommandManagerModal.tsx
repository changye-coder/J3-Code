import {
  collectReservedSlashCommandNames,
  getSlashCommandSourceCopy,
} from "@t3tools/client-runtime/slash-command-presentation";
import {
  type CustomCommand,
  type CustomCommandParameter,
  type CustomCommandScopeKind,
  type CustomCommandWorkspaceScope,
  formatCustomCommandSignature,
  normalizeCustomCommandName,
  reorderCustomCommandParameters,
  selectPersonalCustomCommands,
  selectWorkspaceCustomCommands,
  syncCustomCommandParameters,
  validateCustomCommandDraft,
} from "@t3tools/client-runtime/state/composer-custom-commands";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerProviderSlashCommand } from "@t3tools/contracts/server";
import { msg, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Modal, Pressable, ScrollView, Switch, TextInput, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { cn } from "../../lib/cn";
import {
  deleteMobileCustomCommand,
  upsertMobileCustomCommand,
  useMobileCustomCommandsState,
} from "../../state/composer-custom-commands";

export type MobileCustomCommandManagerMode = "list" | "create";

export function CustomCommandManagerModal(props: {
  readonly visible: boolean;
  readonly initialMode: MobileCustomCommandManagerMode;
  readonly environmentId: EnvironmentId;
  readonly cwd: string | null;
  readonly providerSlashCommands: ReadonlyArray<ServerProviderSlashCommand>;
  readonly onClose: () => void;
  readonly onInsertCommand?: ((command: CustomCommand) => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const state = useMobileCustomCommandsState();
  const workspaceScope: CustomCommandWorkspaceScope | null = props.cwd
    ? { environmentId: props.environmentId, cwd: props.cwd }
    : null;

  const [previousVisible, setPreviousVisible] = useState(props.visible);
  const [view, setView] = useState<"list" | "form">(
    props.initialMode === "create" ? "form" : "list",
  );
  const [editingId, setEditingId] = useState<string | null>(null);
  const [scope, setScope] = useState<CustomCommandScopeKind>("personal");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [template, setTemplate] = useState("");
  const [parameters, setParameters] = useState<ReadonlyArray<CustomCommandParameter>>([]);
  const [rememberedParams, setRememberedParams] = useState<
    Readonly<Record<string, CustomCommandParameter>>
  >({});
  const [showValidation, setShowValidation] = useState(false);

  const resetForm = (nextScope: CustomCommandScopeKind = "personal") => {
    setEditingId(null);
    setScope(nextScope);
    setName("");
    setDescription("");
    setTemplate("");
    setParameters([]);
    setRememberedParams({});
    setShowValidation(false);
  };

  if (props.visible !== previousVisible) {
    setPreviousVisible(props.visible);
    if (props.visible) {
      if (props.initialMode === "create") {
        resetForm("personal");
        setView("form");
      } else {
        setView("list");
      }
    }
  }

  const personalCommands = selectPersonalCustomCommands(state);
  const projectCommands = selectWorkspaceCustomCommands(state, workspaceScope);
  const providerCommandNames = new Set(
    props.providerSlashCommands.map((cmd) => cmd.name.trim().toLowerCase()).filter(Boolean),
  );
  const reservedNames = collectReservedSlashCommandNames(props.providerSlashCommands);
  const allCommands = [
    ...[...projectCommands].sort((a, b) => a.name.localeCompare(b.name)),
    ...[...personalCommands].sort((a, b) => a.name.localeCompare(b.name)),
  ];

  const handleTemplateChange = (nextTemplate: string) => {
    setTemplate(nextTemplate);
    const merged = new Map<string, CustomCommandParameter>(Object.entries(rememberedParams));
    for (const param of parameters) merged.set(param.name, param);
    setRememberedParams(Object.fromEntries(merged));
    setParameters(syncCustomCommandParameters(nextTemplate, parameters, merged));
  };

  const updateParameter = (
    paramName: string,
    patch: Partial<Pick<CustomCommandParameter, "description" | "defaultValue" | "required">>,
  ) => {
    const next = parameters.map((param) =>
      param.name === paramName ? { ...param, ...patch } : param,
    );
    setParameters(next);
    const updated = next.find((param) => param.name === paramName);
    if (updated) {
      setRememberedParams((current) => ({ ...current, [updated.name]: updated }));
    }
  };

  const openEdit = (command: CustomCommand) => {
    setEditingId(command.id);
    setScope(command.scope);
    setName(command.name);
    setDescription(command.description);
    setTemplate(command.template);
    const synced = syncCustomCommandParameters(command.template, command.parameters);
    setParameters(synced);
    setRememberedParams(Object.fromEntries(synced.map((param) => [param.name, param])));
    setShowValidation(false);
    setView("form");
  };

  const validation = validateCustomCommandDraft({
    rawName: name,
    template,
    scope,
    editingId,
    state,
    workspaceScope,
    providerCommandNames,
    resolve: m,
  });

  const handleSave = () => {
    setShowValidation(true);
    if (!validation.ok) return;
    upsertMobileCustomCommand(workspaceScope, {
      id: editingId ?? undefined,
      name: validation.normalizedName,
      description,
      template,
      parameters,
      scope,
    });
    setView("list");
  };

  const confirmDelete = (command: CustomCommand) => {
    Dialog.confirm({
      title: m(msg`Delete /${{ name: command.name }}?`),
      message: m(msg("This removes the custom command from your local configuration.")),
      confirmText: m(msg("Delete")),
      destructive: true,
      onConfirm: () => {
        deleteMobileCustomCommand(workspaceScope, command.id, command.scope);
      },
    });
  };

  const projectBadge = getSlashCommandSourceCopy("custom-project", m).badge;
  const personalBadge = getSlashCommandSourceCopy("custom-personal", m).badge;

  return (
    <Modal
      visible={props.visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={props.onClose}
    >
      <View className="flex-1 bg-screen px-4 pt-4 pb-6">
        <View className="mb-3 flex-row items-center justify-between">
          <Text className="text-lg font-t3-semibold text-foreground">
            {view === "list"
              ? m(msg("Custom commands"))
              : editingId
                ? m(msg("Edit custom command"))
                : m(msg("New custom command"))}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={view === "form" ? () => setView("list") : props.onClose}
            className="px-2 py-1"
          >
            <Text className="text-sm font-t3-medium text-foreground-muted">
              {view === "form" ? m(msg("Back")) : m(msg("Close"))}
            </Text>
          </Pressable>
        </View>

        {view === "list" ? (
          <ScrollView className="flex-1" keyboardShouldPersistTaps="handled">
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                resetForm("personal");
                setView("form");
              }}
              className="mb-3 items-center rounded-xl bg-foreground px-4 py-2.5"
            >
              <Text className="text-sm font-t3-semibold text-screen">{m(msg("New command"))}</Text>
            </Pressable>

            {allCommands.length === 0 ? (
              <View className="rounded-xl border border-border p-4">
                <Text className="text-sm font-t3-medium text-foreground">
                  {m(msg("No custom commands yet"))}
                </Text>
                <Text className="mt-1 text-xs text-foreground-muted">
                  {m(
                    msg(
                      "Create reusable prompt shortcuts like /review or /progress with optional parameters.",
                    ),
                  )}
                </Text>
              </View>
            ) : (
              allCommands.map((command) => {
                const conflicts = reservedNames.has(command.name.toLowerCase());
                return (
                  <View
                    key={command.id}
                    className="mb-2.5 rounded-xl border border-border bg-surface p-3"
                  >
                    <View className="flex-row items-center justify-between gap-2">
                      <Text className="flex-1 text-sm font-t3-semibold text-foreground">
                        {formatCustomCommandSignature(command)}
                      </Text>
                      <Text className="text-2xs font-t3-medium text-foreground-muted">
                        {command.scope === "project" ? projectBadge : personalBadge}
                      </Text>
                    </View>
                    {command.description ? (
                      <Text className="mt-1 text-xs text-foreground-muted">
                        {command.description}
                      </Text>
                    ) : null}
                    {conflicts ? (
                      <Text className="mt-1 text-xs text-danger">
                        {m(msg("Conflicts with native command"))}
                      </Text>
                    ) : null}
                    <View className="mt-2.5 flex-row items-center gap-3">
                      {props.onInsertCommand && !conflicts ? (
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => {
                            props.onInsertCommand?.(command);
                            props.onClose();
                          }}
                        >
                          <Text className="text-xs font-t3-semibold text-foreground">
                            {m(msg("Insert"))}
                          </Text>
                        </Pressable>
                      ) : null}
                      <Pressable accessibilityRole="button" onPress={() => openEdit(command)}>
                        <Text className="text-xs font-t3-medium text-foreground-muted">
                          {m(msg("Edit"))}
                        </Text>
                      </Pressable>
                      <Pressable accessibilityRole="button" onPress={() => confirmDelete(command)}>
                        <Text className="text-xs font-t3-medium text-danger">
                          {m(msg("Delete"))}
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                );
              })
            )}
          </ScrollView>
        ) : (
          <ScrollView className="flex-1" keyboardShouldPersistTaps="handled">
            <Text className="mb-1 text-xs font-t3-medium text-foreground-muted">
              {m(msg("Command name (English)"))}
            </Text>
            <TextInput
              value={name}
              onChangeText={setName}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="review"
              className="mb-2 rounded-lg border border-border px-3 py-2 text-sm text-foreground"
            />
            {showValidation && validation.nameError ? (
              <Text className="mb-2 text-xs text-danger">{validation.nameError}</Text>
            ) : null}

            <Text className="mb-1 text-xs font-t3-medium text-foreground-muted">
              {m(msg("Scope"))}
            </Text>
            <View className="mb-3 flex-row gap-2">
              <Pressable
                accessibilityRole="button"
                onPress={() => setScope("personal")}
                className={cn(
                  "rounded-lg border px-3 py-1.5",
                  scope === "personal" ? "border-foreground bg-surface" : "border-border",
                )}
              >
                <Text className="text-xs font-t3-medium text-foreground">
                  {m(msg("All projects"))}
                </Text>
              </Pressable>
              {workspaceScope ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setScope("project")}
                  className={cn(
                    "rounded-lg border px-3 py-1.5",
                    scope === "project" ? "border-foreground bg-surface" : "border-border",
                  )}
                >
                  <Text className="text-xs font-t3-medium text-foreground">
                    {m(msg("Current project"))}
                  </Text>
                </Pressable>
              ) : null}
            </View>

            <Text className="mb-1 text-xs font-t3-medium text-foreground-muted">
              {m(msg("Description"))}
            </Text>
            <TextInput
              value={description}
              onChangeText={setDescription}
              placeholder={gt`Short summary shown in the / menu (optional)`}
              className="mb-3 rounded-lg border border-border px-3 py-2 text-sm text-foreground"
            />

            <Text className="mb-1 text-xs font-t3-medium text-foreground-muted">
              {m(msg("Prompt template"))}
            </Text>
            <TextInput
              value={template}
              onChangeText={handleTemplateChange}
              multiline
              textAlignVertical="top"
              placeholder={gt`Write the prompt to expand on send, using {{parameter}} for reusable inputs`}
              className="mb-2 min-h-[96px] rounded-lg border border-border px-3 py-2 text-sm text-foreground"
            />
            {showValidation && validation.templateError ? (
              <Text className="mb-2 text-xs text-danger">{validation.templateError}</Text>
            ) : null}

            {parameters.length > 0 ? (
              <View className="mb-3">
                <Text className="mb-1.5 text-xs font-t3-medium text-foreground-muted">
                  {formatCustomCommandSignature({
                    name: normalizeCustomCommandName(name) || "command",
                    parameters,
                  })}
                </Text>
                {parameters.map((param, index) => (
                  <View
                    key={param.name}
                    className="mb-2 rounded-lg border border-border bg-surface p-2.5"
                  >
                    <View className="mb-2 flex-row items-center justify-between">
                      <Text className="text-xs font-t3-semibold text-foreground">
                        {`#${index + 1} {{${param.name}}}`}
                      </Text>
                      <View className="flex-row items-center gap-2">
                        <Pressable
                          disabled={index === 0}
                          onPress={() =>
                            setParameters(
                              reorderCustomCommandParameters(parameters, index, index - 1),
                            )
                          }
                        >
                          <Text className="text-xs text-foreground-muted">{m(msg("Up"))}</Text>
                        </Pressable>
                        <Pressable
                          disabled={index === parameters.length - 1}
                          onPress={() =>
                            setParameters(
                              reorderCustomCommandParameters(parameters, index, index + 1),
                            )
                          }
                        >
                          <Text className="text-xs text-foreground-muted">{m(msg("Down"))}</Text>
                        </Pressable>
                        <Switch
                          value={param.required}
                          onValueChange={(value) =>
                            updateParameter(param.name, { required: value })
                          }
                        />
                      </View>
                    </View>
                    <TextInput
                      value={param.description}
                      onChangeText={(value) => updateParameter(param.name, { description: value })}
                      placeholder={gt`Parameter description (optional)`}
                      className="mb-1.5 rounded border border-border px-2.5 py-1.5 text-xs text-foreground"
                    />
                    <TextInput
                      value={param.defaultValue}
                      onChangeText={(value) => updateParameter(param.name, { defaultValue: value })}
                      placeholder={gt`Default value (optional)`}
                      className="rounded border border-border px-2.5 py-1.5 text-xs text-foreground"
                    />
                  </View>
                ))}
              </View>
            ) : null}

            <Pressable
              accessibilityRole="button"
              onPress={handleSave}
              className="mt-2 items-center rounded-xl bg-foreground px-4 py-3"
            >
              <Text className="text-sm font-t3-semibold text-screen">
                {editingId ? m(msg("Save changes")) : m(msg("Create command"))}
              </Text>
            </Pressable>
          </ScrollView>
        )}
      </View>
    </Modal>
  );
}
