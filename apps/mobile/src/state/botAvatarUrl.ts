import { createBotAvatarUrlReader } from "@t3tools/client-runtime/state/bot-avatar-url";

import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "./atom-registry";
import { environmentSession } from "./session";

export const botAvatarUrlReader = createBotAvatarUrlReader({
  runtime: connectionAtomRuntime,
  registry: appAtomRegistry,
  preparedConnectionAtom: environmentSession.preparedConnectionValueAtom,
});
