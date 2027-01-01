import type { PluginOffer } from '@sandook/core';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@sandook/ui';
import { describePermission } from '../format';

export interface OfferContext {
  offer: PluginOffer;
  previousVersion?: string | undefined;
  previousUrl?: string | undefined;
}

export function PluginOfferDialog({
  offerCtx,
  busy,
  error,
  onAccept,
  onDecline,
}: {
  offerCtx: OfferContext | undefined;
  busy: boolean;
  error: string | undefined;
  onAccept: () => void;
  onDecline: () => void;
}) {
  return (
    <Dialog
      open={Boolean(offerCtx)}
      onOpenChange={(open) => (!open && !busy ? onDecline() : undefined)}
    >
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {offerCtx?.offer.kind === 'install'
              ? `Install ${offerCtx.offer.manifest.name}`
              : offerCtx?.offer.kind === 'update'
                ? `Update ${offerCtx.offer.manifest.name}`
                : `Move ${offerCtx?.offer.manifest.name ?? 'plugin'}`}
          </DialogTitle>
          <DialogDescription>
            {offerCtx?.offer.kind === 'move'
              ? 'The plugin will keep its records and file access at the new URL.'
              : offerCtx?.offer.kind === 'update' && offerCtx.previousVersion
                ? `Version ${offerCtx.previousVersion} to ${offerCtx.offer.manifest.version}.`
                : `Version ${offerCtx?.offer.manifest.version ?? ''}.`}
          </DialogDescription>
        </DialogHeader>

        {offerCtx ? (
          <div className="flex flex-col gap-4 text-sm">
            <div className="rounded-md border border-border bg-muted/50 px-3 py-2">
              {offerCtx.previousUrl ? (
                <p className="[overflow-wrap:anywhere] font-mono text-xs text-muted-foreground">
                  From: {offerCtx.previousUrl}
                </p>
              ) : null}
              <p className="[overflow-wrap:anywhere] font-mono text-xs text-foreground">
                {offerCtx.previousUrl ? 'To: ' : 'URL: '}
                {offerCtx.offer.key}
              </p>
            </div>

            {offerCtx.offer.manifest.description ? (
              <p className="text-muted-foreground">{offerCtx.offer.manifest.description}</p>
            ) : null}

            {offerCtx.offer.ignored?.length ? (
              <p className="text-muted-foreground">
                This version of Sandook does not support these parts of the plugin, so it will
                ignore them: {offerCtx.offer.ignored.join(', ')}.
              </p>
            ) : null}

            <div className="flex flex-col gap-2">
              <p className="font-medium text-foreground">
                {offerCtx.offer.kind === 'update' ? 'Permissions after update' : 'Permissions'}
              </p>
              {(offerCtx.offer.manifest.permissions ?? []).length === 0 ? (
                <p className="text-muted-foreground">
                  This plugin does not need any extra permissions. It can only read and write its
                  own data.
                </p>
              ) : (
                <ul className="divide-y divide-border rounded-md border border-border">
                  {(offerCtx.offer.manifest.permissions ?? []).map((permission) => {
                    const info = describePermission(permission);
                    const isAdded = offerCtx.offer.addedPermissions.includes(permission);
                    return (
                      <li key={permission} className="flex flex-col gap-0.5 px-3 py-2.5">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-foreground">{info.title}</span>
                          {isAdded && offerCtx.offer.kind === 'update' ? (
                            <Badge variant="warning">New</Badge>
                          ) : null}
                        </div>
                        <span className="text-xs text-muted-foreground">{info.detail}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {error ? (
              <p
                role="alert"
                className="rounded-md border border-destructive/40 bg-destructive-soft px-3 py-2 text-destructive"
              >
                {error}
              </p>
            ) : null}
          </div>
        ) : null}

        <DialogFooter>
          <Button variant="outline" onClick={onDecline} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={onAccept} disabled={busy}>
            {busy
              ? 'Applying...'
              : offerCtx?.offer.kind === 'install'
                ? 'Install plugin'
                : offerCtx?.offer.kind === 'update'
                  ? 'Approve and update'
                  : 'Approve move'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
