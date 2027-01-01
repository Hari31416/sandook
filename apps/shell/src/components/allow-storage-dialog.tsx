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
            {appName} has used {formatBytes(usedBytes)}, which is the storage limit for a plugin. Do
            you want to let it store more data on this device?
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => onDecision(false)}>
            Do not allow
          </Button>
          <Button onClick={() => onDecision(true)}>Allow more storage</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
