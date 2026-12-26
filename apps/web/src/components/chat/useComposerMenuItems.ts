import { projectPanelPath } from "@t3tools/client-runtime/project-entry-path";
import { msg, useGT, useLocale, useMessages } from "gt-react";
import {
  legacyThreadPullRequestKey,
  threadPullRequestKeyOf,
} from "@t3tools/client-runtime/thread-pull-requests";
import {
  matchComposerEnvironmentItems,
  matchComposerProjectItems,
  matchComposerThreadItems,
} from "@t3tools/client-runtime/composerThreadItems";
import {
  composerSearchQuery,
  settleComposerSearch,
} from "@t3tools/client-runtime/composer-editor/trigger-continuation";
import { useAtomValue } from "@effect/atom-react";
import { useEffect, useState } from "react";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { PullRequestListInput } from "@t3tools/contracts/pullRequest";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { ThreadPullRequestLink } from "@t3tools/contracts/threadPullRequest";
import {
  buildComposerMentionUserSignals,
  collectComposerMentionPriorityPaths,
} from "@t3tools/client-runtime/state/composer-file-mentions";
import {
  rankComposerFileEntries,
  scoreComposerFileQuery,
} from "@t3tools/shared/composerFileMentions";
import { isWindowsAbsolutePath } from "@t3tools/shared/path";
import {
  composerPullRequestsFromLinks,
  filterComposerPullRequestMatches,
  withLinkedComposerPullRequestsFirst,
} from "@t3tools/shared/composerPullRequestMatches";
import { matchesPullRequestQuery } from "@t3tools/shared/pullRequestComposerTrigger";

import {
  useComposerFileMentionsStore,
  useWorkspaceComposerFileMentions,
} from "../../composerFileMentionsStore";
import type { ComposerTrigger } from "../../composer-logic";
import type { DraftId } from "../../composerDraftStore";
import { basenameOfPath } from "../../pierre-icons";
import {
  dedupeSlashMenuItems,
  getProviderSkillsForSlashMenu,
  getProviderSlashCommandsForSlashMenu,
  isProviderSkillUserInvocable,
} from "@t3tools/client-runtime/providerSkills";
import {
  BUILTIN_SLASH_COMMAND_ALIASES,
  collectReservedSlashCommandNames,
  compareProviderSlashCommands,
  resolveProviderSlashCommandPresentation,
} from "@t3tools/client-runtime/slash-command-presentation";
import {
  formatCustomCommandParameterLabel,
  selectEffectiveCustomCommands,
} from "@t3tools/client-runtime/state/composer-custom-commands";
import { resolveProviderSkillPresentation } from "@t3tools/client-runtime/skill-presentation";
import {
  composerSkillTargetKey,
  normalizeSkillLocaleKey,
} from "@t3tools/client-runtime/state/composer-skills";
import { useComposerCustomCommandsStore } from "../../composerCustomCommandsStore";
import { useHiddenSkillKeys, useSkillLocalizedOverrides } from "../../composerSkillsStore";
import { searchProviderSkills } from "../../providerSkillSearch";
import { useProjects, useVisibleThreadShells } from "~/state/entities";
import { useEnvironmentIdentities, useEnvironmentMachines } from "~/state/environments";
import { offersLinkedEnvironmentsAtom } from "~/state/peerLinks";
import {
  pullRequestEnvironment,
  usePullRequestList,
  type EnvironmentQueryTarget,
} from "~/state/pullRequests";
import { useEnvironmentQuery } from "~/state/query";
import { useComposerPathSearch, useDebouncedValue, useThreadSearch } from "~/state/queries";
import { rankPullRequestMatches } from "../pullRequest/pullRequestList.logic";
import type { ComposerCommandItem } from "./ComposerCommandMenu";
import { matchComposerModelItems } from "./composerModelMentions";
import type { ModelEsque } from "./providerIconUtils";
import type { ProviderInstanceEntry } from "../../providerInstances";
import {
  searchSlashCommandItems,
  slashCommandItemsForPromptPosition,
} from "./composerSlashCommandSearch";
import { threadOpens } from "~/state/threadOpens";

const COMPOSER_PULL_REQUEST_LIST_LIMIT = 99;
const COMPOSER_PULL_REQUEST_RESULT_LIMIT = 12;
// React Compiler will not cache `items` around inline gt`` calls, which re-rendered every row per keypress.
const MODEL_COMMAND_DESCRIPTION = msg("Switch response model for this thread");
const SECRET_COMMAND_DESCRIPTION = msg("Add a key or password, kept out of chat");
const SIDE_COMMAND_DESCRIPTION = msg("Ask a side question in a new side chat");
const BTW_COMMAND_DESCRIPTION = msg("Same as /side");
const FORK_COMMAND_DESCRIPTION = msg("Fork from the last response");
const CLEAR_COMMAND_DESCRIPTION = msg("Start a fresh session; earlier messages stay visible");
const WRAPPED_COMMAND_DESCRIPTION = msg("Open your J3 Code Wrapped 2026");
const EMPTY_PULL_REQUEST_LIST_TARGETS: ReadonlyArray<EnvironmentQueryTarget<PullRequestListInput>> =
  [];

/** Builds the @, /, $ and # suggestion lists, running the searches each trigger needs. */
export function useComposerMenuItems({
  composerTrigger,
  environmentId,
  linkedEnvironments,
  gitCwd,
  activeThreadId,
  pullRequestProjectId,
  pullRequestRepository,
  threadPullRequests,
  sideChatAvailable,
  sideChatDisabledReason,
  freshSessionAvailable,
  forkAvailable,
  secretAvailable,
  compactSlashCommandAvailable,
  slashCommandAtPromptStart,
  selectedProvider,
  selectedProviderDisplayName,
  selectedProviderSkills,
  selectedProviderSlashCommands,
  showSkillsInSlashMenu,
  workspaceSkillsScanning,
  questionAttachmentTarget,
  modelMentions,
}: {
  readonly composerTrigger: ComposerTrigger | null;
  readonly environmentId: EnvironmentId;
  readonly linkedEnvironments: ReadonlyMap<EnvironmentId, string>;
  readonly gitCwd: string | null;
  readonly activeThreadId: ThreadId | null;
  readonly pullRequestProjectId: ProjectId | null;
  readonly pullRequestRepository: string | null;
  readonly threadPullRequests: ReadonlyArray<ThreadPullRequestLink> | undefined;
  readonly sideChatAvailable: boolean;
  readonly sideChatDisabledReason: string | null;
  readonly freshSessionAvailable: boolean;
  readonly forkAvailable: boolean;
  readonly secretAvailable: boolean;
  readonly compactSlashCommandAvailable: boolean;
  readonly slashCommandAtPromptStart: boolean;
  readonly selectedProvider: ProviderDriverKind;
  readonly selectedProviderDisplayName?: string | null | undefined;
  readonly selectedProviderSkills: ServerProvider["skills"];
  readonly selectedProviderSlashCommands: ServerProvider["slashCommands"];
  readonly showSkillsInSlashMenu: boolean;
  readonly workspaceSkillsScanning: boolean;
  readonly questionAttachmentTarget: DraftId | null;
  readonly modelMentions: {
    readonly instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
    readonly modelOptionsByInstance: ReadonlyMap<ProviderInstanceId, ReadonlyArray<ModelEsque>>;
  };
}) {
  const gt = useGT();
  const locale = useLocale();
  const messages = useMessages();
  const normalizedLocale = normalizeSkillLocaleKey(locale);
  const hiddenSkillKeyList = useHiddenSkillKeys({
    environmentId,
    providerDriver: selectedProvider,
  });
  const hiddenSkillKeys = new Set(hiddenSkillKeyList);
  const localizedSkillOverrides = useSkillLocalizedOverrides();
  const composerTriggerKind = composerTrigger?.kind ?? null;
  const isSlashTrigger = composerTriggerKind === "slash-command";
  const isPathTrigger = composerTriggerKind === "path";
  const customCommandsState = useComposerCustomCommandsStore((state) =>
    isSlashTrigger ? state : null,
  );
  const invocableProviderSkills = selectedProviderSkills.filter(isProviderSkillUserInvocable);
  const skillTargetKeyFor = (skill: ServerProvider["skills"][number]) =>
    composerSkillTargetKey({
      environmentId,
      providerDriver: selectedProvider,
      cwd: gitCwd,
      skill,
    });
  const isSkillHidden = (skill: ServerProvider["skills"][number]) =>
    hiddenSkillKeys.has(skillTargetKeyFor(skill));
  const hiddenSkillCount = invocableProviderSkills.filter(isSkillHidden).length;
  const visibleInvocableSkillCount = invocableProviderSkills.length - hiddenSkillCount;
  const presentSkill = (skill: ServerProvider["skills"][number]) =>
    resolveProviderSkillPresentation(skill, {
      resolve: messages,
      customOverride: localizedSkillOverrides[skillTargetKeyFor(skill)]?.[normalizedLocale] ?? null,
      cwd: gitCwd,
      providerDisplayName: selectedProviderDisplayName,
    });
  // Thread mentions rank by recency as of when the composer mounted.
  const [now] = useState(() => Date.now());
  const pathTriggerQuery =
    composerTrigger?.kind === "path" ? composerSearchQuery(composerTrigger) : "";
  const pullRequestTriggerQuery =
    composerTrigger?.kind === "pull-request" ? composerTrigger.query : "";
  const pullRequestTextQuery =
    composerTriggerKind === "pull-request" &&
    pullRequestTriggerQuery.length > 0 &&
    !/^\d+$/u.test(pullRequestTriggerQuery)
      ? pullRequestTriggerQuery
      : null;
  const debouncedPullRequestTextQuery = useDebouncedValue(pullRequestTextQuery, 180);
  const settledPullRequestTextQuery =
    pullRequestTextQuery === debouncedPullRequestTextQuery ? pullRequestTextQuery : null;
  const environmentThreadShells = useVisibleThreadShells(isPathTrigger);
  const projects = useProjects(isPathTrigger);
  // Mounts older settled threads matching the mention, here and on linked machines, which shells
  // may leave out.
  const { isPending: isThreadSearchPending } = useThreadSearch(
    isPathTrigger ? [environmentId, ...linkedEnvironments.keys()] : [],
    pathTriggerQuery,
    { titlesOnly: true },
  );
  // The user's machines feed `@` machine matches; the catalog summary is cheap and stable.
  const environmentIdentities = useEnvironmentIdentities();
  const environmentMachines = useEnvironmentMachines();
  const offersMachines = useAtomValue(offersLinkedEnvironmentsAtom(environmentId));
  const mentionableEnvironments = environmentIdentities.map((identity) => ({
    ...identity,
    machine: environmentMachines.get(identity.environmentId) ?? ("server" as const),
  }));
  const mentionScope = isPathTrigger && gitCwd !== null ? { environmentId, cwd: gitCwd } : null;
  const workspaceMentionState = useWorkspaceComposerFileMentions(mentionScope);
  const mentionPriorityPaths = collectComposerMentionPriorityPaths(workspaceMentionState);
  const workspaceEntries = useComposerPathSearch(
    {
      environmentId,
      cwd: isPathTrigger ? gitCwd : null,
      query: isPathTrigger ? pathTriggerQuery : null,
      priorityPaths: mentionPriorityPaths,
    },
    messages,
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- prunes persisted pin/recent paths the server confirmed are missing or invalid for this exact scope
  useEffect(() => {
    const missingScope = workspaceEntries.missingPriorityPathsScope;
    if (
      !mentionScope ||
      !missingScope ||
      workspaceEntries.isPending ||
      missingScope.environmentId !== mentionScope.environmentId ||
      missingScope.cwd !== mentionScope.cwd ||
      workspaceEntries.missingPriorityPaths.length === 0
    ) {
      return;
    }
    const requestedSet = new Set(missingScope.requestedPaths);
    const confirmedMissing = workspaceEntries.missingPriorityPaths.filter((entryPath) =>
      requestedSet.has(entryPath),
    );
    if (confirmedMissing.length === 0) return;
    useComposerFileMentionsStore.getState().pruneMissingPaths(mentionScope, confirmedMissing);
  }, [
    mentionScope,
    workspaceEntries.isPending,
    workspaceEntries.missingPriorityPaths,
    workspaceEntries.missingPriorityPathsScope,
  ]);

  const pullRequestListTargets =
    composerTriggerKind !== "pull-request" ||
    pullRequestProjectId === null ||
    (pullRequestTextQuery !== null && settledPullRequestTextQuery === null)
      ? EMPTY_PULL_REQUEST_LIST_TARGETS
      : [
          {
            environmentId,
            input: {
              state: "all" as const,
              projectId: pullRequestProjectId,
              limit: COMPOSER_PULL_REQUEST_LIST_LIMIT,
              ...(settledPullRequestTextQuery === null
                ? {}
                : { query: settledPullRequestTextQuery }),
            },
          },
        ];
  const pullRequestLookup = usePullRequestList(pullRequestListTargets);
  const pullRequestTriggerNumber = (() => {
    if (composerTrigger?.kind !== "pull-request" || composerTrigger.query.length === 0) {
      return null;
    }
    const number = Number(composerTrigger.query);
    return Number.isSafeInteger(number) && number > 0 ? number : null;
  })();
  const debouncedPullRequestNumber = useDebouncedValue(pullRequestTriggerNumber, 180);
  const settledPullRequestNumber =
    pullRequestTriggerNumber === debouncedPullRequestNumber ? pullRequestTriggerNumber : null;
  const recentHasExactPullRequest =
    settledPullRequestNumber !== null &&
    pullRequestLookup.data?.entries.some(
      (entry) =>
        entry.projectId === pullRequestProjectId &&
        entry.repository.trim().toLowerCase() === pullRequestRepository?.trim().toLowerCase() &&
        entry.number === settledPullRequestNumber,
    ) === true;
  const exactPullRequestLookup = useEnvironmentQuery(
    settledPullRequestNumber === null ||
      pullRequestProjectId === null ||
      pullRequestRepository === null ||
      recentHasExactPullRequest
      ? null
      : pullRequestEnvironment.detail({
          environmentId,
          input: {
            projectId: pullRequestProjectId,
            repository: pullRequestRepository,
            number: settledPullRequestNumber,
          },
        }),
  );

  const linkedPullRequests =
    pullRequestProjectId === null
      ? []
      : composerPullRequestsFromLinks(threadPullRequests ?? [], pullRequestProjectId);

  const results = ((): ComposerCommandItem[] => {
    if (!composerTrigger) return [];
    if (composerTrigger.kind === "path") {
      const nonFileItems: ComposerCommandItem[] = [
        ...matchComposerThreadItems(
          {
            shells: environmentThreadShells,
            environmentId,
            linkedEnvironments,
            excludeThreadId: activeThreadId,
            query: pathTriggerQuery,
            now,
            threadOpens,
          },
          messages,
        ),
        // An answer to an agent's question carries thread links, not machines.
        ...(questionAttachmentTarget === null && offersMachines
          ? matchComposerEnvironmentItems(
              {
                environments: mentionableEnvironments,
                linkedEnvironments,
                environmentId,
                query: pathTriggerQuery,
              },
              messages,
            )
          : []),
        ...matchComposerModelItems({
          instanceEntries: modelMentions.instanceEntries,
          modelOptionsByInstance: modelMentions.modelOptionsByInstance,
          query: pathTriggerQuery,
        }),
        ...matchComposerProjectItems({
          projects,
          environmentId,
          query: pathTriggerQuery,
        }).map((item) => ({
          ...item,
          pathKind: "directory" as const,
          searchTarget: { environmentId, cwd: gitCwd, query: pathTriggerQuery.trim() },
        })),
      ];

      const caseInsensitivePaths = gitCwd !== null && isWindowsAbsolutePath(gitCwd);
      const mentionSignals = buildComposerMentionUserSignals(workspaceMentionState);
      const pinnedKeySet = new Set(
        workspaceMentionState.pinned.map((entry) =>
          caseInsensitivePaths ? entry.path.toLowerCase() : entry.path,
        ),
      );
      const rankedWorkspaceEntries = rankComposerFileEntries(workspaceEntries.entries, {
        query: composerTrigger.query,
        signals: mentionSignals,
        nowMs: now,
        caseInsensitivePaths,
      });
      const trimmedPathQuery = composerTrigger.query.trim();
      const isExplicitPathSyntaxQuery =
        trimmedPathQuery.includes("/") ||
        trimmedPathQuery.includes("\\") ||
        trimmedPathQuery.startsWith("./");

      const prioritizedWorkspaceItems: ComposerCommandItem[] = [];
      const secondaryWorkspaceItems: ComposerCommandItem[] = [];
      for (const entry of rankedWorkspaceEntries) {
        const entryKey = caseInsensitivePaths ? entry.path.toLowerCase() : entry.path;
        const item: ComposerCommandItem = {
          id: `path:${entry.kind}:${entry.path}`,
          type: "path" as const,
          path: projectPanelPath(entry.path),
          pathKind: entry.kind,
          searchTarget: workspaceEntries.searchedTarget,
          label: basenameOfPath(entry.path).normalize("NFC"),
          description: entry.path
            .slice(0, Math.max(0, entry.path.lastIndexOf("/")))
            .normalize("NFC"),
          pinnable: gitCwd !== null,
          pinned: pinnedKeySet.has(entryKey),
          isWorkspaceEntry: true,
        };
        const queryScore =
          trimmedPathQuery.length > 0
            ? scoreComposerFileQuery(entry.path, entry.kind, trimmedPathQuery)
            : null;
        if (
          queryScore !== null &&
          (queryScore.tier === 0 || (isExplicitPathSyntaxQuery && queryScore.tier <= 1))
        ) {
          prioritizedWorkspaceItems.push(item);
        } else {
          secondaryWorkspaceItems.push(item);
        }
      }

      return [...prioritizedWorkspaceItems, ...nonFileItems, ...secondaryWorkspaceItems];
    }
    if (composerTrigger.kind === "slash-command") {
      const builtInSlashCommandItems = [
        {
          id: "slash:model",
          type: "slash-command",
          command: "model",
          sourceKind: "builtin",
          aliases: BUILTIN_SLASH_COMMAND_ALIASES.model,
          label: "/model",
          description: messages(MODEL_COMMAND_DESCRIPTION),
        },
        {
          id: "slash:wrapped",
          type: "slash-command",
          command: "wrapped",
          label: "/wrapped",
          description: messages(WRAPPED_COMMAND_DESCRIPTION),
        },
        ...(secretAvailable
          ? ([
              {
                id: "slash:secret",
                type: "slash-command",
                command: "secret",
                label: "/secret",
                description: messages(SECRET_COMMAND_DESCRIPTION),
              },
            ] as const)
          : []),
        ...(sideChatAvailable
          ? ([
              {
                id: "slash:side",
                type: "slash-command",
                command: "side",
                sourceKind: "builtin",
                aliases: BUILTIN_SLASH_COMMAND_ALIASES.side,
                label: "/side",
                description: sideChatDisabledReason ?? messages(SIDE_COMMAND_DESCRIPTION),
              },
              {
                id: "slash:btw",
                type: "slash-command",
                command: "btw",
                sourceKind: "builtin",
                aliases: BUILTIN_SLASH_COMMAND_ALIASES.btw,
                label: "/btw",
                description: sideChatDisabledReason ?? messages(BTW_COMMAND_DESCRIPTION),
              },
            ] as const)
          : []),
        ...(forkAvailable
          ? ([
              {
                id: "slash:fork",
                type: "slash-command",
                command: "fork",
                label: "/fork",
                description: messages(FORK_COMMAND_DESCRIPTION),
              },
            ] as const)
          : []),
        ...(freshSessionAvailable
          ? ([
              {
                id: "slash:clear",
                type: "slash-command",
                command: "clear",
                sourceKind: "builtin",
                aliases: BUILTIN_SLASH_COMMAND_ALIASES.clear,
                label: "/clear",
                description: messages(CLEAR_COMMAND_DESCRIPTION),
              },
            ] as const)
          : []),
      ] satisfies ReadonlyArray<Extract<ComposerCommandItem, { type: "slash-command" }>>;

      const slashMenuSkills = getProviderSkillsForSlashMenu(
        selectedProviderSkills,
        showSkillsInSlashMenu,
      ).filter((skill) => !isSkillHidden(skill));

      const rawProviderSlashCommands = getProviderSlashCommandsForSlashMenu(
        selectedProviderSlashCommands,
        selectedProviderSkills,
        selectedProvider,
        showSkillsInSlashMenu,
      )
        // T3's `/clear` replaces the provider's, which would clear a session T3 still treats as live.
        .filter(
          (command) =>
            (command.name !== "compact" || compactSlashCommandAvailable) &&
            (command.name !== "clear" || !freshSessionAvailable),
        )
        .sort(compareProviderSlashCommands);

      const builtInProviderItems: Array<
        Extract<ComposerCommandItem, { type: "provider-slash-command" }>
      > = [];
      const providerSlashCommandItems: Array<
        Extract<ComposerCommandItem, { type: "provider-slash-command" }>
      > = [];
      for (const command of rawProviderSlashCommands) {
        const presentation = resolveProviderSlashCommandPresentation(command, {
          driver: selectedProvider,
          providerDisplayName: selectedProviderDisplayName,
          resolve: messages,
        });
        const item: Extract<ComposerCommandItem, { type: "provider-slash-command" }> = {
          id: `provider-slash-command:${selectedProvider}:${command.name}`,
          type: "provider-slash-command",
          provider: selectedProvider,
          providerDisplayName: selectedProviderDisplayName ?? selectedProvider,
          sourceKind: presentation.sourceKind,
          aliases: presentation.aliases,
          command,
          label: `/${command.name}`,
          description: presentation.description,
        };
        if (presentation.sourceKind === "builtin") {
          builtInProviderItems.push(item);
        } else {
          providerSlashCommandItems.push(item);
        }
      }

      const reservedSlashNames = collectReservedSlashCommandNames(rawProviderSlashCommands);
      const customWorkspaceScope = gitCwd !== null ? { environmentId, cwd: gitCwd } : null;
      const customCommandItems: Array<Extract<ComposerCommandItem, { type: "custom-command" }>> =
        customCommandsState === null
          ? []
          : selectEffectiveCustomCommands(
              customCommandsState,
              customWorkspaceScope,
              reservedSlashNames,
              messages,
            ).map((command) => ({
              id: `custom-command:${command.scope}:${command.id}`,
              type: "custom-command",
              command,
              sourceKind: command.scope === "project" ? "custom-project" : "custom-personal",
              label: `/${command.name}`,
              parameterHint:
                command.parameters.length > 0
                  ? `(${command.parameters.map(formatCustomCommandParameterLabel).join(", ")})`
                  : undefined,
              description: command.description || gt`Custom prompt command`,
            }));
      const query = composerTrigger.query.trim().toLowerCase();
      const skillItems = slashMenuSkills.map((skill) => {
        const presentation = presentSkill(skill);
        return {
          id: `skill:${selectedProvider}:${skill.name}`,
          type: "skill" as const,
          provider: selectedProvider,
          skill,
          presentation,
          label: `/skill:${skill.name}`,
          description:
            presentation.description || (skill.scope ? gt`${{ scope: skill.scope }} skill` : ""),
        };
      });
      // T3's `/clear` replaces the provider's, which would clear a session T3 still treats as live.
      const visibleProviderSlashCommandItems = providerSlashCommandItems.filter(
        (item) =>
          (item.command.name !== "compact" || compactSlashCommandAvailable) &&
          item.command.name !== "fork" &&
          (item.command.name !== "clear" || !freshSessionAvailable),
      );
      const slashCommandItems = slashCommandItemsForPromptPosition(
        [
          ...builtInSlashCommandItems,
          ...builtInProviderItems,
          ...customCommandItems,
          ...visibleProviderSlashCommandItems,
          ...skillItems,
        ],
        slashCommandAtPromptStart,
      );
      return dedupeSlashMenuItems(searchSlashCommandItems(slashCommandItems, query));
    }
    if (composerTrigger.kind === "skill") {
      const presentationsByName = new Map(
        invocableProviderSkills.map((skill) => [skill.name, presentSkill(skill)]),
      );
      return searchProviderSkills(
        selectedProviderSkills,
        composerTrigger.query,
        Number.POSITIVE_INFINITY,
        {
          isHidden: isSkillHidden,
          getContext: (skill) => {
            const presentation = presentationsByName.get(skill.name);
            return presentation
              ? {
                  localizedTitle: presentation.title,
                  localizedDescription: presentation.description,
                  extraTerms: presentation.searchTerms,
                }
              : undefined;
          },
        },
      ).map((skill) => {
        const presentation = presentationsByName.get(skill.name) ?? presentSkill(skill);
        return {
          id: `skill:${selectedProvider}:${skill.name}`,
          type: "skill" as const,
          provider: selectedProvider,
          skill,
          presentation,
          label: presentation.title,
          description:
            presentation.description ||
            (skill.scope ? gt`${{ scope: skill.scope }} skill` : gt`Run provider skill`),
        };
      });
    }
    if (
      composerTrigger.kind === "pull-request" &&
      pullRequestProjectId !== null &&
      pullRequestRepository !== null
    ) {
      const exactPullRequest =
        exactPullRequestLookup.data?.number === pullRequestTriggerNumber
          ? [
              {
                ...exactPullRequestLookup.data,
                // Only the host: the URL's full repository path would not match the project's selector.
                host: legacyThreadPullRequestKey(exactPullRequestLookup.data).host,
              },
            ]
          : [];
      const matches = /^\d*$/u.test(composerTrigger.query)
        ? filterComposerPullRequestMatches({
            keyOf: threadPullRequestKeyOf,
            entries: [...exactPullRequest, ...(pullRequestLookup.data?.entries ?? [])],
            linked: linkedPullRequests,
            projectId: pullRequestProjectId,
            repository: pullRequestRepository,
            query: composerTrigger.query,
            limit: COMPOSER_PULL_REQUEST_RESULT_LIMIT,
          })
        : withLinkedComposerPullRequestsFirst({
            keyOf: threadPullRequestKeyOf,
            matches: rankPullRequestMatches(
              (pullRequestLookup.data?.entries ?? []).filter((entry) => {
                if (
                  entry.projectId !== pullRequestProjectId ||
                  entry.repository.trim().toLowerCase() !==
                    pullRequestRepository.trim().toLowerCase()
                ) {
                  return false;
                }
                const provider = pullRequestLookup.data?.providers.find(
                  (candidate) => candidate.host === entry.host,
                );
                return (
                  provider?.searchesOnHost === true ||
                  matchesPullRequestQuery(entry, composerTrigger.query)
                );
              }),
              composerTrigger.query,
            ),
            linked: linkedPullRequests,
            query: composerTrigger.query,
            limit: COMPOSER_PULL_REQUEST_RESULT_LIMIT,
          });
      return matches.map((pullRequest) => ({
        id: `pull-request:${pullRequest.projectId}:${threadPullRequestKeyOf(pullRequest)}`,
        type: "pull-request",
        pullRequest: {
          number: pullRequest.number,
          title: pullRequest.title,
          url: pullRequest.url,
          headBranch: pullRequest.headBranch,
          baseBranch: pullRequest.baseBranch,
          state: pullRequest.state,
          isDraft: pullRequest.isDraft,
        },
        label: `#${pullRequest.number}`,
        description:
          pullRequest.repository.trim().toLowerCase() === pullRequestRepository.trim().toLowerCase()
            ? pullRequest.title
            : `${pullRequest.repository} · ${pullRequest.title}`,
      }));
    }
    return [];
  })();
  const { items, trigger: settledTrigger } = settleComposerSearch({
    trigger: composerTrigger,
    results,
    isPending: workspaceEntries.isPending || isThreadSearchPending,
  });
  const isLoading =
    (composerTriggerKind === "path" && workspaceEntries.isPending) ||
    ((composerTriggerKind === "skill" || composerTriggerKind === "slash-command") &&
      workspaceSkillsScanning) ||
    (composerTriggerKind === "pull-request" &&
      pullRequestProjectId !== null &&
      pullRequestRepository !== null &&
      (pullRequestLookup.isPending ||
        pullRequestTextQuery !== debouncedPullRequestTextQuery ||
        pullRequestTriggerNumber !== debouncedPullRequestNumber ||
        exactPullRequestLookup.isPending));
  const emptyState = (() => {
    if (composerTriggerKind === "skill") {
      if (visibleInvocableSkillCount === 0 && hiddenSkillCount > 0) {
        return gt`All skills are hidden. Open Manage skills to restore them or create a new skill.`;
      }
      if (composerTrigger?.query.trim()) {
        return gt`No matching skills. Try another name, $id, or open Manage skills.`;
      }
      return gt`No skills found for this workspace yet. Create or import one in Manage skills.`;
    }
    if (composerTriggerKind === "pull-request") {
      if (pullRequestProjectId === null || pullRequestRepository === null) {
        return gt`Pull requests are not available for this project.`;
      }
      if (
        pullRequestLookup.error !== null ||
        pullRequestLookup.data?.errors.some((error) => error.projectId === pullRequestProjectId)
      ) {
        return gt`Pull requests could not be read for this project.`;
      }
      return composerTrigger?.query
        ? gt`No pull request matches ${{ query: composerTrigger.query }}.`
        : gt`No pull requests found in this repository.`;
    }
    return composerTriggerKind === "path"
      ? gt`No matching files or folders.`
      : gt`No matching command. Search by English command name, or create a custom command.`;
  })();

  return { items, settledTrigger, isLoading, emptyState, hiddenSkillCount };
}
