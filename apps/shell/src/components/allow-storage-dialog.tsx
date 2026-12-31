import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@sandook/ui';
import { formatBytes } from '../format';

export function AllowMoreStorageDialog({
  appName,
  usedBytes,
  onDecision,
}: {
  appName: string;
  usedBytes: number;
  onDecision: (allow: boolean) => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => (!open ? onDecision(false) : undefined)}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Storage limit reached</DialogTitle>
          <DialogDescription>
            {appName} has used {formatBytes(usedBytes)}, reaching the plugin storage limit. Allow it
            to keep writing data on this device?
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => onDecision(false)}>
            Stop writes
          </Button>
          <Button onClick={() => onDecision(true)}>Allow more storage</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
