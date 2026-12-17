import { createBotMemoryEnvironmentAtoms } from "@t3tools/client-runtime/state/bot-memory";

import { connectionAtomRuntime } from "../connection/runtime";

export const botMemoryEnvironment = createBotMemoryEnvironmentAtoms(connectionAtomRuntime);
