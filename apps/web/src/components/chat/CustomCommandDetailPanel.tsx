import { CheckIcon, CopyIcon, TerminalSquareIcon } from "lucide-react";
import { T, useGT } from "gt-react";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import type { CustomCommandSurface } from "~/rightPanelStore";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";

function SectionCopyButton(props: {
  readonly value: string;
  readonly label: string;
  readonly copiedLabel: string;
}) {
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  return (
    <Button
      type="button"
      size="xs"
      variant="ghost"
      aria-label={isCopied ? props.copiedLabel : props.label}
      onClick={() => copyToClipboard(props.value, undefined)}
    >
      {isCopied ? <CheckIcon /> : <CopyIcon />}
      {isCopied ? props.copiedLabel : props.label}
    </Button>
  );
}

export function CustomCommandDetailPanel(props: { readonly surface: CustomCommandSurface }) {
  const gt = useGT();
  const { surface } = props;

  return (
    <div
      className="flex h-full min-h-0 flex-col bg-background text-foreground"
      data-custom-command-detail-panel="true"
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/70 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <TerminalSquareIcon
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground"
          />
          <h2 className="truncate font-mono text-sm font-medium">/{surface.commandName}</h2>
        </div>
        <Badge variant="secondary">
          <T>Read-only</T>
        </Badge>
      </div>

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4">
        <section className="space-y-1.5" aria-label={gt`Original invocation`}>
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-medium text-muted-foreground">
              <T>Original invocation</T>
            </h3>
            <SectionCopyButton
              value={surface.rawInvocation}
              label={gt`Copy invocation`}
              copiedLabel={gt`Copied`}
            />
          </div>
          <pre
            className="overflow-x-auto whitespace-pre-wrap wrap-break-word rounded-lg border border-border/70 bg-muted/40 px-3 py-2 font-mono text-xs leading-relaxed select-text"
            data-custom-command-raw-invocation="true"
          >
            {surface.rawInvocation}
          </pre>
        </section>

        <section className="space-y-2" aria-label={gt`Parameters`}>
          <h3 className="text-xs font-medium text-muted-foreground">
            <T>Parameters</T>
          </h3>
          {surface.parameters.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              <T>No parameters were used for this command.</T>
            </p>
          ) : (
            <dl
              className="divide-y divide-border/60 rounded-lg border border-border/70 bg-muted/20"
              data-custom-command-parameters="true"
            >
              {surface.parameters.map((parameter) => (
                <div key={parameter.name} className="space-y-1 px-3 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <dt className="flex min-w-0 items-center gap-1.5 font-mono text-xs font-medium">
                      <span className="truncate">{parameter.name}</span>
                      {parameter.source === "default" ? (
                        <Badge variant="outline">
                          <T>Default</T>
                        </Badge>
                      ) : parameter.source === "empty" ? (
                        <Badge variant="outline">
                          <T>Empty</T>
                        </Badge>
                      ) : null}
                    </dt>
                    {parameter.value.length > 0 ? (
                      <SectionCopyButton
                        value={parameter.value}
                        label={gt`Copy value`}
                        copiedLabel={gt`Copied`}
                      />
                    ) : null}
                  </div>
                  <dd className="whitespace-pre-wrap wrap-break-word text-xs leading-relaxed text-foreground/90 select-text">
                    {parameter.value.length > 0 ? (
                      parameter.value
                    ) : (
                      <span className="italic text-muted-foreground">
                        <T>Empty</T>
                      </span>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </section>

        <section className="space-y-1.5" aria-label={gt`Expanded prompt`}>
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-medium text-muted-foreground">
              <T>Expanded prompt</T>
            </h3>
            <SectionCopyButton
              value={surface.expandedPrompt}
              label={gt`Copy expanded prompt`}
              copiedLabel={gt`Copied`}
            />
          </div>
          <pre
            className="whitespace-pre-wrap wrap-break-word rounded-lg border border-border/70 bg-muted/40 px-3 py-2.5 font-sans text-xs leading-relaxed select-text"
            data-custom-command-expanded-prompt="true"
          >
            {surface.expandedPrompt}
          </pre>
        </section>
      </div>
    </div>
  );
}
