import { createBotHomeEnvironmentAtoms } from "@t3tools/client-runtime/state/bot-home";

import { connectionAtomRuntime } from "../connection/runtime.ts";

export const botHomeEnvironment = createBotHomeEnvironmentAtoms(connectionAtomRuntime);
