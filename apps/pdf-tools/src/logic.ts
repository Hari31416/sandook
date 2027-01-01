import { defineLogic } from '@sandook/sdk';
import { openRoute } from '@sandook/ui';

export default defineLogic({
  actions: {
    // Delivering the files already gave this app access to them.
    open: async (items) => ({
      open: openRoute(items.flatMap((item) => (item.kind === 'file' ? [item.fileId] : []))),
    }),
  },
});
