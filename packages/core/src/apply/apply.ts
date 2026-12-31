// Record states from outside: a restore now, sync later.
import { SdkError } from '@sandook/sdk';
import { latestClock } from '../clock.js';
import type { Context } from '../context.js';
import { readDevice, saveDevice } from '../device.js';
import { toJson } from '../json.js';
import { isRecordState } from '../merge/shape.js';
import type { RecordState } from '../merge/state.js';
import { commit, type AppOutcome } from './commit.js';
import { prepare, type Prepared } from './prepare.js';

/** Far above a real state, which holds a few records' worth of data at most. */
const MAX_STATE_BYTES = 64 * 1024 * 1024;

export interface ApplyResult {
  apps: AppOutcome[];
}

export interface ApplyOptions {
  /** Report what would happen and change nothing. */
  dryRun?: boolean;
}

/** Rejects with `invalid`, changing nothing, if any input is not a record state. */
export async function applyStates(
  context: Context,
  inputs: unknown[],
  { dryRun = false }: ApplyOptions = {},
): Promise<ApplyResult> {
  const states = inputs.map((input): RecordState => {
    const copy = toJson(input, MAX_STATE_BYTES);
    if (!isRecordState(copy)) throw new SdkError('invalid', 'this is not a record state');
    return copy;
  });
  const prepared: Prepared[] = [];
  for (const state of states) prepared.push(await prepare(context, state));

  const { db } = context;
  const mode = dryRun ? 'r' : 'rw';
  const { apps, changed } = await db.transaction(mode, db.records, db.held, db.meta, async () => {
    const outcome = await commit(context, prepared, dryRun);
    if (!dryRun) {
      const device = await readDevice(db);
      device.clock = latestClock(device.clock, outcome.clock);
      await saveDevice(db, device);
    }
    return outcome;
  });
  if (!dryRun) context.changes.emit(changed.list());
  return { apps };
}
