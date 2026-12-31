import { SdkError, type PutOptions, type Rec, type Sdk } from '@sandook/sdk';
import { describe, expect, it, vi } from 'vitest';
import { createNoteSaver } from '../src/saver';
import { NOTES_COLLECTION, type NoteData } from '../src/types';
import { createNotesTestEnv } from './core-sdk';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('createNoteSaver', () => {
  it('runs one save at a time per note, coalesces edits during a slow save, and reuses the latest base', async () => {
    const env = await createNotesTestEnv();
    const gates: ReturnType<typeof deferred<undefined>>[] = [];
    const seenOptions: (PutOptions | undefined)[] = [];
    let inFlight = 0;
    let maxInFlight = 0;

    const spySdk: Sdk = {
      ...env.sdk,
      records: {
        ...env.sdk.records,
        put: async <T>(collection: string, id: string, data: T, options?: PutOptions) => {
          seenOptions.push(options);
          inFlight += 1;
          maxInFlight = Math.max(maxInFlight, inFlight);
          const gate = deferred<undefined>();
          gates.push(gate);
          try {
            await gate.promise;
            return await env.sdk.records.put<T>(collection, id, data, options);
          } finally {
            inFlight -= 1;
          }
        },
      },
    };

    const saver = createNoteSaver(spySdk);
    const id = 'note-slow';

    const p1 = saver.save({ id, title: 'T1', body: 'one', createdAt: 100, attachments: [] });
    // Edit twice while the first save is still in flight.
    saver.stageDraft({ id, title: 'T1', body: 'two', createdAt: 100, attachments: [] });
    const p2 = saver.save({ id, title: 'T1', body: 'three', createdAt: 100, attachments: [] });

    await vi.waitFor(() => expect(gates).toHaveLength(1));
    expect(maxInFlight).toBe(1);
    expect(seenOptions[0]).toEqual({ stale: 'keep-both' });

    // Release save 1; save 2 must run afterwards with save 1's returned base and latest coalesced body.
    gates[0]?.resolve(undefined);
    await vi.waitFor(() => expect(gates).toHaveLength(2));
    expect(maxInFlight).toBe(1);
    expect(seenOptions[1]?.base).toBeDefined();
    expect(seenOptions[1]?.stale).toBe('keep-both');

    gates[1]?.resolve(undefined);
    await Promise.all([p1, p2]);

    const stored = await env.sdk.records.versions<NoteData>(NOTES_COLLECTION, id);
    expect(stored.items).toHaveLength(1);
    expect(stored.items[0]?.data.body).toBe('three');
    expect(saver.getState(id).status).toBe('saved');
    expect(saver.getState(id).conflict).toBe(false);
  });

  it('keeps unsaved text on failed save, reports the error, and succeeds on retry', async () => {
    const env = await createNotesTestEnv();
    let shouldFail = true;

    const flakySdk: Sdk = {
      ...env.sdk,
      records: {
        ...env.sdk.records,
        put: async <T>(collection: string, id: string, data: T, options?: PutOptions) => {
          if (shouldFail) throw new SdkError('quota', 'Storage is full.');
          return env.sdk.records.put<T>(collection, id, data, options);
        },
      },
    };

    const saver = createNoteSaver(flakySdk);
    await saver.save({
      id: 'n-fail',
      title: 'Draft',
      body: 'important text',
      createdAt: 1,
      attachments: [],
    });

    expect(saver.getState('n-fail').status).toBe('error');
    expect(saver.getState('n-fail').error).toBe('Storage is full.');
    expect(saver.getState('n-fail').draft?.body).toBe('important text');
    expect(saver.hasFailedSaves()).toBe(true);

    shouldFail = false;
    await saver.retry('n-fail');

    expect(saver.getState('n-fail').status).toBe('saved');
    expect(saver.hasFailedSaves()).toBe(false);
    const saved = await env.sdk.records.get<NoteData>(NOTES_COLLECTION, 'n-fail');
    expect(saved?.data.body).toBe('important text');
  });

  it('keeps saving to completion after UI unsubscribes', async () => {
    const env = await createNotesTestEnv();
    const gate = deferred<undefined>();

    const slowSdk: Sdk = {
      ...env.sdk,
      records: {
        ...env.sdk.records,
        put: async <T>(collection: string, id: string, data: T, options?: PutOptions) => {
          await gate.promise;
          return env.sdk.records.put<T>(collection, id, data, options);
        },
      },
    };

    const saver = createNoteSaver(slowSdk);
    const unsub = saver.subscribe('n-unmount', () => {});
    saver.stageDraft({
      id: 'n-unmount',
      title: 'Leaving',
      body: 'saved anyway',
      createdAt: 1,
      attachments: [],
    });
    unsub();
    saver.flushAll();

    gate.resolve(undefined);
    await saver.whenIdle('n-unmount');

    const saved = await env.sdk.records.get<NoteData>(NOTES_COLLECTION, 'n-unmount');
    expect(saved?.data.body).toBe('saved anyway');
  });

  it('serializes delete after an in-flight save and cancels pending saves so the note is not resurrected', async () => {
    const env = await createNotesTestEnv();
    const gate = deferred<undefined>();
    const putBodies: string[] = [];

    const spySdk: Sdk = {
      ...env.sdk,
      records: {
        ...env.sdk.records,
        put: async <T>(collection: string, id: string, data: T, options?: PutOptions) => {
          putBodies.push((data as NoteData).body);
          await gate.promise;
          return env.sdk.records.put<T>(collection, id, data, options);
        },
      },
    };

    const saver = createNoteSaver(spySdk);
    const savePromise = saver.save({
      id: 'n-del',
      title: 'Temp',
      body: 'first',
      createdAt: 1,
      attachments: [],
    });
    saver.stageDraft({
      id: 'n-del',
      title: 'Temp',
      body: 'never written',
      createdAt: 1,
      attachments: [],
    });
    const deletePromise = saver.delete('n-del');

    gate.resolve(undefined);
    await Promise.all([savePromise, deletePromise]);

    expect(putBodies).toEqual(['first']);
    expect(await env.sdk.records.get<NoteData>(NOTES_COLLECTION, 'n-del')).toBeUndefined();
    expect(saver.getState('n-del').deleted).toBe(true);
  });

  it('stores both versions on stale put with keep-both and flags conflict without throwing', async () => {
    const env = await createNotesTestEnv();
    const tab2 = await env.secondTabSdk();

    const initial = await env.sdk.records.put<NoteData>(
      NOTES_COLLECTION,
      'n-both',
      { title: 'Shared', body: 'Start', createdAt: 1 },
      { stale: 'keep-both' },
    );

    const saver1 = createNoteSaver(env.sdk);
    const saver2 = createNoteSaver(tab2);
    saver1.seedFromRecord(initial);
    saver2.seedFromRecord(initial);

    await saver1.save({
      id: 'n-both',
      title: 'Shared',
      body: 'Tab 1 edit',
      createdAt: 1,
      attachments: [],
    });
    await saver2.save({
      id: 'n-both',
      title: 'Shared',
      body: 'Tab 2 edit',
      createdAt: 1,
      attachments: [],
    });

    expect(saver2.getState('n-both').status).toBe('saved');
    expect(saver2.getState('n-both').conflict).toBe(true);

    const versions = await env.sdk.records.versions<NoteData>(NOTES_COLLECTION, 'n-both');
    expect(versions.items.map((item) => item.data.body).sort()).toEqual([
      'Tab 1 edit',
      'Tab 2 edit',
    ]);
  });

  it('clears the conflict flag after a delete elsewhere followed by a save using versions().base', async () => {
    const env = await createNotesTestEnv();
    const tab2 = await env.secondTabSdk();

    const initial = await env.sdk.records.put<NoteData>(
      NOTES_COLLECTION,
      'n-del-save',
      { title: 'Note', body: 'Start', createdAt: 1 },
      { stale: 'keep-both' },
    );

    // Tab 1 deletes the note while Tab 2 still holds the old base.
    await env.sdk.records.delete(NOTES_COLLECTION, 'n-del-save', { base: initial.base });

    const after = await tab2.records.put<NoteData>(
      NOTES_COLLECTION,
      'n-del-save',
      { title: 'Note', body: 'Survived edit', createdAt: 1 },
      { base: initial.base, stale: 'keep-both' },
    );
    expect(after.conflict).toBe(true);

    const versions = await tab2.records.versions<NoteData>(NOTES_COLLECTION, 'n-del-save');
    expect(versions.items).toHaveLength(1);

    const saver = createNoteSaver(tab2);
    saver.seedFromRecord(after, versions.base, false);
    await saver.save({
      id: 'n-del-save',
      title: 'Note',
      body: 'Updated',
      createdAt: 1,
      attachments: [],
    });

    const settled: Rec<NoteData> | undefined = await tab2.records.get<NoteData>(
      NOTES_COLLECTION,
      'n-del-save',
    );
    expect(settled?.conflict).toBe(false);
    expect(settled?.data.body).toBe('Updated');
  });

  it('does not hang queued delete or settle when an in-flight save fails or exceeds size limit', async () => {
    const env = await createNotesTestEnv();
    const gate = deferred<undefined>();
    const created = await env.sdk.records.put<NoteData>(
      NOTES_COLLECTION,
      'n-hang',
      { title: 'Hang', body: 'initial', createdAt: 1 },
      { stale: 'keep-both' },
    );

    const failingSdk: Sdk = {
      ...env.sdk,
      records: {
        ...env.sdk.records,
        put: async <T>(collection: string, id: string, data: T, options?: PutOptions) => {
          if (options?.stale === 'keep-both') {
            await gate.promise;
            throw new SdkError('quota', 'Storage is full.');
          }
          return env.sdk.records.put<T>(collection, id, data, options);
        },
      },
    };

    // Case 1: delete queued behind a failing save settles promptly.
    const saver1 = createNoteSaver(failingSdk);
    saver1.seedFromRecord(created);
    const save1 = saver1.save({
      id: 'n-hang',
      title: 'Hang',
      body: 'new edit',
      createdAt: 1,
      attachments: [],
    });
    const del1 = saver1.delete('n-hang');
    gate.resolve(undefined);
    await Promise.all([save1, del1]);
    expect(await env.sdk.records.get<NoteData>(NOTES_COLLECTION, 'n-hang')).toBeUndefined();

    // Case 2: settle queued behind a failing save settles promptly.
    const gate2 = deferred<undefined>();
    const created2 = await env.sdk.records.put<NoteData>(
      NOTES_COLLECTION,
      'n-hang-2',
      { title: 'Hang 2', body: 'v0', createdAt: 1 },
      { stale: 'keep-both' },
    );
    const failingSdk2: Sdk = {
      ...env.sdk,
      records: {
        ...env.sdk.records,
        put: async <T>(collection: string, id: string, data: T, options?: PutOptions) => {
          if (options?.stale === 'keep-both') {
            await gate2.promise;
            throw new SdkError('quota', 'Storage is full.');
          }
          return env.sdk.records.put<T>(collection, id, data, options);
        },
      },
    };
    const saver2 = createNoteSaver(failingSdk2);
    saver2.seedFromRecord(created2);
    const save2 = saver2.save({
      id: 'n-hang-2',
      title: 'Hang 2',
      body: 'unsaved',
      createdAt: 1,
      attachments: [],
    });
    const versions = await env.sdk.records.versions<NoteData>(NOTES_COLLECTION, 'n-hang-2');
    const settle2 = saver2.settleConflict(
      'n-hang-2',
      { title: 'Hang 2', body: 'settled', createdAt: 1 },
      versions.base,
    );
    gate2.resolve(undefined);
    const [settled] = await Promise.all([settle2, save2]);
    expect(settled.data.body).toBe('settled');

    // Case 3: delete queued behind an oversized save (> 1 MB) settles promptly.
    const created3 = await env.sdk.records.put<NoteData>(
      NOTES_COLLECTION,
      'n-hang-3',
      { title: 'Hang 3', body: 'ok', createdAt: 1 },
      { stale: 'keep-both' },
    );
    const saver3 = createNoteSaver(env.sdk);
    saver3.seedFromRecord(created3);
    saver3.stageDraft({
      id: 'n-hang-3',
      title: 'Hang 3',
      body: 'x'.repeat(1024 * 1024 + 10),
      createdAt: 1,
      attachments: [],
    });
    saver3.flushAll();
    await saver3.delete('n-hang-3');
    expect(await env.sdk.records.get<NoteData>(NOTES_COLLECTION, 'n-hang-3')).toBeUndefined();
  });

  it('keeps pending typed text and accepts edits if a queued delete fails', async () => {
    const env = await createNotesTestEnv();
    const tab2 = await env.secondTabSdk();
    const gate = deferred<undefined>();

    const initial = await env.sdk.records.put<NoteData>(
      NOTES_COLLECTION,
      'n-del-fail',
      { title: 'Note', body: 'start', createdAt: 1 },
      { stale: 'keep-both' },
    );

    const slowDeleteSdk: Sdk = {
      ...env.sdk,
      records: {
        ...env.sdk.records,
        delete: async (collection, id, options) => {
          await gate.promise;
          return env.sdk.records.delete(collection, id, options);
        },
      },
    };

    const saver = createNoteSaver(slowDeleteSdk);
    saver.seedFromRecord(initial);
    saver.stageDraft({
      id: 'n-del-fail',
      title: 'Note',
      body: 'pending before delete',
      createdAt: 1,
      attachments: [],
    });
    const deletePromise = saver.delete('n-del-fail', initial.base);

    // Another tab updates the record so delete fails `stale`.
    await tab2.records.put<NoteData>(
      NOTES_COLLECTION,
      'n-del-fail',
      { title: 'Note', body: 'other tab edit', createdAt: 1 },
      { base: initial.base, stale: 'keep-both' },
    );

    gate.resolve(undefined);
    await expect(deletePromise).rejects.toThrow();

    await saver.whenIdle('n-del-fail');
    const versions = await env.sdk.records.versions<NoteData>(NOTES_COLLECTION, 'n-del-fail');
    expect(versions.items.map((item) => item.data.body)).toContain('pending before delete');
    expect(versions.items.map((item) => item.data.body)).toContain('other tab edit');

    // Also verify edits made while delete is in flight are NOT ignored when delete fails.
    const gate2 = deferred<undefined>();
    const slowDeleteSdk2: Sdk = {
      ...env.sdk,
      records: {
        ...env.sdk.records,
        delete: async (collection, id, options) => {
          await gate2.promise;
          return env.sdk.records.delete(collection, id, options);
        },
      },
    };
    const saver2 = createNoteSaver(slowDeleteSdk2);
    const current = (await env.sdk.records.get<NoteData>(
      NOTES_COLLECTION,
      'n-del-fail',
    )) as Rec<NoteData>;
    saver2.seedFromRecord(current);
    const del2 = saver2.delete('n-del-fail', initial.base);
    saver2.stageDraft({
      id: 'n-del-fail',
      title: 'Note',
      body: 'typed while deleting',
      createdAt: 1,
      attachments: [],
    });
    gate2.resolve(undefined);
    await expect(del2).rejects.toThrow();
    await saver2.whenIdle('n-del-fail');
    const versions2 = await env.sdk.records.versions<NoteData>(NOTES_COLLECTION, 'n-del-fail');
    expect(versions2.items.map((item) => item.data.body)).toContain('typed while deleting');
  });

  it('resets deleted state when an existing record is loaded again while ignoring late saves', async () => {
    const env = await createNotesTestEnv();
    const tab2 = await env.secondTabSdk();

    const initial = await env.sdk.records.put<NoteData>(
      NOTES_COLLECTION,
      'n-revive',
      { title: 'Note', body: 'v1', createdAt: 1 },
      { stale: 'keep-both' },
    );

    const saver = createNoteSaver(env.sdk);
    saver.seedFromRecord(initial);
    await saver.delete('n-revive');

    // A late save after delete must NOT resurrect the deleted note.
    await saver.save({
      id: 'n-revive',
      title: 'Note',
      body: 'late ghost save',
      createdAt: 1,
      attachments: [],
    });
    expect(await env.sdk.records.get<NoteData>(NOTES_COLLECTION, 'n-revive')).toBeUndefined();

    // Another tab or restore brings the record back; loading it resets the queue.
    const restored = await tab2.records.put<NoteData>(
      NOTES_COLLECTION,
      'n-revive',
      { title: 'Note', body: 'restored', createdAt: 1 },
      { stale: 'keep-both' },
    );
    saver.seedFromRecord(restored);
    await saver.save({
      id: 'n-revive',
      title: 'Note',
      body: 'edited after restore',
      createdAt: 1,
      attachments: [],
    });

    const after = await env.sdk.records.get<NoteData>(NOTES_COLLECTION, 'n-revive');
    expect(after?.data.body).toBe('edited after restore');
  });

  it('restores pendingSave when settling a conflict fails', async () => {
    const env = await createNotesTestEnv();
    const initial = await env.sdk.records.put<NoteData>(
      NOTES_COLLECTION,
      'n-settle-fail',
      { title: 'Note', body: 'v1', createdAt: 1 },
      { stale: 'keep-both' },
    );

    const flakySdk: Sdk = {
      ...env.sdk,
      records: {
        ...env.sdk.records,
        put: async <T>(collection: string, id: string, data: T, options?: PutOptions) => {
          if (options?.stale === 'fail') throw new SdkError('stale', 'Another change arrived.');
          return env.sdk.records.put<T>(collection, id, data, options);
        },
      },
    };

    const saver = createNoteSaver(flakySdk);
    saver.seedFromRecord(initial);
    saver.stageDraft({
      id: 'n-settle-fail',
      title: 'Note',
      body: 'must not be lost',
      createdAt: 1,
      attachments: [],
    });

    const versions = await env.sdk.records.versions<NoteData>(NOTES_COLLECTION, 'n-settle-fail');
    await expect(
      saver.settleConflict(
        'n-settle-fail',
        { title: 'Note', body: 'settled', createdAt: 1 },
        versions.base,
      ),
    ).rejects.toThrow();

    expect(saver.getState('n-settle-fail').hasPending).toBe(true);
    expect(saver.getState('n-settle-fail').draft?.body).toBe('must not be lost');
  });

  it('captures lastBase when delete actually runs instead of before an in-flight save', async () => {
    const env = await createNotesTestEnv();
    const gate = deferred<undefined>();
    const deleteBases: (string | undefined)[] = [];

    const initial = await env.sdk.records.put<NoteData>(
      NOTES_COLLECTION,
      'n-base-timing',
      { title: 'Note', body: 'v1', createdAt: 1 },
      { stale: 'keep-both' },
    );

    const spySdk: Sdk = {
      ...env.sdk,
      records: {
        ...env.sdk.records,
        put: async <T>(collection: string, id: string, data: T, options?: PutOptions) => {
          await gate.promise;
          return env.sdk.records.put<T>(collection, id, data, options);
        },
        delete: async (collection, id, options) => {
          deleteBases.push(options?.base);
          return env.sdk.records.delete(collection, id, options);
        },
      },
    };

    const saver = createNoteSaver(spySdk);
    saver.seedFromRecord(initial);
    const savePromise = saver.save({
      id: 'n-base-timing',
      title: 'Note',
      body: 'v2',
      createdAt: 1,
      attachments: [],
    });
    const deletePromise = saver.delete('n-base-timing');

    gate.resolve(undefined);
    await Promise.all([savePromise, deletePromise]);

    expect(deleteBases[0]).toBeDefined();
    expect(deleteBases[0]).not.toBe(initial.base);
    expect(await env.sdk.records.get<NoteData>(NOTES_COLLECTION, 'n-base-timing')).toBeUndefined();
  });
});
