// `Core.watch`, and telling other tabs that the installed apps changed.
import type { CoreTopic } from '../core.js';

export function createTopics(name: string) {
  const watchers = new Set<(topic: CoreTopic) => void>();
  const channel = new BroadcastChannel(`${name}:apps`);

  const emit = (...topics: CoreTopic[]) => {
    for (const topic of topics) {
      for (const watcher of watchers) {
        try {
          watcher(topic);
        } catch (error) {
          console.error(error);
        }
      }
    }
  };

  return {
    emit,
    watch(fn: (topic: CoreTopic) => void) {
      watchers.add(fn);
      return () => void watchers.delete(fn);
    },
    tellOtherTabs: () => channel.postMessage('apps'),
    onOtherTab(fn: () => void) {
      channel.onmessage = fn;
    },
    close: () => channel.close(),
  };
}
