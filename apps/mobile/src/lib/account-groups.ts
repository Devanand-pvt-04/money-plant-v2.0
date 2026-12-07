import type { AccountBalance } from './ledger';

export type GroupKey = 'bank' | 'cash' | 'other' | 'debts';

export interface AccountGroup {
  key: GroupKey;
  title: string;
  has: (b: AccountBalance) => boolean;
}

const PLAIN = new Set(['bank', 'cash', 'wallet']);

/**
 * NW-1, NW-4 (decision 0015): the groups on Accounts, in order. Custom types
 * (ACC-6) go by their class. Mutual funds, stocks, deposits and savings
 * schemes get groups of their own when they move over from v1; until then
 * they sit in Other at their balance.
 */
export const GROUPS: readonly AccountGroup[] = [
  { key: 'bank', title: 'Bank accounts', has: (b) => b.account.type === 'bank' },
  { key: 'cash', title: 'Cash and wallets', has: (b) => b.account.type === 'cash' || b.account.type === 'wallet' },
  { key: 'other', title: 'Other', has: (b) => !b.liability && !PLAIN.has(b.account.type) },
  { key: 'debts', title: 'Cards and loans', has: (b) => b.liability },
];
