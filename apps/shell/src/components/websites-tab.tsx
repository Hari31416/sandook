import type { Core, Website, WebsiteInput } from '@sandook/core';
import { isCategory } from '@sandook/sdk';
import { Button, Field, Input } from '@sandook/ui';
import { useEffect, useRef, useState } from 'react';
import { errorMessage } from '../format';
import { CATEGORY_LABELS } from '../shelves';
import { NEW_TAB, readWebsiteHash, shrinkPicture, websiteTile } from '../websites';
import { AppIcon } from './brand-mark';
import { ConfirmDialog } from './confirm-dialog';

const SECTION = 'flex flex-col gap-4 rounded-lg border border-border bg-card p-5 sm:p-6';
const EMPTY: WebsiteInput = { name: '', url: '' };

export function WebsitesTab({ core, websites }: { core: Core; websites: Website[] }) {
  // Filled in by a setup address, for the user to check.
  const [draft, setDraft] = useState<WebsiteInput>(
    () => readWebsiteHash(window.location.hash) ?? EMPTY,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const [removing, setRemoving] = useState<Website | undefined>(undefined);
  const [removeBusy, setRemoveBusy] = useState(false);
  const [removeError, setRemoveError] = useState<string | undefined>(undefined);
  const nameRef = useRef<HTMLInputElement>(null);
  const pictureRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (readWebsiteHash(window.location.hash)) {
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, []);

  const change = (patch: Partial<WebsiteInput>) => setDraft((prev) => ({ ...prev, ...patch }));
  const setPicture = (icon: string | undefined) =>
    setDraft(({ icon: _old, ...rest }) => ({ ...rest, ...(icon && { icon }) }));
  const clearPictureInput = () => {
    if (pictureRef.current) pictureRef.current.value = '';
  };
  const start = (next: WebsiteInput) => {
    setDraft(next);
    setError(undefined);
    clearPictureInput();
  };

  const choosePicture = async (file: File | undefined) => {
    if (!file) return;
    setError(undefined);
    try {
      setPicture(await shrinkPicture(file));
    } catch (err) {
      clearPictureInput();
      setError(errorMessage(err));
    }
  };

  const save = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await core.websites.save(draft);
      start(EMPTY);
    } catch (err) {
      setError(errorMessage(err, 'Could not save this website.'));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (site: Website) => {
    setRemoveBusy(true);
    setRemoveError(undefined);
    try {
      await core.websites.remove(site.id);
      if (draft.id === site.id) start(EMPTY);
      setRemoving(undefined);
    } catch (err) {
      setRemoveError(errorMessage(err, 'Could not remove this website.'));
    } finally {
      setRemoveBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <section className={SECTION} aria-labelledby="website-form-heading">
        <div className="flex flex-col gap-1">
          <h2 id="website-form-heading" className="text-lg font-semibold text-foreground">
            {draft.id ? 'Edit website' : 'Add a website'}
          </h2>
          <p className="text-sm text-muted-foreground">
            It shows up next to your apps and opens in a new tab. It cannot see anything you keep in
            Sandook.
          </p>
        </div>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name">
              {(field) => (
                <Input
                  {...field}
                  ref={nameRef}
                  required
                  maxLength={60}
                  value={draft.name}
                  onChange={(event) => change({ name: event.target.value })}
                />
              )}
            </Field>
            <Field label="Address">
              {(field) => (
                <Input
                  {...field}
                  type="url"
                  required
                  placeholder="https://example.com"
                  value={draft.url}
                  onChange={(event) => change({ url: event.target.value })}
                />
              )}
            </Field>
            <Field label="Category">
              {(field) => (
                <select
                  {...field}
                  value={draft.category ?? ''}
                  onChange={(event) => {
                    const { value } = event.target;
                    setDraft(({ category: _old, ...rest }) => ({
                      ...rest,
                      ...(isCategory(value) && { category: value }),
                    }));
                  }}
                  className="h-10 w-full rounded-md border border-border-strong bg-card px-3 text-base text-foreground focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/20 [@media(pointer:coarse)]:min-h-11"
                >
                  <option value="">Other</option>
                  {Object.entries(CATEGORY_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label="Icon (optional)">
              {(field) => (
                <div className="flex items-center gap-3">
                  {draft.icon ? (
                    <AppIcon
                      key={draft.icon}
                      app={{ iconUrl: draft.icon, manifest: { id: 'new', name: draft.name } }}
                      size="md"
                    />
                  ) : null}
                  <Input
                    {...field}
                    ref={pictureRef}
                    type="file"
                    accept="image/*"
                    className="min-w-0 flex-1"
                    onChange={(event) => void choosePicture(event.target.files?.[0])}
                  />
                  {draft.icon ? (
                    <Button
                      variant="quiet"
                      aria-label="Remove icon"
                      onClick={() => {
                        setPicture(undefined);
                        clearPictureInput();
                      }}
                    >
                      Remove
                    </Button>
                  ) : null}
                </div>
              )}
            </Field>
          </div>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex gap-2">
            <Button type="submit" disabled={busy}>
              {busy ? 'Saving...' : draft.id ? 'Save changes' : 'Add website'}
            </Button>
            {draft.id ? (
              <Button variant="outline" disabled={busy} onClick={() => start(EMPTY)}>
                Cancel
              </Button>
            ) : null}
          </div>
        </form>
      </section>

      {websites.length > 0 ? (
        <section className={SECTION} aria-labelledby="websites-heading">
          <h2 id="websites-heading" className="text-lg font-semibold text-foreground">
            Your websites
          </h2>
          <ul className="flex flex-col">
            {websites.map((site) => (
              <li
                key={site.id}
                className="flex flex-wrap items-center gap-3 border-t border-border py-3"
              >
                <AppIcon key={site.icon} app={websiteTile(site)} size="md" />
                <div className="min-w-0 flex-1 basis-40">
                  <p className="font-semibold text-foreground">{site.name}</p>
                  <a
                    href={site.url}
                    {...NEW_TAB}
                    className="text-sm text-muted-foreground underline-offset-4 [overflow-wrap:anywhere] hover:underline"
                  >
                    {site.url}
                  </a>
                </div>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    aria-label={`Edit ${site.name}`}
                    onClick={() => {
                      start(site);
                      nameRef.current?.focus();
                    }}
                  >
                    Edit
                  </Button>
                  <Button
                    variant="quiet-destructive"
                    aria-label={`Remove ${site.name}`}
                    onClick={() => {
                      setRemoveError(undefined);
                      setRemoving(site);
                    }}
                  >
                    Remove
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <ConfirmDialog
        open={removing !== undefined}
        title={`Remove ${removing?.name ?? 'website'}?`}
        description="It will also go away on the devices you sync with. The website itself does not change."
        confirmLabel="Remove"
        destructive
        busy={removeBusy}
        error={removeError}
        onConfirm={() => {
          if (removing) void remove(removing);
        }}
        onClose={() => setRemoving(undefined)}
      />
    </div>
  );
}
