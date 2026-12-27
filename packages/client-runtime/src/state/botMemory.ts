import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createAtomCommandScheduler, createEnvironmentRpcCommand } from "./runtime.ts";

export function createBotMemoryEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const profileScheduler = createAtomCommandScheduler();
  const projectScheduler = createAtomCommandScheduler();
  return {
    getProfileContent: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bot:get-profile-content",
      tag: WS_METHODS.botGetProfileContent,
    }),
    getProjectMemory: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bot:get-project-memory",
      tag: WS_METHODS.botGetProjectMemory,
    }),
    updateProfileContent: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bot:update-profile-content",
      tag: WS_METHODS.botUpdateProfileContent,
      scheduler: profileScheduler,
      concurrency: {
        mode: "serial",
        key: ({ environmentId, input }) => `${environmentId}:${input.botId}`,
      },
    }),
    updateProjectMemory: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bot:update-project-memory",
      tag: WS_METHODS.botUpdateProjectMemory,
      scheduler: projectScheduler,
      concurrency: {
        mode: "serial",
        key: ({ environmentId, input }) => `${environmentId}:${input.projectId}`,
      },
    }),
  };
}
