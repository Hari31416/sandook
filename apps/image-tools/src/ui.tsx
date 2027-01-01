import { defineUi } from '@sandook/sdk';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ImageTools } from './image-tools';

export default defineUi({
  mount(root, sdk) {
    // A child of its own, so the shell clearing `root` cannot race with React unmounting.
    const host = document.createElement('div');
    host.className = 'h-full min-h-0 flex-1 overflow-y-auto';
    root.appendChild(host);
    const reactRoot = createRoot(host);
    reactRoot.render(
      <StrictMode>
        <ImageTools sdk={sdk} />
      </StrictMode>,
    );
    return () => {
      reactRoot.unmount();
      host.remove();
    };
  },
});
