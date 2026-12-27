import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { lazy, Suspense, useState } from "react";

import { buildThreadRouteParams } from "../../threadRoutes";
import { Button } from "../ui/button";
import { SettingsRow } from "./settingsLayout";

const LazyAntigravityImportDialog = lazy(() =>
  import("../antigravity/AntigravityImportDialog").then((module) => ({
    default: module.AntigravityImportDialog,
  })),
);

interface AntigravityImportProject {
  readonly id: ProjectId;
  readonly title: string;
  readonly workspaceRoot: string;
  readonly trackedFolders?: ReadonlyArray<{ readonly path: string }> | undefined;
}

export function AntigravitySessionImportSection(props: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly projects: ReadonlyArray<AntigravityImportProject>;
  readonly readOnly: boolean;
}) {
  const gt = useGT();
  const router = useRouter();
  const [dialogOpen, setDialogOpen] = useState(false);

  return (
    <div className="grid gap-3">
      <SettingsRow
        title={gt`Antigravity history`}
        description={gt`Import conversations from Antigravity IDE and CLI into T3 projects.`}
        control={
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={props.readOnly}
            onClick={() => setDialogOpen(true)}
          >
            {gt`Import conversations`}
          </Button>
        }
      />
      {dialogOpen ? (
        <Suspense fallback={null}>
          <LazyAntigravityImportDialog
            open={dialogOpen}
            onOpenChange={setDialogOpen}
            environmentId={props.environmentId}
            projects={props.projects}
            providerInstanceId={props.instanceId}
            onOpenThread={(threadId) => {
              void router.navigate({
                to: "/$environmentId/$threadId",
                params: buildThreadRouteParams(scopeThreadRef(props.environmentId, threadId)),
              });
            }}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
