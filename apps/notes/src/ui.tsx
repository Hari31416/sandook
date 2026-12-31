import { defineUi, type Sdk } from '@sandook/sdk';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { NotesApp } from './notes-app';
import { createNoteSaver, type NoteSaver } from './saver';

// Keep one saver per Sdk instance so saves started before unmount keep draining.
const savers = new WeakMap<Sdk, NoteSaver>();

function getSaver(sdk: Sdk): NoteSaver {
  let saver = savers.get(sdk);
  if (!saver) {
    saver = createNoteSaver(sdk);
    savers.set(sdk, saver);
  }
  return saver;
}

export default defineUi({
  mount(root, sdk) {
    // Render into a dedicated child element so the shell clearing `root` cannot race with React unmount.
    const host = document.createElement('div');
    host.className = 'flex h-full min-h-0 flex-1 flex-col';
    root.appendChild(host);

    const saver = getSaver(sdk);
    const reactRoot = createRoot(host);
    reactRoot.render(
      <StrictMode>
        <NotesApp sdk={sdk} saver={saver} />
      </StrictMode>,
    );
    return () => {
      saver.flushAll();
      reactRoot.unmount();
      host.remove();
    };
  },
});
