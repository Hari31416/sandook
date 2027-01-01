import type { AppKey } from '@sandook/core';
import type { Stop } from '@sandook/sdk';
import type { Paint } from '@sandook/ui';

const PERSONAL_STORAGE_KEY = 'sandook.personal';
const MAX_NAME_LENGTH = 40;

export const PAINTS = [
  { value: 'green', label: 'Bottle green' },
  { value: 'blue', label: 'Ink blue' },
  { value: 'pink', label: 'Rani pink' },
  { value: 'purple', label: 'Jamun purple' },
  { value: 'black', label: 'Soot black' },
] as const satisfies readonly { value: Paint; label: string }[];

export type { Paint };

/** What makes this trunk the user's own. Kept on this device, like the theme. */
export interface Personal {
  name: string;
  paint: Paint;
  /** Pinned apps, in the order they were pinned. May name apps that are gone. */
  pinned: readonly AppKey[];
}

export interface PersonalController {
  get(): Personal;
  update(patch: Partial<Personal>): void;
  togglePin(app: AppKey): void;
  subscribe(fn: () => void): Stop;
}

function read(): Personal {
  let raw: Partial<Record<keyof Personal, unknown>> = {};
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(PERSONAL_STORAGE_KEY) ?? '{}');
    if (typeof parsed === 'object' && parsed !== null) raw = parsed;
  } catch {
    // Blocked storage or a damaged value: start from the defaults.
  }
  return {
    name: typeof raw.name === 'string' ? raw.name.slice(0, MAX_NAME_LENGTH) : '',
    paint: PAINTS.find((paint) => paint.value === raw.paint)?.value ?? 'green',
    pinned: Array.isArray(raw.pinned)
      ? raw.pinned.filter((key): key is AppKey => typeof key === 'string')
      : [],
  };
}

function write(personal: Personal): void {
  try {
    window.localStorage.setItem(PERSONAL_STORAGE_KEY, JSON.stringify(personal));
  } catch {
    // Ignore storage access errors in restricted browsing contexts.
  }
}

export function createPersonalController(): PersonalController {
  let personal = read();
  const listeners = new Set<() => void>();

  const update = (patch: Partial<Personal>) => {
    personal = { ...personal, ...patch };
    write(personal);
    listeners.forEach((fn) => fn());
  };

  return {
    get: () => personal,
    update,
    togglePin(app) {
      const { pinned } = personal;
      update({
        pinned: pinned.includes(app) ? pinned.filter((key) => key !== app) : [...pinned, app],
      });
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
}

export function greeting(name: string, hour: number): string {
  const part =
    hour < 5
      ? 'Good night'
      : hour < 12
        ? 'Good morning'
        : hour < 17
          ? 'Good afternoon'
          : 'Good evening';
  const trimmed = name.trim();
  return trimmed ? `${part}, ${trimmed}` : part;
}
