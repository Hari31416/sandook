// An empty plugin frame that has already passed its own test, so opening a plugin does not wait for
// it. It holds no code until a plugin takes it, and one plugin at most ever gets it.
import { openFrame, type SandboxedFrame } from './frame-host.js';

export interface SpareFrame {
  /** Opens a frame when the page is idle, unless one is there. Only for a server that was checked. */
  prepare(): void;
  /** Hands over the frame, once ready. Undefined when there is none: open one the usual way. */
  take(): Promise<SandboxedFrame | undefined>;
}

/** An iframe that is moved any other way loads again. */
const canMove = () => typeof Element !== 'undefined' && 'moveBefore' in Element.prototype;

export function spareFrame(url: string, timeoutMs?: number): SpareFrame {
  let spare: Promise<SandboxedFrame | undefined> | undefined;
  let scheduled = false;

  function open() {
    scheduled = false;
    const opened = openFrame({
      url,
      parent: document.body,
      hidden: true,
      verify: true,
      ...(timeoutMs !== undefined && { timeoutMs }),
      onReload: () => void discard(),
    }).catch(() => {
      if (spare === opened) spare = undefined;
      return undefined;
    });
    spare = opened;

    /** It loaded a second document, which was not tested. */
    async function discard() {
      if (spare === opened) spare = undefined;
      (await opened)?.remove();
    }
  }

  return {
    prepare() {
      if (spare || scheduled || !canMove()) return;
      scheduled = true;
      requestIdleCallback(open, { timeout: 2000 });
    },
    async take() {
      const taken = spare;
      spare = undefined;
      const frame = await taken;
      return frame?.element.isConnected ? frame : undefined;
    },
  };
}
