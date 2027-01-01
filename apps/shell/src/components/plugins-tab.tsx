import type { AppInfo, Core, StorageUsage, StoredFile } from '@sandook/core';
import { Badge, Button, Input, Label, Switch } from '@sandook/ui';
import { useCallback, useEffect, useId, useState } from 'react';
import { describePermission, errorMessage } from '../format';
import { useSyncs } from '../use-sync';
import { AppIcon } from './brand-mark';
import { PluginMoveDialog } from './plugin-move-dialog';
import { PluginOfferDialog, type OfferContext } from './plugin-offer-dialog';
import { PluginRemoveDialog } from './plugin-remove-dialog';

export function PluginsTab({
  core,
  apps,
  initialUrl = '',
  onDataChanged,
}: {
  core: Core;
  apps: AppInfo[];
  /** Filled in for the user to check. */
  initialUrl?: string;
  onDataChanged: () => void;
}) {
  const switchId = useId();
  const installUrlId = useId();

  const [installAllowed, setInstallAllowed] = useState(false);
  const [toggleBusy, setToggleBusy] = useState(false);
  const [toggleError, setToggleError] = useState<string | undefined>(undefined);

  const [installUrl, setInstallUrl] = useState(initialUrl);
  const [installBusy, setInstallBusy] = useState(false);
  const [installError, setInstallError] = useState<string | undefined>(undefined);

  const [offerCtx, setOfferCtx] = useState<OfferContext | undefined>(undefined);
  const [offerBusy, setOfferBusy] = useState(false);
  const [offerError, setOfferError] = useState<string | undefined>(undefined);

  const [pluginNotice, setPluginNotice] = useState<string | undefined>(undefined);
  const [actionBusyKey, setActionBusyKey] = useState<string | undefined>(undefined);

  const [moveTarget, setMoveTarget] = useState<AppInfo | undefined>(undefined);
  const [moveUrl, setMoveUrl] = useState('');
  const [moveBusy, setMoveBusy] = useState(false);
  const [moveError, setMoveError] = useState<string | undefined>(undefined);

  const [removeTarget, setRemoveTarget] = useState<AppInfo | undefined>(undefined);
  const [removeBusy, setRemoveBusy] = useState(false);
  const [removeError, setRemoveError] = useState<string | undefined>(undefined);
  const [usage, setUsage] = useState<StorageUsage | undefined>(undefined);
  const [files, setFiles] = useState<StoredFile[]>([]);

  const loadAllowed = useCallback(async () => {
    try {
      setInstallAllowed(await core.plugins.installAllowed());
    } catch {
      // Errors surface on user actions.
    }
  }, [core]);

  useEffect(() => {
    void loadAllowed();
    return core.watch((topic) => {
      if (topic === 'apps') void loadAllowed();
    });
  }, [core, loadAllowed]);

  // Load record and file counts only when the remove dialog opens.
  useEffect(() => {
    if (!removeTarget) return;
    let active = true;
    Promise.all([core.storage.usage(), core.files.list()])
      .then(([nextUsage, nextFiles]) => {
        if (!active) return;
        setUsage(nextUsage);
        setFiles(nextFiles);
      })
      .catch(() => {
        // Counts default to 0 if unavailable.
      });
    return () => {
      active = false;
    };
  }, [core, removeTarget]);

  const plugins = apps.filter((app) => app.source === 'plugin');

  const handleToggle = async (checked: boolean) => {
    setToggleBusy(true);
    setToggleError(undefined);
    setPluginNotice(undefined);
    try {
      await core.plugins.setInstallAllowed(checked);
      setInstallAllowed(checked);
    } catch (err) {
      setToggleError(errorMessage(err, 'Could not change the developer setting.'));
    } finally {
      setToggleBusy(false);
    }
  };

  const handleOfferInstall = async (event: React.FormEvent) => {
    event.preventDefault();
    setInstallError(undefined);
    setPluginNotice(undefined);
    const url = installUrl.trim();
    if (!url) {
      setInstallError('Enter a manifest URL.');
      return;
    }
    setInstallBusy(true);
    try {
      const offer = await core.plugins.offerInstall(url);
      setOfferError(undefined);
      setOfferCtx({ offer });
    } catch (err) {
      setInstallError(errorMessage(err, 'Could not load that plugin manifest.'));
    } finally {
      setInstallBusy(false);
    }
  };

  const handleOfferUpdate = async (plugin: AppInfo) => {
    setActionBusyKey(plugin.key);
    setPluginNotice(undefined);
    setOfferError(undefined);
    try {
      const offer = await core.plugins.offerUpdate(plugin.key);
      if (!offer) {
        setPluginNotice(`${plugin.manifest.name} is up to date.`);
        return;
      }
      setOfferCtx({ offer, previousVersion: plugin.manifest.version });
    } catch (err) {
      setPluginNotice(errorMessage(err, 'Could not check for updates.'));
    } finally {
      setActionBusyKey(undefined);
    }
  };

  const handleOfferMove = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!moveTarget) return;
    setMoveError(undefined);
    const url = moveUrl.trim();
    if (!url) {
      setMoveError('Enter the new manifest URL.');
      return;
    }
    setMoveBusy(true);
    try {
      const offer = await core.plugins.offerMove(moveTarget.key, url);
      const previousUrl = moveTarget.key;
      setMoveTarget(undefined);
      setMoveUrl('');
      setOfferError(undefined);
      setOfferCtx({ offer, previousUrl });
    } catch (err) {
      setMoveError(errorMessage(err, 'Could not prepare the move.'));
    } finally {
      setMoveBusy(false);
    }
  };

  const handleAcceptOffer = async () => {
    if (!offerCtx) return;
    setOfferBusy(true);
    setOfferError(undefined);
    try {
      await core.plugins.accept(offerCtx.offer.id);
      const doneName = offerCtx.offer.manifest.name;
      const doneKind = offerCtx.offer.kind;
      setOfferCtx(undefined);
      setInstallUrl('');
      setPluginNotice(
        doneKind === 'install'
          ? `Installed ${doneName}.`
          : doneKind === 'update'
            ? `Updated ${doneName}.`
            : `Moved ${doneName} along with its data.`,
      );
      onDataChanged();
    } catch (err) {
      setOfferError(errorMessage(err, 'Could not apply this change.'));
    } finally {
      setOfferBusy(false);
    }
  };

  const handleDeclineOffer = async () => {
    if (!offerCtx) return;
    const id = offerCtx.offer.id;
    setOfferCtx(undefined);
    setOfferError(undefined);
    try {
      await core.plugins.decline(id);
    } catch {
      // Offer already closed in the UI.
    }
  };

  const handleRemove = async (deleteData: boolean, everywhere: boolean) => {
    if (!removeTarget) return;
    setRemoveBusy(true);
    setRemoveError(undefined);
    try {
      await core.plugins.remove(removeTarget.key, { deleteData, everywhere });
      setPluginNotice(
        deleteData
          ? `Removed ${removeTarget.manifest.name} and deleted its data.`
          : `Removed ${removeTarget.manifest.name}. Its data stays on this device.`,
      );
      setRemoveTarget(undefined);
      onDataChanged();
    } catch (err) {
      setRemoveError(errorMessage(err, 'Could not remove this plugin.'));
    } finally {
      setRemoveBusy(false);
    }
  };

  const removeRecords = removeTarget
    ? (usage?.apps.find((a) => a.app === removeTarget.key)?.records ?? 0)
    : 0;
  const removeFileCount = removeTarget
    ? files.filter((f) => f.apps.includes(removeTarget.key)).length
    : 0;

  return (
    <div className="flex flex-col gap-5">
      <section className="flex flex-col gap-3">
        <div className="flex items-start justify-between gap-4 rounded-lg border border-border bg-card p-5 sm:p-6">
          <div className="flex flex-col gap-1">
            <Label htmlFor={switchId} className="text-lg font-semibold leading-snug">
              Allow installing plugins
            </Label>
            <p className="max-w-xl text-sm leading-relaxed text-muted-foreground">
              Plugins are apps made by other people, and they run from a URL. Sandook isolates them
              and checks their permissions, and they can only contact the websites you approve. But
              this isolation has not been tested on every browser yet, so only install plugins you
              trust. If you turn this off, the plugins you already have will keep running.
            </p>
          </div>
          <Switch
            id={switchId}
            checked={installAllowed}
            disabled={toggleBusy}
            onCheckedChange={(checked) => void handleToggle(checked)}
          />
        </div>
        {toggleError ? (
          <p role="alert" className="text-sm text-destructive">
            {toggleError}
          </p>
        ) : null}
      </section>

      {installAllowed ? (
        <section
          className="flex flex-col gap-3 rounded-lg border border-border bg-card p-5 sm:p-6"
          aria-labelledby="install-plugin-heading"
        >
          <h2 id="install-plugin-heading" className="text-lg font-semibold text-foreground">
            Install from URL
          </h2>

          <form
            onSubmit={(event) => void handleOfferInstall(event)}
            className="flex flex-col gap-2 sm:flex-row sm:items-end"
          >
            <div className="flex flex-1 flex-col gap-1.5">
              <Label htmlFor={installUrlId}>Manifest URL</Label>
              <Input
                id={installUrlId}
                type="url"
                placeholder="https://example.com/plugin/manifest.json"
                value={installUrl}
                disabled={installBusy}
                onChange={(event) => setInstallUrl(event.target.value)}
              />
            </div>
            <Button type="submit" disabled={installBusy}>
              {installBusy ? 'Checking...' : 'Check plugin'}
            </Button>
          </form>

          {installError ? (
            <p role="alert" className="text-sm text-destructive">
              {installError}
            </p>
          ) : null}
        </section>
      ) : null}

      {pluginNotice ? (
        <p role="status" className="text-sm text-muted-foreground">
          {pluginNotice}
        </p>
      ) : null}

      <section
        className="flex flex-col gap-3 rounded-lg border border-border bg-card p-5 sm:p-6"
        aria-labelledby="installed-plugins-heading"
      >
        <h2 id="installed-plugins-heading" className="text-lg font-semibold text-foreground">
          Installed plugins
        </h2>

        {plugins.length === 0 ? (
          <p className="py-2 text-sm text-muted-foreground">No external plugins installed.</p>
        ) : (
          <ul className="flex flex-col">
            {plugins.map((plugin) => {
              const permissions = [
                ...(plugin.manifest.permissions ?? []).map((p) => describePermission(p).title),
                ...(plugin.manifest.network ?? []).map(({ host }) => `Contact ${host}`),
              ];
              const busy = actionBusyKey === plugin.key;
              return (
                <li key={plugin.key} className="flex flex-col gap-3 border-t border-border py-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <AppIcon app={plugin} size="md" />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-foreground">
                          {plugin.manifest.name}
                        </span>
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {plugin.manifest.version}
                        </span>
                        {plugin.state.status !== 'ready' ? (
                          <Badge
                            variant={
                              plugin.state.status === 'failed'
                                ? 'danger'
                                : plugin.state.status === 'migrating'
                                  ? 'accent'
                                  : 'warning'
                            }
                          >
                            {plugin.state.status === 'unsupported'
                              ? 'Unsupported'
                              : plugin.state.status === 'failed'
                                ? 'Failed'
                                : 'Migrating'}
                          </Badge>
                        ) : null}
                      </div>
                      <p className="mt-0.5 [overflow-wrap:anywhere] font-mono text-xs text-muted-foreground">
                        {plugin.key}
                      </p>
                      {plugin.manifest.description ? (
                        <p className="mt-1 text-sm text-muted-foreground">
                          {plugin.manifest.description}
                        </p>
                      ) : null}
                      <p className="mt-1 [overflow-wrap:anywhere] text-xs text-muted-foreground">
                        Permissions:{' '}
                        {permissions.length > 0 ? permissions.join(', ') : 'Own data only'}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {installAllowed ? (
                      <>
                        <Button
                          variant="outline"
                          disabled={busy}
                          onClick={() => void handleOfferUpdate(plugin)}
                        >
                          {busy ? 'Checking...' : 'Check for update'}
                        </Button>
                        <Button
                          variant="outline"
                          onClick={() => {
                            setMoveError(undefined);
                            setMoveUrl('');
                            setMoveTarget(plugin);
                          }}
                        >
                          Move
                        </Button>
                      </>
                    ) : null}
                    <Button
                      variant="quiet-destructive"
                      className={installAllowed ? '' : '-ml-3'}
                      onClick={() => {
                        setRemoveError(undefined);
                        setRemoveTarget(plugin);
                      }}
                    >
                      Remove
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <PluginOfferDialog
        offerCtx={offerCtx}
        busy={offerBusy}
        error={offerError}
        onAccept={() => void handleAcceptOffer()}
        onDecline={() => void handleDeclineOffer()}
      />

      <PluginMoveDialog
        target={moveTarget}
        url={moveUrl}
        busy={moveBusy}
        error={moveError}
        onUrlChange={setMoveUrl}
        onSubmit={(event) => void handleOfferMove(event)}
        onClose={() => setMoveTarget(undefined)}
      />

      <PluginRemoveDialog
        target={removeTarget}
        records={removeRecords}
        fileCount={removeFileCount}
        busy={removeBusy}
        error={removeError}
        syncs={useSyncs(core, removeTarget?.key)}
        onRemove={(deleteData, everywhere) => void handleRemove(deleteData, everywhere)}
        onClose={() => setRemoveTarget(undefined)}
      />
    </div>
  );
}
