// The encrypted container of a backup. It is read and written one chunk at a time, so its size is
// not limited by memory.
//
// Header, 61 bytes, not encrypted:
//    0  8  "SNDKBKUP"
//    8  1  format version, 1
//    9  4  PBKDF2 iterations, big-endian
//   13 16  salt, random per backup
//   29 16  key check value: tells a wrong passphrase from damaged content
//   45 16  first 16 bytes of SHA-256 over bytes 0 to 44: tells a damaged header from the above
//
// Keys: master = PBKDF2-HMAC-SHA256(passphrase in NFC, salt, iterations, 32 bytes).
// HKDF-SHA-256(master, info "sandook backup key") is the AES-256-GCM key, and with info
// "sandook backup check", 16 bytes, it is the key check value.
//
// Body: the plaintext in chunks of 1 MiB, the last one 0 to 1 MiB, each followed by its 16-byte
// GCM tag. The nonce of chunk i is i as an 11-byte big-endian number, then 1 for the last chunk
// and 0 otherwise. The key is new for every backup (random salt), so no nonce repeats under one
// key. The whole header is each chunk's additional data. So a changed, moved, dropped or added
// chunk, a chunk from another backup, and a changed header all fail to decrypt.
import { SdkError } from '@sandook/sdk';
import { sha256 } from '@noble/hashes/sha2.js';
import type { Bytes } from '../files/content.js';

/** OWASP Password Storage Cheat Sheet, PBKDF2-HMAC-SHA256. */
export const ITERATIONS = 600_000;
/** A file cannot ask for more work than this. */
export const MAX_ITERATIONS = 5_000_000;
export const CHUNK = 1024 * 1024;
export const HEADER = 61;
const TAG = 16;
const MAGIC = new TextEncoder().encode('SNDKBKUP');
const VERSION = 1;

/** Tests lower both numbers. Nothing read from a file can. */
export interface Kdf {
  iterations: number;
  minimum: number;
}

export const KDF: Kdf = { iterations: ITERATIONS, minimum: ITERATIONS };

export const damaged = (message = 'this backup is damaged') => new SdkError('invalid', message);

export interface Keys {
  key: CryptoKey;
  header: Bytes;
}

async function derive(passphrase: string, salt: Bytes, iterations: number) {
  const text = new TextEncoder().encode(passphrase.normalize('NFC'));
  const password = await crypto.subtle.importKey('raw', text, 'PBKDF2', false, ['deriveBits']);
  const master = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    password,
    256,
  );
  const base = await crypto.subtle.importKey('raw', master, 'HKDF', false, ['deriveBits']);
  const expand = async (info: string, bits: number) => {
    const params = {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(),
      info: new TextEncoder().encode(info),
    };
    return new Uint8Array(await crypto.subtle.deriveBits(params, base, bits));
  };
  const raw = await expand('sandook backup key', 256);
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  return { key, check: await expand('sandook backup check', 128) };
}

const checksum = (header: Bytes) => sha256(header.subarray(0, HEADER - 16)).subarray(0, 16);
const equal = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((byte, index) => byte === b[index]);

export async function newKeys(passphrase: string, { iterations }: Kdf): Promise<Keys> {
  if (typeof passphrase !== 'string' || passphrase === '') {
    throw new SdkError('invalid', 'a backup needs a passphrase');
  }
  const header = new Uint8Array(HEADER);
  header.set(MAGIC);
  header[8] = VERSION;
  new DataView(header.buffer).setUint32(9, iterations);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  header.set(salt, 13);
  const { key, check } = await derive(passphrase, salt, iterations);
  header.set(check, 29);
  header.set(checksum(header), 45);
  return { key, header };
}

export async function openKeys(file: Blob, passphrase: string, { minimum }: Kdf): Promise<Keys> {
  const header = new Uint8Array(await file.slice(0, HEADER).arrayBuffer());
  if (header.length < HEADER || !equal(header.subarray(0, 8), MAGIC)) {
    throw damaged('this is not a Sandook backup');
  }
  if (!equal(header.subarray(45), checksum(header))) throw damaged();
  if (header[8] !== VERSION) throw damaged('this backup needs a newer version of Sandook');
  const iterations = new DataView(header.buffer).getUint32(9);
  if (iterations < minimum || iterations > MAX_ITERATIONS) throw damaged();
  const { key, check } = await derive(String(passphrase), header.slice(13, 29), iterations);
  if (!equal(check, header.subarray(29, 45))) {
    throw new SdkError('denied', 'wrong passphrase');
  }
  return { key, header };
}

function params(header: Bytes, index: number, last: boolean): AesGcmParams {
  const iv = new Uint8Array(12);
  // 2^48 chunks is far past any file, and fits in a number.
  const view = new DataView(iv.buffer);
  view.setUint16(5, Math.floor(index / 2 ** 32));
  view.setUint32(7, index % 2 ** 32);
  iv[11] = last ? 1 : 0;
  return { name: 'AES-GCM', iv, additionalData: header };
}

/** Encrypts what is written and passes it on, header first. */
export function encrypter({ key, header }: Keys, sink: (bytes: Bytes) => Promise<void>) {
  const buffer = new Uint8Array(CHUNK);
  let filled = 0;
  let index = 0;
  let started = false;

  async function emit(last: boolean): Promise<void> {
    if (!started) await sink(header);
    started = true;
    const plain = buffer.subarray(0, filled);
    const sealed = await crypto.subtle.encrypt(params(header, index++, last), key, plain);
    await sink(new Uint8Array(sealed));
    filled = 0;
  }

  return {
    async write(bytes: Uint8Array): Promise<void> {
      for (let at = 0; at < bytes.length;) {
        // A full chunk goes out only once more follows, as the last chunk is marked.
        if (filled === CHUNK) await emit(false);
        const take = Math.min(CHUNK - filled, bytes.length - at);
        buffer.set(bytes.subarray(at, at + take), filled);
        filled += take;
        at += take;
      }
    },
    finish: () => emit(true),
  };
}

/** How many plaintext bytes the file holds. */
export function plainSize(file: Blob): number {
  const body = file.size - HEADER;
  const chunks = Math.ceil(body / (CHUNK + TAG));
  if (body < TAG || body - (chunks - 1) * (CHUNK + TAG) < TAG) throw damaged();
  return body - chunks * TAG;
}

/** Reads the plaintext in order, authenticating every chunk before any of it is used. */
export function decrypter(file: Blob, { key, header }: Keys) {
  let remaining = plainSize(file);
  let offset = HEADER;
  let index = 0;
  let chunk: Bytes = new Uint8Array();
  let at = 0;

  async function next(): Promise<void> {
    if (offset >= file.size) throw damaged();
    const end = Math.min(offset + CHUNK + TAG, file.size);
    let sealed: ArrayBuffer;
    try {
      sealed = await file.slice(offset, end).arrayBuffer();
    } catch {
      throw damaged('the backup file cannot be read');
    }
    try {
      const last = end === file.size;
      chunk = new Uint8Array(
        await crypto.subtle.decrypt(params(header, index++, last), key, sealed),
      );
    } catch {
      throw damaged();
    }
    offset = end;
    at = 0;
  }

  /** The next `size` bytes, in pieces no larger than a chunk. */
  async function* stream(size: number): AsyncGenerator<Bytes> {
    if (!Number.isSafeInteger(size) || size < 0 || size > remaining) throw damaged();
    for (let left = size; left > 0;) {
      if (at === chunk.length) await next();
      const piece = chunk.slice(at, at + left);
      at += piece.length;
      left -= piece.length;
      remaining -= piece.length;
      yield piece;
    }
  }

  return {
    stream,
    async read(size: number): Promise<Bytes> {
      // The size is checked against what is left before anything is allocated.
      if (!Number.isSafeInteger(size) || size < 0 || size > remaining) throw damaged();
      const bytes = new Uint8Array(size);
      let filled = 0;
      for await (const piece of stream(size)) {
        bytes.set(piece, filled);
        filled += piece.length;
      }
      return bytes;
    },
    /** Fails if anything follows. The last chunk is authenticated even when it is empty. */
    async end(): Promise<void> {
      if (remaining !== 0) throw damaged();
      while (offset < file.size) await next();
    },
  };
}
