// Tells watchers what changed, in this tab and in others.

/** `ids` is empty when only a held record changed. */
export interface Change {
  app: string;
  collection: string;
  ids: string[];
}

export class Changes {
  readonly #channel: BroadcastChannel;
  readonly #listeners = new Set<(change: Change, remote: boolean) => void>();

  constructor(name: string) {
    this.#channel = new BroadcastChannel(name);
    this.#channel.onmessage = (event: MessageEvent<Change[]>) => this.#deliver(event.data, true);
  }

  /** `remote` is true for changes made by another tab. */
  subscribe(fn: (change: Change, remote: boolean) => void): () => void {
    this.#listeners.add(fn);
    return () => void this.#listeners.delete(fn);
  }

  emit(changes: Change[]): void {
    if (changes.length === 0) return;
    this.#channel.postMessage(changes);
    this.#deliver(changes, false);
  }

  close(): void {
    this.#channel.close();
    this.#listeners.clear();
  }

  #deliver(changes: Change[], remote: boolean): void {
    for (const change of changes) {
      for (const listener of this.#listeners) {
        try {
          listener(change, remote);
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
  readonly #groups = new Map<string, Change>();

  add(app: string, collection: string, id?: string): void {
    const key = JSON.stringify([app, collection]);
    const group = this.#groups.get(key) ?? { app, collection, ids: [] };
    this.#groups.set(key, group);
    if (id !== undefined && !group.ids.includes(id)) group.ids.push(id);
  }

  list(): Change[] {
    return [...this.#groups.values()];
  }
}
