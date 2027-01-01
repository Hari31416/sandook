import type { AppInfo, Core, SyncStatus } from '@sandook/core';
import { SdkError } from '@sandook/sdk';
import { Button, Input, Label, Switch } from '@sandook/ui';
import { useEffect, useId, useRef, useState } from 'react';
import { errorMessage, formatBytes, formatDateTime, plural } from '../format';
import { readLinkHash } from '../link-url';
import { useSyncStatus } from '../use-sync';
import { ConfirmDialog } from './confirm-dialog';
import { LinkOfferDialog, type OfferState } from './link-offer-dialog';
import { NetworkFields, networkOf, NO_NETWORK, relaysOf, type NetworkText } from './network-fields';

type LinkStatus = SyncStatus['links'][number];
type Received = NonNullable<LinkStatus['received']>;

const SECTION = 'flex flex-col gap-4 rounded-lg border border-border bg-card p-5 sm:p-6';
const REASONS: Record<NonNullable<LinkStatus['reason']>, string> = {
  relays: 'Could not reach any relay. Sandook will try again soon.',
  blocked:
    'The devices found each other but could not connect. Try putting both on the same Wi-Fi, or use a TURN server or a sync file.',
  'update-here': 'The other device has a newer version of Sandook. Reload this page to update.',
  'update-there':
    'The other device has an older version of Sandook. Reload Sandook there to update it.',
  'same-device':
    'These two browsers cannot sync, since one profile is a copy of the other and both have the same device ID.',
  quota:
    'This device is out of storage space. Free up some space, and then turn sync off and on again.',
  error: 'Something went wrong. Sandook will try again soon.',
};

function describeLink(link: LinkStatus): string {
  if (link.reason) return REASONS[link.reason];
  switch (link.state) {
    case 'connecting':
      return 'Connecting';
    case 'comparing':
      return 'Syncing';
    case 'sending':
      return `Syncing, ${plural(link.waiting, 'record')} left to send`;
    case 'up-to-date':
      return 'In sync';
    default:
      return link.lastSynced === undefined
        ? 'Not connected. Open Sandook on the other device.'
        : `Not connected. Last synced ${formatDateTime(link.lastSynced)}.`;
  }
}

/** For example "Notes: 2 added and 1 changed". */
function describeApp(app: Received['apps'][number]): string {
  const counts = (['added', 'changed', 'removed'] as const)
    .filter((kind) => app[kind] > 0)
    .map((kind) => `${app[kind]} ${kind}`);
  const last = counts.pop() ?? '';
  return `${app.name}: ${counts.length > 0 ? `${counts.join(', ')} and ${last}` : last}`;
}

function describeFiles({ waiting, bytes, broken }: SyncStatus['files']): string | undefined {
  const parts = [
    ...(waiting > 0 ? [`${plural(waiting, 'file')} (${formatBytes(bytes)}) still to arrive.`] : []),
    ...(broken > 0 ? [`${plural(broken, 'file')} arrived damaged twice.`] : []),
  ];
  return parts.join(' ') || undefined;
}

export function SyncTab({ core, apps }: { core: Core; apps: AppInfo[] }) {
  const nameId = useId();
  const codeId = useId();
  const { status, error } = useSyncStatus(core);

  const [target] = useState(() => readLinkHash(window.location.hash));
  const [code, setCode] = useState(target?.code ?? '');
  const [network, setNetwork] = useState<NetworkText>({
    ...NO_NETWORK,
    relays: target?.relays.join('\n') ?? '',
  });
  const [name, setName] = useState<string | undefined>(undefined);
  const [offer, setOffer] = useState<OfferState | undefined>(undefined);
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | undefined>(undefined);
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const [changeError, setChangeError] = useState<string | undefined>(undefined);
  const [unlinking, setUnlinking] = useState<LinkStatus | undefined>(undefined);
  const [unlinkBusy, setUnlinkBusy] = useState(false);
  const pairing = useRef<AbortController | undefined>(undefined);

  useEffect(() => {
    // The code stays out of the history.
    if (readLinkHash(window.location.hash)) {
      window.history.replaceState(null, '', window.location.pathname);
    }
    return () => pairing.current?.abort();
  }, []);

  const startPairing = () => {
    pairing.current?.abort();
    const controller = new AbortController();
    pairing.current = controller;
    setNotice(undefined);
    setJoinError(undefined);
    return controller.signal;
  };

  const showCode = async () => {
    const signal = startPairing();
    let refused = false;
    const show = (next: OfferState | undefined) => {
      if (!signal.aborted) setOffer(next);
    };
    try {
      const made = await core.sync.offerLink({
        network: networkOf(network),
        signal,
        confirm: ({ name: other }) =>
          new Promise<boolean>((resolve) =>
            show({
              step: 'confirm',
              name: other,
              answer: (agreed) => {
                refused = !agreed;
                show(agreed ? { step: 'linking' } : undefined);
                resolve(agreed);
              },
            }),
          ),
      });
      setOffer((current) =>
        signal.aborted || current?.step === 'confirm'
          ? current
          : { step: 'code', code: made.code, expiresAt: made.expiresAt, relays: relaysOf(network) },
      );
      const link = await made.done;
      show(undefined);
      setNotice(`Linked with ${link.name}.`);
    } catch (err) {
      if (refused || (err instanceof SdkError && err.code === 'cancelled')) return;
      show({ step: 'failed', error: errorMessage(err, 'Could not link the devices.') });
    }
  };
  const closeOffer = () => {
    if (offer?.step === 'confirm') offer.answer(false);
    else pairing.current?.abort();
    setOffer(undefined);
  };

  const enterCode = async (event: React.FormEvent) => {
    event.preventDefault();
    const signal = startPairing();
    setJoining(true);
    try {
      const link = await core.sync.acceptLink(code, { network: networkOf(network), signal });
      setCode('');
      setNotice(`Linked with ${link.name}.`);
    } catch (err) {
      if (err instanceof SdkError && err.code === 'cancelled') return;
      setJoinError(errorMessage(err, 'Could not link the devices.'));
    } finally {
      setJoining(false);
    }
  };

  const change = async (run: () => Promise<void>) => {
    setChangeError(undefined);
    try {
      await run();
      return true;
    } catch (err) {
      setChangeError(errorMessage(err, 'Could not save this change.'));
      return false;
    }
  };

  if (!status) {
    return error ? (
      <p role="alert" className="text-sm text-destructive">
        {error}
      </p>
    ) : (
      <p className="text-sm text-muted-foreground">Loading sync settings...</p>
    );
  }

  const linked = status.links.length > 0;
  const files = describeFiles(status.files);
  const ownName = name ?? status.device.name;

  return (
    <div className="flex flex-col gap-5">
      {notice ? (
        <p role="status" className="text-sm text-success">
          {notice}
        </p>
      ) : null}
      {changeError ? (
        <p role="alert" className="text-sm text-destructive">
          {changeError}
        </p>
      ) : null}

      {linked ? (
        <section className={SECTION} aria-labelledby="sync-heading">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 id="sync-heading" className="text-lg font-semibold text-foreground">
                Sync
              </h2>
              <p className="text-sm text-muted-foreground">
                Your devices sync when Sandook is open on both of them.
              </p>
            </div>
            <Switch
              aria-labelledby="sync-heading"
              checked={status.enabled}
              onCheckedChange={(enabled) => void change(() => core.sync.setEnabled(enabled))}
            />
          </div>
          <ul className="flex flex-col">
            {status.links.map((link) => (
              <li
                key={link.id}
                className="flex items-center justify-between gap-3 border-t border-border py-3"
              >
                <div className="min-w-0">
                  <p className="truncate font-semibold text-foreground">{link.name}</p>
                  <p
                    className={`text-sm ${link.reason ? 'text-warning' : 'text-muted-foreground'}`}
                  >
                    {status.enabled ? describeLink(link) : 'Sync is off'}
                  </p>
                  {link.received ? (
                    <div className="mt-2 text-sm text-muted-foreground">
                      <p>Received on {formatDateTime(link.received.at)}:</p>
                      <ul>
                        {link.received.apps.map((app) => (
                          <li key={app.app}>{describeApp(app)}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {link.skipped > 0 ? (
                    <p className="text-sm text-warning">
                      Skipped {plural(link.skipped, 'damaged record')}.
                    </p>
                  ) : null}
                </div>
                <Button variant="quiet-destructive" onClick={() => setUnlinking(link)}>
                  Unlink
                </Button>
              </li>
            ))}
          </ul>
          {files ? <p className="text-sm text-muted-foreground">{files}</p> : null}
        </section>
      ) : null}

      {status.paused.length > 0 ? (
        <section className={SECTION} aria-labelledby="paused-heading">
          <div>
            <h2 id="paused-heading" className="text-lg font-semibold text-foreground">
              Not syncing on this device
            </h2>
            <p className="text-sm text-muted-foreground">
              You cleared the data of these apps on this device, so they no longer sync here. If you
              sync an app again, its data will come back from your other devices.
            </p>
          </div>
          <ul className="flex flex-col">
            {status.paused.map((key) => (
              <li
                key={key}
                className="flex items-center justify-between gap-3 border-t border-border py-3"
              >
                <span className="min-w-0 truncate font-semibold text-foreground">
                  {apps.find((app) => app.key === key)?.manifest.name ?? key}
                </span>
                <Button
                  variant="outline"
                  onClick={() => void change(() => core.sync.setPaused(key, false))}
                >
                  Sync again
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className={SECTION} aria-labelledby="link-heading">
        <div className="flex max-w-xl flex-col gap-2 text-sm text-muted-foreground">
          <h2 id="link-heading" className="text-lg font-semibold text-foreground">
            {linked ? 'Link another device' : 'Link a device'}
          </h2>
          <p>Once linked, both devices will have the synced data from each other.</p>
          {linked ? null : (
            <>
              <p>
                Sandook uses public Nostr relays and a STUN server from Cloudflare so that your
                devices can find each other. It does not contact them until you link a device. These
                servers can see your IP address and when you are online, and the relays can also see
                which two devices are linked.
              </p>
              <p>
                Your records and files are encrypted and go directly from one device to the other.
                They do not pass through these servers.
              </p>
            </>
          )}
        </div>
        <div>
          <Button onClick={() => void showCode()} disabled={joining}>
            Show a code
          </Button>
        </div>
        <form
          onSubmit={(event) => void enterCode(event)}
          className="flex max-w-xl flex-col gap-2 border-t border-border pt-4 sm:flex-row sm:items-end"
        >
          <div className="flex flex-1 flex-col gap-1.5">
            <Label htmlFor={codeId}>Code from the other device</Label>
            <Input
              id={codeId}
              className="font-mono"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              value={code}
              disabled={joining}
              onChange={(event) => setCode(event.target.value)}
            />
          </div>
          {joining ? (
            <Button type="button" variant="outline" onClick={() => pairing.current?.abort()}>
              Cancel
            </Button>
          ) : (
            <Button type="submit" variant="outline" disabled={!code.trim()}>
              Link this device
            </Button>
          )}
        </form>
        {joining ? (
          <p role="status" className="text-sm text-muted-foreground">
            Looking for the other device. Please confirm the link there.
          </p>
        ) : null}
        {joinError ? (
          <p role="alert" className="text-sm text-destructive">
            {joinError}
          </p>
        ) : null}
        <NetworkFields value={network} onChange={setNetwork} />
      </section>

      <section className={SECTION}>
        <form
          className="flex max-w-md flex-col gap-2 sm:flex-row sm:items-end"
          onSubmit={(event) => {
            event.preventDefault();
            void change(() => core.sync.setDeviceName(ownName)).then(
              (saved) => saved && setName(undefined),
            );
          }}
        >
          <div className="flex flex-1 flex-col gap-1.5">
            <Label htmlFor={nameId} className="text-lg font-semibold">
              Name of this device
            </Label>
            <Input
              id={nameId}
              maxLength={100}
              value={ownName}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <Button
            type="submit"
            variant="outline"
            disabled={!ownName.trim() || ownName === status.device.name}
          >
            Save name
          </Button>
        </form>
      </section>

      <LinkOfferDialog state={offer} onRetry={() => void showCode()} onClose={closeOffer} />
      <ConfirmDialog
        open={Boolean(unlinking)}
        title={`Unlink ${unlinking?.name ?? ''}`}
        description="These two devices will stop syncing, but both will keep the data they already have. If the other device is not connected now, unlink it there too."
        confirmLabel="Unlink"
        destructive
        busy={unlinkBusy}
        error={changeError}
        onConfirm={() => {
          if (!unlinking) return;
          setUnlinkBusy(true);
          void change(() => core.sync.unlink(unlinking.id)).then((done) => {
            setUnlinkBusy(false);
            if (done) setUnlinking(undefined);
          });
        }}
        onClose={() => setUnlinking(undefined)}
      />
    </div>
  );
}
