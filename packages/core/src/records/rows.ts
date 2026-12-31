import { byteLength, own } from '../json.js';
import type { State } from '../merge/state.js';
import { view } from '../merge/view.js';
import type { IndexKey, IndexValue, Row } from './db.js';

export function indexValue(value: unknown): IndexValue | undefined {
  if (value === null) return [0, 0];
  if (typeof value === 'boolean') return [1, Number(value)];
  if (typeof value === 'number') return [2, value];
  if (typeof value === 'string') return [3, value];
  return undefined;
}

export interface RowInput {
  app: string;
  collection: string;
  id: string;
  state: State;
  others?: State[] | undefined;
  checked?: boolean | undefined;
  rev: string;
  /** The collection's declared indexes, if an installed app declares it. */
  indexes?: string[] | undefined;
  unchecked?: boolean;
}

/** Every state stored for a record. */
export const rowStates = (row: Pick<Row, 'state' | 'others'>): State[] => [
  row.state,
  ...(row.others ?? []),
];

export function makeRow({ indexes = [], unchecked, others, checked, ...input }: RowInput): Row {
  const { app, collection, id, state } = input;
  const shown = view(state);
  const keys: IndexKey[] = [];
  if (shown) {
    keys.push([app, collection, '', 0, 0, id]);
    for (const field of indexes) {
      const value = indexValue(own(shown.data, field));
      if (value) keys.push([app, collection, field, ...value, id]);
    }
  }
  return {
    ...input,
    keys,
    bytes: rowStates({ state, ...(others && { others }) }).reduce(
      (sum, each) => sum + byteLength(JSON.stringify(each)),
      0,
    ),
    ...(others?.length && { others }),
    ...(checked && { checked: true as const }),
    ...(shown?.conflict && { conflict: 1 as const }),
    ...(unchecked && { unchecked: app }),
  };
}
