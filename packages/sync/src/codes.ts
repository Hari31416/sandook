// Link codes and what is derived from them. Relays see a plain hash of a room's name, so a code
// holds 80 random bits: too many to try them all.

/** Crockford's base 32, without letters that look like others. */
const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const LENGTH = 16;

export function newCode(): string {
  const random = crypto.getRandomValues(new Uint8Array(LENGTH));
  const letters = [...random].map((byte) => LETTERS[byte % 32]).join('');
  return letters.replace(/(.{4})(?=.)/g, '$1-');
}

/** What the user typed in its one form, or undefined if it cannot be a code. */
export function readCode(text: string): string | undefined {
  const plain = text.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (plain.length !== LENGTH || [...plain].some((letter) => !LETTERS.includes(letter))) {
    return undefined;
  }
  return plain.replace(/(.{4})(?=.)/g, '$1-');
}

const toHex = (bytes: Uint8Array) =>
  [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');

export const newKey = (): string => toHex(crypto.getRandomValues(new Uint8Array(32)));
export const isKey = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);

export interface Secrets {
  /** Names the link. Says nothing about the key. */
  id: string;
  room: string;
  password: string;
}

/** `secret` is a code or a link key. The label keeps the two apart. */
export async function derive(kind: 'code' | 'link', secret: string): Promise<Secrets> {
  const text = new TextEncoder();
  const base = await crypto.subtle.importKey('raw', text.encode(secret), 'HKDF', false, [
    'deriveBits',
  ]);
  const expand = async (label: string, bits: number) => {
    const info = text.encode(`sandook sync 1 ${kind} ${label}`);
    const params = { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info };
    return toHex(new Uint8Array(await crypto.subtle.deriveBits(params, base, bits)));
  };
  const [id, room, password] = await Promise.all([
    expand('id', 128),
    expand('room', 256),
    expand('password', 256),
  ]);
  return { id, room, password };
}
