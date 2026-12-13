import {
  type ActiveCustomCommandCallHint,
  formatCustomCommandParameterLabel,
} from "@t3tools/client-runtime/state/composer-custom-commands";
import { T, Var } from "gt-react";
import { memo } from "react";

import { cn } from "~/lib/utils";
import { Badge } from "../ui/badge";
import { ComposerBanner } from "./ComposerBanner";

export const ComposerCustomCommandHint = memo(function ComposerCustomCommandHint(props: {
  readonly hint: ActiveCustomCommandCallHint;
}) {
  const { hint } = props;
  const { command, activeParameter, activeParameterIndex, providedParameterNames, warning } = hint;

  return (
    <ComposerBanner.Surface
      data-composer-custom-command-hint="true"
      className="mb-2 flex flex-col gap-1 px-3 py-2 text-xs"
    >
      <div className="flex flex-wrap items-center gap-1 font-mono text-2xs">
        <span className="font-semibold text-foreground">/{command.name}(</span>
        {command.parameters.map((param, index) => {
          const isActive = index === activeParameterIndex;
          const isProvided = providedParameterNames.has(param.name);
          return (
            <span key={param.name} className="inline-flex items-center">
              <span
                data-active-param={isActive ? "true" : undefined}
                className={cn(
                  "rounded px-1 py-0.5 transition-colors",
                  isActive
                    ? "bg-primary/15 font-semibold text-foreground"
                    : isProvided
                      ? "text-foreground/80"
                      : "text-secondary-label",
                )}
              >
                {formatCustomCommandParameterLabel(param)}
              </span>
              {index < command.parameters.length - 1 ? (
                <span className="text-secondary-label">,</span>
              ) : null}
            </span>
          );
        })}
        <span className="font-semibold text-foreground">)</span>
      </div>

      {warning ? (
        <p className="text-destructive text-xs">{warning}</p>
      ) : activeParameter ? (
        <div className="flex flex-wrap items-center gap-1.5 text-secondary-label">
          <span className="font-mono font-medium text-foreground">{activeParameter.name}</span>
          {activeParameter.required && activeParameter.defaultValue.length === 0 ? (
            <Badge variant="outline">
              <T>Required</T>
            </Badge>
          ) : null}
          {activeParameter.description ? <span>{activeParameter.description}</span> : null}
          {activeParameter.defaultValue.length > 0 ? (
            <span className="text-secondary-label/90">
              <T>
                Default: <Var>{activeParameter.defaultValue}</Var>
              </T>
            </span>
          ) : null}
        </div>
      ) : (
        <p className="text-secondary-label">
          <T>Separate arguments with commas, or use name=value.</T>
        </p>
      )}
    </ComposerBanner.Surface>
  );
});
