import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { NodeId } from "@t3tools/contracts/baseSchemas";
import { ORCHESTRATION_V2_WS_METHODS } from "@t3tools/contracts/orchestrationV2";
import { createOrchestrationEnvironmentAtoms } from "@t3tools/client-runtime/state/orchestration";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import * as Atom from "effect/reactivity/Atom";

import { connectionAtomRuntime } from "../connection/runtime";
import { environmentShell } from "./shell";
import { environmentThreadDetails } from "./threads";

export const orchestrationEnvironment = createOrchestrationEnvironmentAtoms(connectionAtomRuntime, {
  shellState: environmentShell.stateValueAtom,
  subagentDispatchRefresh: (environmentId, threadId) => {
    const projection = environmentThreadDetails.quietThreadAtom(
      scopeThreadRef(environmentId, threadId),
    );
    let previous: ReadonlySet<NodeId> = new Set();
    let revision = 0;
    return Atom.make((get) => {
      const thread = get(projection);
      if (thread === null) return revision;
      const next = new Set(thread.projection.subagents.map(({ id }) => id));
      // The live window already supplies additions and updates; fetch when it drops a dispatch.
      if (previous.size > 0 && [...previous].some((id) => !next.has(id))) revision += 1;
      previous = next;
      return revision;
    });
  },
});

export const threadTitlesRead = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:orchestration:thread-titles-read",
  tag: ORCHESTRATION_V2_WS_METHODS.getThreadTitles,
});
