// The host's side of a sandboxed iframe.
import { SdkError, type Manifest } from '@sandook/sdk';
import { FRAME_CSP } from './headers.js';

/** How long a served document may take to say it is ready. */
export const FRAME_TIMEOUT_MS = 10_000;

/** Permissions Policy features the iframe gets, only as far as the manifest asks. */
export function allowAttribute(frame: Manifest['frame']): string {
  return [frame?.isolated && 'cross-origin-isolated', frame?.clipboardWrite && 'clipboard-write']
    .filter(Boolean)
    .join('; ');
}

export interface SandboxedFrame {
  element: HTMLIFrameElement;
  /** Waits for the next message from this frame of the given type. */
  next(type: string, timeoutMs?: number): Promise<Record<string, unknown>>;
  post(message: unknown, transfer?: Transferable[]): void;
  /** Shows the frame in another element without loading it again. False if that cannot be done. */
  moveTo(parent: Element, options: { title: string; onReload: () => void }): boolean;
  remove(): void;
}

/** Appends a sandboxed iframe and resolves once its document says it is ready. */
export async function openFrame(options: {
  url: string;
  parent: Element;
  allow?: string;
  title?: string;
  hidden?: boolean;
  /** The frame loaded a second document. The new one is given nothing. */
  onReload?: () => void;
  timeoutMs?: number;
  /** The plugin frame: refuse it unless it reports that it is contained. */
  verify?: boolean;
}): Promise<SandboxedFrame> {
  const element = document.createElement('iframe');
  element.setAttribute('sandbox', 'allow-scripts');
  if (options.allow) element.setAttribute('allow', options.allow);
  element.title = options.title ?? '';
  element.hidden = options.hidden ?? false;
  element.style.cssText = 'border:0;width:100%;height:100%';

  let { onReload } = options;
  const frame: SandboxedFrame = {
    element,
    next(type, timeoutMs = FRAME_TIMEOUT_MS) {
      return new Promise((resolve, reject) => {
        const done = () => {
          removeEventListener('message', receive);
          clearTimeout(timer);
        };
        const receive = (event: MessageEvent) => {
          const data = event.data as Record<string, unknown> | null;
          if (event.source !== element.contentWindow || data?.type !== type) return;
          done();
          resolve(data);
        };
        const timer = setTimeout(() => {
          done();
          // Offline with the document gone from the cache, say.
          reject(
            new SdkError(
              'unsupported',
              'The plugin frame could not be loaded. If you are offline, connect and try again.',
            ),
          );
        }, timeoutMs);
        addEventListener('message', receive);
      });
    },
    // An opaque origin cannot be named, hence "*".
    post: (message, transfer = []) => element.contentWindow?.postMessage(message, '*', transfer),
    moveTo(parent, moved) {
      try {
        parent.moveBefore(element, null);
      } catch {
        // The new place is not in the page any more, say.
        return false;
      }
      element.title = moved.title;
      element.hidden = false;
      onReload = moved.onReload;
      return true;
    },
    remove: () => element.remove(),
  };

  let loads = 0;
  element.addEventListener('load', () => {
    if (++loads > 1) onReload?.();
  });
  element.src = options.url;
  const ready = frame.next('sandook:ready', options.timeoutMs);
  options.parent.append(element);
  try {
    const { csp, sealed } = await ready;
    if (options.verify && (csp !== FRAME_CSP || sealed !== true)) {
      throw new SdkError('unsupported', 'The plugin frame arrived without its protection.');
    }
  } catch (error) {
    frame.remove();
    throw error;
  }
  return frame;
}
