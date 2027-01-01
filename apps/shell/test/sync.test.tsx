// @vitest-environment jsdom
// The sync settings, and what links change elsewhere in the settings.
import '@testing-library/jest-dom/vitest';
import type { SyncStatus } from '@sandook/core';
import { createFakeCore, FAKE_CODE, FAKE_PASSPHRASE, FAKE_SYNC_FILE } from '@sandook/core/testing';
import { SdkError } from '@sandook/sdk';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ShellApp } from '../src/components/shell-app';
import { linkUrl, readLinkHash } from '../src/link-url';
import { createBrowserRouter } from '../src/routing';
import { createShellHooksController } from '../src/shell-hooks';
import { createThemeController } from '../src/theme';

const PLUGIN = 'https://plugins.example.com/reading-list/manifest.json';
let stops: (() => void)[] = [];

const phone: SyncStatus['links'][number] = {
  id: 'link-a',
  name: 'Safari on iPhone',
  state: 'up-to-date',
  waiting: 0,
  skipped: 0,
};
const sync = (patch: Partial<SyncStatus> = {}): SyncStatus => ({
  enabled: true,
  device: { id: 'this-device', name: 'Chrome on macOS' },
  paused: [],
  links: [phone],
  files: { waiting: 0, bytes: 0, broken: 0 },
  ...patch,
});

function open(path: string, state: Parameters<typeof createFakeCore>[0] = {}) {
  window.history.replaceState(null, '', path);
  const router = createBrowserRouter();
  const theme = createThemeController('light');
  const hooksController = createShellHooksController(router, theme);
  const core = createFakeCore({ installAllowed: false, ...state }, hooksController.hooks);
  render(<ShellApp core={core} router={router} theme={theme} hooksController={hooksController} />);
  stops.push(hooksController.dispose, router.dispose, theme.dispose);
  return { core, user: userEvent.setup() };
}

beforeEach(() => {
  window.localStorage.clear();
  window.matchMedia ??= vi.fn().mockReturnValue({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  // A switch in a form measures itself.
  window.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:file');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  HTMLAnchorElement.prototype.click = vi.fn();
});
afterEach(() => {
  stops.forEach((stop) => stop());
  stops = [];
  cleanup();
  window.history.replaceState(null, '', '/');
});

describe('sync settings', () => {
  it('say who is contacted before the first link, and not after', async () => {
    const { core } = open('/settings/sync');
    expect(await screen.findByText(/public Nostr relays/)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Sync' })).not.toBeInTheDocument();
    core.set({ sync: sync() });
    expect(await screen.findByText('In sync')).toBeInTheDocument();
    expect(screen.queryByText(/public Nostr relays/)).not.toBeInTheDocument();
  });

  it('show a code, and link only after the user agrees', async () => {
    const { core, user } = open('/settings/sync');
    const offerLink = core.sync.offerLink;
    let enter = () => {};
    core.sync.offerLink = (options) =>
      offerLink({
        ...options,
        confirm: async (device) => {
          await new Promise<void>((resolve) => (enter = resolve));
          return options.confirm(device);
        },
      });
    await user.click(await screen.findByRole('button', { name: 'Show a code' }));
    expect(await screen.findByText(FAKE_CODE)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'QR code for linking' })).toBeInTheDocument();
    enter();
    expect(await screen.findByText('Link with Safari on iPhone?')).toBeInTheDocument();
    expect((await core.sync.status()).links).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Link' }));
    expect(await screen.findByText('Linked with Safari on iPhone.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Sync' })).toBeInTheDocument();
  });

  it('link nothing when the user refuses', async () => {
    const { core, user } = open('/settings/sync');
    await user.click(await screen.findByRole('button', { name: 'Show a code' }));
    await user.click(await screen.findByRole('button', { name: 'Refuse' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect((await core.sync.status()).links).toEqual([]);
  });

  it('say why a code failed, and offer a new one', async () => {
    const { core, user } = open('/settings/sync');
    const offerLink = vi.spyOn(core.sync, 'offerLink');
    offerLink.mockRejectedValueOnce(new SdkError('denied', 'Could not reach any relay.'));
    await user.click(await screen.findByRole('button', { name: 'Show a code' }));
    expect(await screen.findByText('Could not reach any relay.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show a new code' }));
    expect(await screen.findByText('Link with Safari on iPhone?')).toBeInTheDocument();
    expect(offerLink).toHaveBeenCalledTimes(2);
  });

  it('take a code and relays from the address, and wait for the user', async () => {
    const relays = ['wss://relay.example.com/'];
    const url = new URL(linkUrl({ code: FAKE_CODE, relays }));
    expect(readLinkHash(url.hash)).toEqual({ code: FAKE_CODE, relays });
    const { core, user } = open(url.pathname + url.hash);
    const acceptLink = vi.spyOn(core.sync, 'acceptLink');
    expect(await screen.findByLabelText('Code from the other device')).toHaveValue(FAKE_CODE);
    expect(window.location.hash).toBe('');
    expect(acceptLink).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Link this device' }));
    expect(await screen.findByText('Linked with Chrome on macOS.')).toBeInTheDocument();
    expect(acceptLink).toHaveBeenCalledWith(
      FAKE_CODE,
      expect.objectContaining({ network: { relays } }),
    );
  });

  it('pass on STUN and TURN servers, and explain a wrong code', async () => {
    const { core, user } = open('/settings/sync');
    const acceptLink = vi.spyOn(core.sync, 'acceptLink');
    await user.type(await screen.findByLabelText('Code from the other device'), 'nothing');
    await user.click(screen.getByText('Use your own servers'));
    await user.type(screen.getByLabelText('STUN server'), 'stun:stun.example.com');
    await user.type(screen.getByLabelText('TURN server'), 'turn:turn.example.com');
    await user.type(screen.getByLabelText('TURN user name'), 'me');
    await user.type(screen.getByLabelText('TURN password'), 'secret');
    await user.click(screen.getByRole('button', { name: 'Link this device' }));
    expect(await screen.findByText('Could not find a device with this code.')).toBeInTheDocument();
    expect(acceptLink.mock.calls[0]?.[1].network).toEqual({
      iceServers: [
        { urls: 'stun:stun.example.com' },
        { urls: 'turn:turn.example.com', username: 'me', credential: 'secret' },
      ],
    });
  });

  it('show how each link is doing', async () => {
    const link = (id: string, patch: object) => ({ ...phone, id, name: id, ...patch });
    open('/settings/sync', {
      sync: sync({
        links: [
          link('a', { state: 'sending', waiting: 3 }),
          link('b', { state: 'offline', reason: 'blocked' }),
          link('c', { state: 'failed', reason: 'update-there', skipped: 1 }),
          link('d', { state: 'offline' }),
        ],
        files: { waiting: 2, bytes: 2048, broken: 0 },
      }),
    });
    expect(await screen.findByText('Syncing, 3 records left to send')).toBeInTheDocument();
    expect(screen.getByText(/found each other but could not connect/)).toBeInTheDocument();
    expect(screen.getByText(/older version of Sandook/)).toBeInTheDocument();
    expect(screen.getByText('Skipped 1 damaged record.')).toBeInTheDocument();
    expect(screen.getByText(/Open Sandook on the other device/)).toBeInTheDocument();
    expect(screen.getByText('2 files (2.0 KB) still to arrive.')).toBeInTheDocument();
  });

  it('say what arrived from a device', async () => {
    const counts = { added: 0, changed: 0, removed: 0 };
    const apps = [
      { ...counts, app: 'journal', name: 'Journal', added: 2, changed: 1 },
      { ...counts, app: 'habits', name: 'Habits', removed: 1 },
    ];
    open('/settings/sync', {
      sync: sync({ links: [{ ...phone, received: { at: Date.now(), apps } }] }),
    });
    expect(await screen.findByText(/^Received on/)).toBeInTheDocument();
    expect(screen.getByText('Journal: 2 added and 1 changed')).toBeInTheDocument();
    expect(screen.getByText('Habits: 1 removed')).toBeInTheDocument();
  });

  it('turn sync off, rename this device, resume an app and unlink', async () => {
    const { core, user } = open('/settings/sync', { sync: sync({ paused: ['journal'] }) });
    await user.click(await screen.findByRole('switch', { name: 'Sync' }));
    expect(await screen.findByText('Sync is off')).toBeInTheDocument();

    const name = screen.getByLabelText('Name of this device');
    await user.clear(name);
    await user.type(name, 'Desk');
    await user.click(screen.getByRole('button', { name: 'Save name' }));
    await waitFor(async () => expect((await core.sync.status()).device.name).toBe('Desk'));

    const paused = screen.getByRole('region', { name: 'Not syncing on this device' });
    expect(within(paused).getByText('Journal')).toBeInTheDocument();
    await user.click(within(paused).getByRole('button', { name: 'Sync again' }));
    await waitFor(() => expect(paused).not.toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: 'Unlink' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Unlink' }));
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: 'Sync' })).not.toBeInTheDocument(),
    );
  });
});

describe('with linked devices', () => {
  const clearJournal = async (user: ReturnType<typeof userEvent.setup>) => {
    const section = await screen.findByRole('region', { name: 'Data by app' });
    const row = within(section)
      .getAllByRole('listitem')
      .find((item) => within(item).queryByText('Journal'));
    if (!row) throw new Error('no Journal');
    await user.click(within(row).getByRole('button', { name: 'Clear data' }));
    return screen.findByRole('dialog');
  };

  it('clearing data asks where', async () => {
    const { core, user } = open('/settings/storage', { sync: sync() });
    const clearData = vi.spyOn(core.apps, 'clearData');
    const dialog = await clearJournal(user);
    expect(await within(dialog).findByRole('radio', { name: /^On this device/ })).toBeChecked();
    await user.click(within(dialog).getByRole('radio', { name: /^On every device/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Clear data' }));
    await waitFor(() => expect(clearData).toHaveBeenCalledWith('journal', { everywhere: true }));
    expect((await core.sync.status()).paused).toEqual([]);
  });

  it('clearing an app that does not sync here asks nothing', async () => {
    const { user } = open('/settings/storage', { sync: sync({ paused: ['journal'] }) });
    const dialog = await clearJournal(user);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(within(dialog).queryByRole('radio')).not.toBeInTheDocument();
  });

  it('removing a plugin asks where, and its data can be installed for again', async () => {
    const { core, user } = open('/settings/plugins', { sync: sync() });
    const remove = vi.spyOn(core.plugins, 'remove');
    await user.click(await screen.findByRole('button', { name: 'Remove' }));
    expect(
      await screen.findByRole('button', { name: 'Remove and delete data on every device' }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove and keep data' }));
    await waitFor(() =>
      expect(remove).toHaveBeenCalledWith(PLUGIN, { deleteData: false, everywhere: false }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await user.click(screen.getByRole('tab', { name: 'Storage' }));
    await user.click(await screen.findByRole('button', { name: 'Install' }));
    await user.click(await screen.findByRole('switch', { name: 'Allow installing plugins' }));
    expect(await screen.findByLabelText('Manifest URL')).toHaveValue(PLUGIN);
  });
});

it('exports a sync file with or without content, and merges one', async () => {
  const { core, user } = open('/settings/backup');
  const exportFile = vi.spyOn(core.sync, 'exportFile');
  await user.click(await screen.findByRole('radio', { name: /^Sync file/ }));
  await user.click(screen.getByRole('switch', { name: 'Include the files themselves' }));
  const [passphrase, restorePassphrase] = screen.getAllByLabelText('Passphrase');
  await user.type(passphrase as HTMLElement, 'secret');
  await user.type(screen.getByLabelText('Confirm passphrase'), 'secret');
  await user.click(screen.getByRole('button', { name: 'Export encrypted sync file' }));
  expect(await screen.findByText(/^Exported sandook-sync-/)).toBeInTheDocument();
  expect(exportFile).toHaveBeenCalledWith('secret', { content: false });

  const file = new File([FAKE_SYNC_FILE], 'sync.sandook');
  file.text = async () => FAKE_SYNC_FILE;
  await user.upload(screen.getByLabelText('Backup or sync file'), file);
  await user.type(restorePassphrase as HTMLElement, FAKE_PASSPHRASE);
  await user.click(screen.getByRole('radio', { name: /^Replace/ }));
  await user.click(screen.getByRole('button', { name: 'Preview restore' }));
  expect(await screen.findByText(/can only be merged/)).toBeInTheDocument();
  await user.click(screen.getByRole('radio', { name: /^Merge/ }));
  await user.click(screen.getByRole('button', { name: 'Preview restore' }));
  await user.click(await screen.findByRole('button', { name: 'Merge sync file' }));
  expect(
    await screen.findByText('The sync file has been merged into this device.'),
  ).toBeInTheDocument();
});
