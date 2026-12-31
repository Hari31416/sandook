import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from '@sandook/ui';
import { Download } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { formatBytes, formatMimeLabel } from '../format';
import { triggerBrowserDownload } from '../shell-hooks';

export function SaveFileDialog({
  id,
  initialName,
  data,
  onDone,
}: {
  id: string;
  initialName: string;
  data: Blob;
  onDone: () => void;
}) {
  const inputId = useId();
  const [name, setName] = useState(initialName);

  useEffect(() => {
    setName(initialName);
  }, [id, initialName]);

  const handleSave = () => {
    triggerBrowserDownload(name, data);
    onDone();
  };

  return (
    <Dialog open onOpenChange={(open) => (!open ? onDone() : undefined)}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Save file</DialogTitle>
          <DialogDescription>Save a copy outside Sandook on this device.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={inputId}>File name</Label>
            <Input id={inputId} value={name} onChange={(event) => setName(event.target.value)} />
          </div>
          <p className="text-xs text-muted-foreground tabular-nums">
            {formatMimeLabel(data.type)} · {formatBytes(data.size)}
          </p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <Button onClick={handleSave} disabled={!name.trim()}>
            <Download className="h-4 w-4" aria-hidden="true" />
            Save file
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
