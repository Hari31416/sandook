// Tells watchers what changed, in this tab and in others.

/** `ids` is empty when only a held record changed. */
export interface Change {
  app: string;
  collection: string;
  ids: string[];
}

/** What made a change: `sync` for one that came from a linked device, in this tab. */
export type Origin = 'sync' | undefined;

type Listener = (change: Change, remote: boolean, origin: Origin) => void;

export class Changes {
  readonly #channel: BroadcastChannel;
  readonly #listeners = new Set<Listener>();

  constructor(name: string) {
    this.#channel = new BroadcastChannel(name);
    this.#channel.onmessage = (event: MessageEvent<Change[]>) => this.#deliver(event.data, true);
  }

  /** `remote` is true for changes made by another tab. */
  subscribe(fn: Listener): () => void {
    this.#listeners.add(fn);
    return () => void this.#listeners.delete(fn);
  }

  emit(changes: Change[], origin?: Origin): void {
    if (changes.length === 0) return;
    this.#channel.postMessage(changes);
    this.#deliver(changes, false, origin);
  }

  close(): void {
    this.#channel.close();
    this.#listeners.clear();
  }

  #deliver(changes: Change[], remote: boolean, origin?: Origin): void {
    for (const change of changes) {
      for (const listener of this.#listeners) {
        try {
          listener(change, remote, origin);
        } catch (error) {
          // One app's watcher must not stop the others, or fail the write that caused it.
          console.error(error);
        }
      }
    }
  }
}

/** Collects changed IDs per app and collection. */
export class Changed {
  readonly #groups = new Map<string, { app: string; collection: string; ids: Set<string> }>();

  add(app: string, collection: string, id?: string): void {
    const key = JSON.stringify([app, collection]);
    const group = this.#groups.get(key) ?? { app, collection, ids: new Set() };
    this.#groups.set(key, group);
    if (id !== undefined) group.ids.add(id);
  }

  list(): Change[] {
    return [...this.#groups.values()].map((group) => ({ ...group, ids: [...group.ids] }));
  }
}
