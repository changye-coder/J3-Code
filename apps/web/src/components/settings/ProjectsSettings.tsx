import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { lazy, Suspense, useState } from "react";
import { useProjects } from "../../state/entities";
import { useEnvironmentProviders } from "../../state/environments";
import { buildThreadRouteParams } from "../../threadRoutes";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { Link, useRouter } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { FolderOpenIcon, FolderPlusIcon, LayersIcon, Trash2Icon } from "lucide-react";

import { openCommandPalette } from "../../commandPaletteBus";
import { useRemoveProjectMembers } from "../../hooks/useRemoveProjectMembers";
import { useEnvironmentsWithScope, useEnvironmentScope } from "../../state/session";
import { PageEmptyState } from "../PageEmptyState";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { ProjectActionsSettings } from "./ProjectActionsSettings";
import { ProjectSettingsPanel } from "./ProjectSettingsPanel";
import { scopeProjectSettingsGroup } from "./ProjectSettingsPanel.logic";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingsScopeNotice } from "./SettingsScopeNotice";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import {
  ALL_ENVIRONMENTS_VALUE,
  projectScopeMenuGroups,
  selectEnvironmentAxis,
} from "./settingsScopeAxis";
import { textDirection } from "~/textDirection";

const LazyAntigravityImportDialog = lazy(() =>
  import("../antigravity/AntigravityImportDialog").then((module) => ({
    default: module.AntigravityImportDialog,
  })),
);

export function ProjectsSettings() {
  const gt = useGT();
  const { search: value, scope, selectScope, groups } = useSettingsScope();
  const unavailable =
    scope.kind === "unavailable" ? (
      <SettingsPageContainer>
        <div className="flex flex-col items-start gap-3">
          <p className="text-sm text-muted-foreground">{scope.message}</p>
          {value.machine || value.checkout ? (
            <Button
              variant="outline"
              size="xs"
              onClick={() => selectScope(selectEnvironmentAxis(value, ALL_ENVIRONMENTS_VALUE))}
            >
              <LayersIcon />
              <T>Show all environments</T>
            </Button>
          ) : null}
        </div>
        <ImportProjectsSection />
      </SettingsPageContainer>
    ) : null;
  // Keep the panel mounted so it can follow members when regrouping changes the project key.
  const projectScope =
    scope.kind === "project" ||
    scope.kind === "checkout" ||
    (scope.kind === "unavailable" &&
      (scope.reason === "project-missing" || scope.reason === "checkout-missing"));
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {value.project && projectScope ? (
        <ProjectSettingsPanel
          projectKey={value.project}
          environmentId={value.machine ? EnvironmentId.make(value.machine) : null}
          checkoutKey={value.checkout ?? null}
          unavailable={unavailable}
        />
      ) : unavailable ? (
        unavailable
      ) : (
        <SettingsPageContainer className="min-h-full">
          <div className="flex flex-1 flex-col justify-center gap-4">
            <PageEmptyState
              icon={<FolderOpenIcon />}
              title={gt`Choose a project`}
              description={gt`Choose a project to manage its name, icon, checkouts and actions.`}
            >
              <Button
                size="sm"
                variant="outline"
                onClick={() => openCommandPalette({ open: "add-project" })}
              >
                <FolderPlusIcon />
                <T>Add project</T>
              </Button>
            </PageEmptyState>
            <ImportProjectsSection />
            {projectScopeMenuGroups(groups, value).length > 0 ? (
              <SettingsSection title={gt`Your projects`} variant="plain">
                <ProjectList />
              </SettingsSection>
            ) : null}
            <ProjectActionsSettings />
          </div>
        </SettingsPageContainer>
      )}
    </div>
  );
}

function ProjectList() {
  const gt = useGT();
  const { search, groups } = useSettingsScope();
  const removeProjectMembers = useRemoveProjectMembers();
  const editableIds = useEnvironmentsWithScope(
    groups.flatMap((group) => group.memberProjects),
    AuthOrchestrationOperateScope,
  );
  return (
    <SettingsScopeNotice
      inline
      target="project"
      renderProjectAction={(group) => {
        const members = group.memberProjects.filter(
          (member) => search.machine === undefined || member.environmentId === search.machine,
        );
        if (!members.every((member) => editableIds.has(member.environmentId))) return null;
        const scopedGroup = scopeProjectSettingsGroup(group, members);
        return (
          <SharedTooltipTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost-destructive"
                aria-label={gt`Remove ${{ name: scopedGroup.displayName }}`}
                onClick={() =>
                  void removeProjectMembers(members, scopedGroup, group.memberProjects)
                }
              />
            }
            label={
              members.length < group.memberProjects.length
                ? gt`Remove checkout`
                : gt`Remove project`
            }
          >
            <Trash2Icon />
          </SharedTooltipTrigger>
        );
      }}
    />
  );
}

/** Environment-wide, so it follows each page state's own content. */
function ImportProjectsSection() {
  const gt = useGT();
  const router = useRouter();
  const projects = useProjects();
  const providersByEnv = useEnvironmentProviders();
  const [antigravityDialogOpen, setAntigravityDialogOpen] = useState(false);
  const { environment, scope } = useSettingsScope();
  const canReadAntigravity = useEnvironmentScope(
    environment?.environmentId ?? null,
    AuthOrchestrationReadScope,
  );
  const canOperateAntigravity = useEnvironmentScope(
    environment?.environmentId ?? null,
    AuthOrchestrationOperateScope,
  );
  if (!environment) return null;
  const hasAntigravityProvider =
    providersByEnv
      .get(environment.environmentId)
      ?.some((provider) => provider.driver === "antigravity") ?? false;
  const canImportAntigravity =
    hasAntigravityProvider && canReadAntigravity && canOperateAntigravity;
  const environmentProjects = projects
    .filter((project) => project.environmentId === environment.environmentId)
    .map((project) => ({
      id: project.id,
      title: project.title,
      workspaceRoot: project.workspaceRoot,
      trackedFolders: project.trackedFolders,
    }));
  const title = gt`Import projects and their threads`;
  return (
    <SettingsSection title={title} hideTitle>
      <SettingsRow
        title={title}
        description={<span dir={textDirection(environment.label)}>{environment.label}</span>}
        control={
          <div className="flex flex-wrap items-center gap-2">
            {canImportAntigravity ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setAntigravityDialogOpen(true)}
              >
                <T>Import Antigravity</T>
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="outline"
              render={<Link to="/welcome" hash={`projects:${environment.environmentId}`} />}
            >
              <T context="verb, opens a page">Open</T>
            </Button>
          </div>
        }
      />
      {antigravityDialogOpen ? (
        <Suspense fallback={null}>
          <LazyAntigravityImportDialog
            open={antigravityDialogOpen}
            onOpenChange={setAntigravityDialogOpen}
            environmentId={environment.environmentId}
            projects={environmentProjects}
            initialProjectId={
              scope.kind === "project"
                ? scope.group.memberProjects.find(
                    (member) => member.environmentId === environment.environmentId,
                  )?.id
                : undefined
            }
            onOpenThread={(threadId) => {
              void router.navigate({
                to: "/$environmentId/$threadId",
                params: buildThreadRouteParams(scopeThreadRef(environment.environmentId, threadId)),
              });
            }}
          />
        </Suspense>
      ) : null}
    </SettingsSection>
  );
}
