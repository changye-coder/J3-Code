import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createAtomCommandScheduler, createEnvironmentRpcCommand } from "./runtime.ts";

export function createBotHomeEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const openScheduler = createAtomCommandScheduler();
  const resetScheduler = createAtomCommandScheduler();
  return {
    openHomeThread: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bot:open-home-thread",
      tag: WS_METHODS.botOpenHomeThread,
      scheduler: openScheduler,
      concurrency: {
        mode: "serial",
        key: ({ environmentId, input }) => `${environmentId}:${input.botId}`,
      },
    }),
    resetHomeThread: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bot:reset-home-thread",
      tag: WS_METHODS.botResetHomeThread,
      scheduler: resetScheduler,
      // Header and sidebar callers share one in-flight reset per Bot; a stale second click joins
      // the first instead of resetting the fresh replacement again.
      concurrency: {
        mode: "singleFlight",
        key: ({ environmentId, input }) => `${environmentId}:${input.botId}`,
      },
    }),
  };
}
