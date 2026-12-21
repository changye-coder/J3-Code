import { T } from "gt-react";

import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";

export function BotHomeResetDialog(props: {
  readonly open: boolean;
  readonly botName: string | null;
  readonly pending: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onConfirm: () => void;
}) {
  return (
    <AlertDialog open={props.open} onOpenChange={props.onOpenChange}>
      <AlertDialogPopup data-testid="bot-home-reset-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>
            <T>Reset conversation?</T>
          </AlertDialogTitle>
          {props.botName ? (
            <p
              data-testid="bot-home-reset-target"
              className="text-xs font-medium text-muted-foreground"
            >
              {props.botName}
            </p>
          ) : null}
          <AlertDialogDescription>
            <T>
              Active and queued work in this Home Chat will be stopped, and its conversation history
              will be archived and cleared. This Bot's SOUL and memory are kept.
            </T>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" disabled={props.pending} />}>
            <T>Cancel</T>
          </AlertDialogClose>
          <Button
            variant="destructive"
            data-testid="bot-home-reset-confirm"
            disabled={props.pending}
            onClick={props.onConfirm}
          >
            <T>Reset conversation</T>
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
