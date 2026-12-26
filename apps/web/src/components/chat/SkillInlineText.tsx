import {
  collectComposerModelMentions,
  type ComposerModelMentionOccurrence,
} from "@t3tools/client-runtime/composer-model-mentions";
import {
  providerSkillHasFile,
  type ProviderMentionSkill,
} from "@t3tools/client-runtime/providerSkills";
import {
  getSkillSourceCopy,
  isVirtualSkillPath,
  resolveProviderSkillPresentation,
} from "@t3tools/client-runtime/skill-presentation";
import {
  composerSkillTargetKey,
  normalizeSkillLocaleKey,
} from "@t3tools/client-runtime/state/composer-skills";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { T, useGT, useLocale, useMessages, Var } from "gt-react";
import { Children, cloneElement, isValidElement, type ReactNode } from "react";
import { hasInlineSkillCandidate, matchInlineSkills } from "@t3tools/shared/inlineSkills";

import { useSkillLocalizedOverrides } from "~/composerSkillsStore";
import { useRightPanelStore } from "~/rightPanelStore";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { readThreadShell } from "~/state/entities";
import { serverEnvironment } from "~/state/server";
import { SKILL_CHIP_ICON_SVG } from "../composerInlineChip";
import { ContextChipPopover } from "../contextChipParts";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { PopoverClose } from "../ui/popover";
import { ModelMentionChip } from "./ModelMentionChip";

export function resolveThreadProviderDriver(
  threadRef: ScopedThreadRef | null | undefined,
  environmentId: EnvironmentId | null,
): ProviderDriverKind | undefined {
  if (!threadRef || !environmentId) return undefined;
  const instanceId = readThreadShell(threadRef)?.modelSelection.instanceId;
  if (!instanceId) return undefined;
  const providers = appAtomRegistry.get(
    serverEnvironment.configValueAtom(environmentId),
  )?.providers;
  return providers?.find((provider) => provider.instanceId === instanceId)?.driver;
}

interface InlineSkillMatch {
  readonly start: number;
  readonly end: number;
  readonly skill: ProviderMentionSkill;
  readonly rawText: string;
}

function mergeInlineChips(
  text: string,
  chips: ReadonlyArray<{ readonly start: number; readonly end: number; readonly node: ReactNode }>,
): ReactNode {
  const nodes: ReactNode[] = [];
  let cursor = 0;
  for (const chip of chips.toSorted((left, right) => left.start - right.start)) {
    if (chip.start < cursor) continue;
    if (chip.start > cursor) {
      nodes.push(text.slice(cursor, chip.start));
    }
    nodes.push(chip.node);
    cursor = chip.end;
  }
  if (cursor < text.length) {
    nodes.push(text.slice(cursor));
  }
  return <>{nodes}</>;
}

function SkillInlineText(props: {
  text: string;
  skillMatches: ReadonlyArray<InlineSkillMatch>;
  modelMentions: ReadonlyArray<ComposerModelMentionOccurrence>;
  threadRef: ScopedThreadRef | undefined;
  environmentId: EnvironmentId | null;
  cwd?: string | undefined;
}) {
  const locale = useLocale();
  const messages = useMessages();
  const overrides = useSkillLocalizedOverrides();
  const normalizedLocale = normalizeSkillLocaleKey(locale);
  const providerDriver = resolveThreadProviderDriver(props.threadRef, props.environmentId);
  const chips: Array<{ start: number; end: number; node: ReactNode }> = [];
  for (const { start, end, skill, rawText } of props.skillMatches) {
    const resolvedSkill = { ...skill, path: skill.path ?? "", enabled: true };
    const targetKey =
      props.environmentId && providerDriver && skill.path !== undefined
        ? composerSkillTargetKey({
            environmentId: props.environmentId,
            providerDriver,
            cwd: props.cwd ?? null,
            skill: resolvedSkill,
          })
        : null;
    const presentation = resolveProviderSkillPresentation(resolvedSkill, {
      resolve: messages,
      cwd: props.cwd,
      customOverride: targetKey ? (overrides[targetKey]?.[normalizedLocale] ?? null) : null,
    });
    const sourceCopy = getSkillSourceCopy(presentation.origin.sourceKind, messages);
    chips.push({
      start,
      end,
      node: (
        <SkillChipPopover
          key={`${start}:${skill.name}`}
          label={presentation.title}
          rawName={skill.name}
          description={presentation.description || skillPopoverDescription(skill)}
          sourceLabel={sourceCopy.skillBadge}
          sourceExplanation={sourceCopy.explanation}
          pluginName={presentation.origin.pluginName}
          path={presentation.origin.isVirtualPath ? null : skill.path}
          copyMarkdown={rawText}
          onViewInstructions={skillInstructionsOpener(props.threadRef, skill)}
        />
      ),
    });
  }
  for (const mention of props.modelMentions) {
    chips.push({
      start: mention.start,
      end: mention.end,
      node: (
        <ModelMentionChip
          key={`${mention.start}:model`}
          environmentId={props.environmentId}
          instanceId={mention.instanceId}
          model={mention.model}
          source={mention.source}
        />
      ),
    });
  }
  return mergeInlineChips(props.text, chips);
}

function renderInlineTextNode(
  text: string,
  skills: ReadonlyArray<ProviderMentionSkill>,
  threadRef: ScopedThreadRef | undefined,
  environmentId: EnvironmentId | null,
  cwd?: string | undefined,
): ReactNode {
  const mayHaveSkill = hasInlineSkillCandidate(text, skills);
  const mayHaveModelMention = text.includes("model:");
  if (!mayHaveSkill && !mayHaveModelMention) {
    return text;
  }
  const skillMatches = mayHaveSkill ? [...matchInlineSkills(text, skills)] : [];
  const modelMentions = mayHaveModelMention ? collectComposerModelMentions(text) : [];
  if (skillMatches.length === 0 && modelMentions.length === 0) {
    return text;
  }
  if (skillMatches.length === 0) {
    return mergeInlineChips(
      text,
      modelMentions.map((mention) => ({
        start: mention.start,
        end: mention.end,
        node: (
          <ModelMentionChip
            key={`${mention.start}:model`}
            environmentId={environmentId}
            instanceId={mention.instanceId}
            model={mention.model}
            source={mention.source}
          />
        ),
      })),
    );
  }
  return (
    <SkillInlineText
      text={text}
      skillMatches={skillMatches}
      modelMentions={modelMentions}
      threadRef={threadRef}
      environmentId={environmentId}
      cwd={cwd}
    />
  );
}

export function renderSkillInlineMarkdownChildren(
  children: ReactNode,
  skills: ReadonlyArray<ProviderMentionSkill>,
  threadRef: ScopedThreadRef | undefined,
  environmentId: EnvironmentId | null,
  cwd?: string | undefined,
): ReactNode {
  if (typeof children === "string") {
    return renderInlineTextNode(children, skills, threadRef, environmentId, cwd);
  }
  return Children.map(children, (child) => {
    if (typeof child === "string") {
      return renderInlineTextNode(child, skills, threadRef, environmentId, cwd);
    }
    if (!isValidElement<{ children?: ReactNode; node?: { tagName?: string } }>(child)) {
      return child;
    }
    // Custom markdown components replace intrinsic types; check their hast tags.
    const markdownTagName = typeof child.type === "string" ? child.type : child.props.node?.tagName;
    if (markdownTagName === "code" || markdownTagName === "a") {
      return child;
    }
    if (!("children" in child.props)) {
      return child;
    }
    return cloneElement(
      child,
      undefined,
      renderSkillInlineMarkdownChildren(
        child.props.children,
        skills,
        threadRef,
        environmentId,
        cwd,
      ),
    );
  });
}

export function skillPopoverDescription(
  skill: Pick<ProviderMentionSkill, "description" | "shortDescription">,
) {
  return skill.description?.trim() || skill.shortDescription?.trim() || null;
}

export function skillInstructionsOpener(
  threadRef: ScopedThreadRef | null | undefined,
  skill: Pick<ProviderMentionSkill, "path"> | undefined,
) {
  const path = skill?.path;
  if (!threadRef || !path || isVirtualSkillPath(path) || !providerSkillHasFile({ path })) {
    return undefined;
  }
  return () => useRightPanelStore.getState().openFile(threadRef, path);
}

export function SkillChipPopover(props: {
  label: string;
  rawName?: string | null | undefined;
  description: string | null | undefined;
  sourceLabel?: string | null | undefined;
  sourceExplanation?: string | null | undefined;
  pluginName?: string | null | undefined;
  path?: string | null | undefined;
  copyMarkdown?: string | undefined;
  onViewInstructions: (() => void) | undefined;
}) {
  const gt = useGT();
  return (
    <ContextChipPopover
      kind="skill"
      icon={<SkillChipIcon />}
      label={props.label}
      accessibleLabel={gt`Skill ${{ label: props.label }}`}
      copyMarkdown={props.copyMarkdown}
    >
      <div className="max-w-80 space-y-2.5 p-2 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-medium">{props.label}</p>
          {props.sourceLabel ? <Badge variant="secondary">{props.sourceLabel}</Badge> : null}
        </div>
        <p className="text-xs leading-relaxed">
          {props.description || gt`No description is available for this skill.`}
        </p>
        {props.rawName || props.sourceExplanation || props.pluginName || props.path ? (
          <div className="space-y-1 border-t border-border/60 pt-2 text-secondary-label text-xs">
            {props.rawName ? <p className="font-mono text-2xs">${props.rawName}</p> : null}
            {props.sourceExplanation ? <p>{props.sourceExplanation}</p> : null}
            {props.pluginName ? (
              <p>
                <T>
                  Plugin: <Var>{props.pluginName}</Var>
                </T>
              </p>
            ) : null}
            {props.path ? (
              <p className="break-all font-mono text-2xs opacity-80">{props.path}</p>
            ) : null}
          </div>
        ) : null}
        {props.onViewInstructions ? (
          <PopoverClose
            render={<Button variant="outline" size="sm" />}
            onClick={props.onViewInstructions}
          >
            <T>View instructions</T>
          </PopoverClose>
        ) : null}
      </div>
    </ContextChipPopover>
  );
}

export function SkillChipIcon() {
  return (
    <span
      aria-hidden="true"
      className="contents"
      dangerouslySetInnerHTML={{ __html: SKILL_CHIP_ICON_SVG }}
    />
  );
}
