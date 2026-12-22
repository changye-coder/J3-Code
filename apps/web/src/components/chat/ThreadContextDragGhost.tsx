import { T } from "gt-react";
import { MessagesSquareIcon } from "lucide-react";
import { createPortal } from "react-dom";

import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";

import { useThreadContextDragGhost } from "./threadContextDrag";

export function ThreadContextDragGhost() {
  const ghost = useThreadContextDragGhost();
  if (ghost === null) return null;
  return createPortal(
    <div
      aria-hidden="true"
      className={cn(
        "pointer-events-none fixed left-0 top-0 z-[100] flex max-w-80 items-center gap-2 rounded-lg border bg-popover px-3 py-2 text-sm shadow-lg transition-colors",
        ghost.overTarget && "border-primary/70 ring-1 ring-primary/40",
      )}
      style={{ transform: `translate(${ghost.x + 12}px, ${ghost.y + 12}px)` }}
    >
      <MessagesSquareIcon
        className={cn(
          "size-4 shrink-0",
          ghost.overTarget ? "text-primary" : "text-secondary-label",
        )}
      />
      <span className="truncate" dir={textDirection(ghost.title)}>
        {ghost.title}
      </span>
      {ghost.count > 1 ? (
        <span className="shrink-0 rounded-full bg-muted px-1.5 text-xs text-secondary-label">
          +{ghost.count - 1}
        </span>
      ) : null}
      {ghost.overTarget ? (
        <span className="shrink-0 rounded-full bg-primary/15 px-1.5 py-0.5 text-2xs font-medium text-primary">
          <T>Reference</T>
        </span>
      ) : null}
    </div>,
    document.body,
  );
}
