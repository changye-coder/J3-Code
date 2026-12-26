import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  EnvironmentId,
} from "@t3tools/contracts";
import { Link, useRouter } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { FolderOpenIcon, FolderPlusIcon, LayersIcon } from "lucide-react";
import { lazy, Suspense, useState } from "react";

import { openCommandPalette } from "../../commandPaletteBus";
import { useProjects } from "../../state/entities";
import { useEnvironmentProviders } from "../../state/environments";
import { useEnvironmentScope } from "../../state/session";
import { buildThreadRouteParams } from "../../threadRoutes";
import { PageEmptyState } from "../PageEmptyState";
import { Button } from "../ui/button";
import { ProjectActionsSettings } from "./ProjectActionsSettings";
import { ProjectSettingsPanel } from "./ProjectSettingsPanel";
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
                <SettingsScopeNotice inline target="project" />
              </SettingsSection>
            ) : null}
            <ProjectActionsSettings />
          </div>
        </SettingsPageContainer>
      )}
    </div>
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
