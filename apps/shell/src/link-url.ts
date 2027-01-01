// What the QR code holds: the address of the sync settings, with the code after "#", which browsers
// do not send to the server.
export interface LinkTarget {
  code: string;
  /** Empty for the default relays. */
  relays: string[];
}

export function linkUrl({ code, relays }: LinkTarget, origin = window.location.origin): string {
  const values = new URLSearchParams([['link', code], ...relays.map((relay) => ['relay', relay])]);
  return `${origin}/settings/sync#${values}`;
}

export function readLinkHash(hash: string): LinkTarget | undefined {
  const values = new URLSearchParams(hash.replace(/^#/, ''));
  const code = values.get('link');
  return code ? { code, relays: values.getAll('relay') } : undefined;
}
