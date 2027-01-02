import type { ModelState } from '@sandook/core';

type Task = ModelState['task'];

interface TaskText {
  /** Heads the task's own group in settings. */
  title: string;
  description: string;
  /** Completes "Download a model to ..." and "Scan needs a model to ...". */
  short: string;
  purpose: string;
  /** What the parts of these models are. */
  parts: string;
}

/** What the shell says about each task. Settings shows a group for each, in this order. */
export const MODEL_TASKS: Record<Task, TaskText> = {
  ocr: {
    title: 'Reading text',
    description: 'Apps use the selected model to read text from PDFs and pictures.',
    short: 'read text',
    purpose: 'read text from PDFs and pictures',
    parts: 'languages',
  },
};

export const TASK_ORDER = Object.keys(MODEL_TASKS) as Task[];
