import type { RowType } from './values';

/** Something only the person can settle. Thrown while reading, and shown as one question in plain words. */
export type Question =
  | { kind: 'dateOrder'; options: { order: 'dmy' | 'mdy'; date: string }[]; sample: string }
  | { kind: 'decimal'; sample: string }
  | { kind: 'types'; values: { value: string; count: number; example: string }[] }
  | { kind: 'balances'; lines: string[] }
  | { kind: 'currency'; sample: string; options: string[] }
  | { kind: 'direction'; examples: string[] }
  | { kind: 'column'; field: 'date' | 'amount'; options: { column: string; examples: string[] }[] };
export class Ask extends Error {
  constructor(readonly question: Question, message: string) { super(message); }
}
export type TypeAnswer = RowType | 'skip';
