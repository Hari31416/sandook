import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@sandook/ui';
import { formatDateTime } from '../format';
import { linkUrl } from '../link-url';
import { QrCode } from './qr-code';

export type OfferState =
  | { step: 'code'; code: string; expiresAt: number; relays: string[] }
  | { step: 'confirm'; name: string; answer: (agreed: boolean) => void }
  | { step: 'linking' }
  | { step: 'failed'; error: string };

/** On the device that shows the code. */
export function LinkOfferDialog({
  state,
  onRetry,
  onClose,
}: {
  state: OfferState | undefined;
  onRetry: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog open={Boolean(state)} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="max-w-md">
        {state?.step === 'code' ? (
          <>
            <DialogHeader>
              <DialogTitle>Link a device</DialogTitle>
              <DialogDescription>
                Scan this with the other device, or open Sync settings there and enter the code.
                Keep this open. The code works once, until {formatDateTime(state.expiresAt)}.
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-col items-center gap-3">
              <QrCode text={linkUrl(state)} label="QR code for linking" />
              <p className="select-all font-mono text-lg text-foreground" data-testid="link-code">
                {state.code}
              </p>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                Cancel
              </Button>
            </DialogFooter>
          </>
        ) : state?.step === 'confirm' ? (
          <>
            <DialogHeader>
              <DialogTitle>Link with {state.name || 'an unnamed device'}?</DialogTitle>
              <DialogDescription>
                It entered your code. Once linked, it gets everything that syncs. Refuse if this is
                not your device.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => state.answer(false)}>
                Refuse
              </Button>
              <Button onClick={() => state.answer(true)}>Link</Button>
            </DialogFooter>
          </>
        ) : state?.step === 'linking' ? (
          <DialogHeader>
            <DialogTitle>Linking...</DialogTitle>
            <DialogDescription>Keep both devices open.</DialogDescription>
          </DialogHeader>
        ) : state ? (
          <>
            <DialogHeader>
              <DialogTitle>Not linked</DialogTitle>
              <DialogDescription role="alert">{state.error}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                Close
              </Button>
              <Button onClick={onRetry}>Show a new code</Button>
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
