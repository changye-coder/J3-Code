export function shouldShowBotModeRow(input: {
  readonly scopeKind: string;
  readonly connectedEnvironments: ReadonlyArray<{
    readonly serverConfig?:
      | {
          readonly environment: {
            readonly capabilities: { readonly botMode?: boolean | undefined };
          };
        }
      | null
      | undefined;
  }>;
}): boolean {
  if (input.scopeKind === "project" || input.scopeKind === "checkout") return false;
  if (input.connectedEnvironments.length === 0) return false;
  return input.connectedEnvironments.every(
    (environment) => environment.serverConfig?.environment.capabilities.botMode === true,
  );
}
