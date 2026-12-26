import { T } from "gt-react";
import { useBrowserAccount } from "../../cloud/browserAuth";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogPopup,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogHeader,
} from "../ui/dialog";

export function BrowserAuthDialog() {
  const account = useBrowserAccount();
  if (!account || (!account.pending && !account.failed)) return null;
  const dismiss = () => void account.run("cancel");
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) dismiss();
      }}
    >
      <DialogPopup className="max-w-sm">
        <DialogHeader>
          <DialogTitle>T3 Connect</DialogTitle>
          <DialogDescription>
            {account.failed ? (
              <T>Could not sign in. Try again.</T>
            ) : (
              <T>Finish sign-in in your browser. Then return to T3 Custom.</T>
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={dismiss}>
            <T>Cancel</T>
          </Button>
          {account.failed && (
            <Button onClick={() => void account.run("login")}>
              <T>Sign in to T3 Connect</T>
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
