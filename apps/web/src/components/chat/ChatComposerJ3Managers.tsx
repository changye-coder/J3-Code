import { collectReservedSlashCommandNames } from "@t3tools/client-runtime/slash-command-presentation";
import {
  type CustomCommand,
  detectActiveCustomCommandCall,
  selectEffectiveCustomCommands,
} from "@t3tools/client-runtime/state/composer-custom-commands";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider, ServerProviderSkill } from "@t3tools/contracts/server";
import type { MessageResolver } from "~/i18n/messages";
import { lazy, Suspense, useState } from "react";

import { useComposerCustomCommandsStore } from "../../composerCustomCommandsStore";
import { expandCollapsedComposerCursor } from "../../composer-logic";
import { useStableCallback } from "../../hooks/useStableCallback";
import type { CustomCommandManagerMode } from "./CustomCommandManagerDialog";
import type { SkillManagerTab } from "./SkillManagerDialog";

const LazySkillManagerDialog = lazy(() =>
  import("./SkillManagerDialog").then((module) => ({
    default: module.SkillManagerDialog,
  })),
);
const LazyCustomCommandManagerDialog = lazy(() =>
  import("./CustomCommandManagerDialog").then((module) => ({
    default: module.CustomCommandManagerDialog,
  })),
);

export interface SkillManagerDialogState {
  readonly open: boolean;
  readonly hasOpened: boolean;
  readonly tab: SkillManagerTab;
}

export interface CustomCommandManagerDialogState {
  readonly open: boolean;
  readonly hasOpened: boolean;
  readonly mode: CustomCommandManagerMode;
}

export function useChatComposerJ3Managers(input: {
  readonly environmentId: EnvironmentId;
  readonly gitCwd: string | null;
  readonly selectedProviderSlashCommands: ServerProvider["slashCommands"];
  readonly isLiteralPendingAnswer: boolean;
  readonly hasActivePendingProgress: boolean;
  readonly prompt: string;
  readonly composerCursor: number;
  readonly resolve: MessageResolver;
}) {
  const [skillManagerState, setSkillManagerState] = useState<SkillManagerDialogState>({
    open: false,
    hasOpened: false,
    tab: "list",
  });
  const [customCommandManagerState, setCustomCommandManagerState] =
    useState<CustomCommandManagerDialogState>({
      open: false,
      hasOpened: false,
      mode: "list",
    });
  const customCommandsState = useComposerCustomCommandsStore();
  const canHaveActiveCall =
    !input.isLiteralPendingAnswer &&
    !input.hasActivePendingProgress &&
    input.prompt.includes("/") &&
    (input.prompt.includes("(") || input.prompt.includes("\uff08"));
  const activeCustomCommandCall = canHaveActiveCall
    ? (() => {
        const reservedSlashCommandNames = collectReservedSlashCommandNames(
          input.selectedProviderSlashCommands,
        );
        const effectiveCustomCommands = selectEffectiveCustomCommands(
          customCommandsState,
          input.gitCwd !== null ? { environmentId: input.environmentId, cwd: input.gitCwd } : null,
          reservedSlashCommandNames,
        );
        return detectActiveCustomCommandCall({
          text: input.prompt,
          cursor: expandCollapsedComposerCursor(input.prompt, input.composerCursor),
          commands: effectiveCustomCommands,
          reservedNames: reservedSlashCommandNames,
          resolve: input.resolve,
        });
      })()
    : null;

  const onOpenSkillManager = useStableCallback((initialTab: SkillManagerTab = "list") => {
    setSkillManagerState({ open: true, hasOpened: true, tab: initialTab });
  });
  const onOpenCustomCommandManager = useStableCallback(
    (initialMode: CustomCommandManagerMode = "list") => {
      setCustomCommandManagerState({ open: true, hasOpened: true, mode: initialMode });
    },
  );
  const onSkillManagerOpenChange = useStableCallback((open: boolean) => {
    setSkillManagerState((current) =>
      current.open === open ? current : { ...current, open, hasOpened: current.hasOpened || open },
    );
  });
  const onCustomCommandManagerOpenChange = useStableCallback((open: boolean) => {
    setCustomCommandManagerState((current) =>
      current.open === open ? current : { ...current, open, hasOpened: current.hasOpened || open },
    );
  });

  return {
    skillManagerState,
    customCommandManagerState,
    activeCustomCommandCall,
    onOpenSkillManager,
    onOpenCustomCommandManager,
    onSkillManagerOpenChange,
    onCustomCommandManagerOpenChange,
  };
}

export function ChatComposerJ3Dialogs(props: {
  readonly skillManagerState: SkillManagerDialogState;
  readonly customCommandManagerState: CustomCommandManagerDialogState;
  readonly environmentId: EnvironmentId;
  readonly selectedProvider: ProviderDriverKind;
  readonly selectedProviderInstanceId?: ProviderInstanceId | undefined;
  readonly selectedProviderDisplayName: string;
  readonly gitCwd: string | null;
  readonly projectName?: string | undefined;
  readonly selectedProviderSkills: ServerProvider["skills"];
  readonly selectedProviderSlashCommands: ServerProvider["slashCommands"];
  readonly onSkillManagerOpenChange: (open: boolean) => void;
  readonly onCustomCommandManagerOpenChange: (open: boolean) => void;
  readonly onInsertManagedSkill: (skill: ServerProviderSkill) => void;
  readonly onViewManagedSkillInstructions?: ((skillPath: string) => void) | undefined;
  readonly onInsertManagedCustomCommand: (command: CustomCommand) => void;
}) {
  return (
    <>
      {props.skillManagerState.open ? (
        <Suspense fallback={null}>
          <LazySkillManagerDialog
            open={props.skillManagerState.open}
            initialTab={props.skillManagerState.tab}
            environmentId={props.environmentId}
            providerDriver={props.selectedProvider}
            providerInstanceId={props.selectedProviderInstanceId}
            providerDisplayName={props.selectedProviderDisplayName}
            cwd={props.gitCwd}
            skills={props.selectedProviderSkills}
            onOpenChange={props.onSkillManagerOpenChange}
            onInsertSkill={props.onInsertManagedSkill}
            onViewInstructions={props.onViewManagedSkillInstructions}
          />
        </Suspense>
      ) : null}
      {props.customCommandManagerState.open ? (
        <Suspense fallback={null}>
          <LazyCustomCommandManagerDialog
            open={props.customCommandManagerState.open}
            initialMode={props.customCommandManagerState.mode}
            environmentId={props.environmentId}
            cwd={props.gitCwd}
            projectName={props.projectName}
            providerSlashCommands={props.selectedProviderSlashCommands}
            onOpenChange={props.onCustomCommandManagerOpenChange}
            onInsertCommand={props.onInsertManagedCustomCommand}
          />
        </Suspense>
      ) : null}
    </>
  );
}
