import type { AccountType } from '@money-plant/core';
import type { AccountBalance } from './ledger';

export type GroupKey = 'funds' | 'bank' | 'stocks' | 'deposits' | 'schemes' | 'cash' | 'other' | 'debts';

export interface AccountGroup {
  key: GroupKey;
  title: string;
  /** Investment groups open a page of their own with what they're worth and how they're doing. */
  page: boolean;
  has: (b: AccountBalance) => boolean;
}

const is = (...types: AccountType[]) => (b: AccountBalance) => !b.liability && types.includes(b.account.type);

/** NW-1, NW-4 (decision 0015): the groups on Accounts, in order. Custom types (ACC-6) go by their class. */
export const GROUPS: readonly AccountGroup[] = [
  { key: 'funds', title: 'Mutual funds', page: true, has: is('mutual_fund') },
  { key: 'bank', title: 'Bank accounts', page: false, has: is('bank') },
  { key: 'stocks', title: 'Stocks', page: true, has: is('stock') },
  { key: 'deposits', title: 'Deposits', page: true, has: is('fd', 'rd') },
  { key: 'schemes', title: 'Retirement and savings schemes', page: true, has: is('nps', 'savings_scheme') },
  { key: 'cash', title: 'Cash and wallets', page: false, has: is('cash', 'wallet') },
  { key: 'other', title: 'Other investments', page: false, has: is('custom') },
  { key: 'debts', title: 'Cards and loans', page: false, has: (b) => b.liability },
];

export const groupOf = (b: AccountBalance): AccountGroup | undefined => GROUPS.find((g) => g.has(b));
export const isGroupKey = (value: string | undefined): value is GroupKey => GROUPS.some((g) => g.key === value);
