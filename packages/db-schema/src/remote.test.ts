import { describe, expect, it } from 'vitest';
import {
  fromRemoteAccount,
  fromRemoteTransaction,
  isLater,
  newSince,
  nextCursor,
  toRemoteAccount,
  toTransactionPush,
  type RemoteAccount,
} from './remote';


const remote: RemoteAccount = {
  id: '6f1c2a3e-0000-4000-8000-000000000001',
  user_id: 'user-1',
  type: 'bank',
  name: 'HDFC savings',
  institution: 'HDFC Bank',
  last4: '1234',
  currency: 'INR',
  opening_balance_paise: 1250000,
  account_type_id: null,
  parent_id: null,
  category_key: null,
  icon: null,
  vpa: null,
  email: null,
  created_at: '2026-10-21T10:00:00.000Z',
  updated_at: '2026-10-21T10:05:00.000Z',
  deleted_at: null,
};

describe('account mapping', () => {
  it('round-trips through the local shape without server-owned fields', () => {
    const local = fromRemoteAccount(remote);
    expect(local.dirty).toBe(0);
    expect(local.openingBalancePaise).toBe(1250000);
    const write = toRemoteAccount(local);
    expect(write).not.toHaveProperty('user_id');
    expect(write).not.toHaveProperty('updated_at');
    expect(write.name).toBe('HDFC savings');
  });

  it('accepts bigint columns returned as strings', () => {
    const local = fromRemoteAccount({
      ...remote,
      opening_balance_paise: '900' as unknown as number,
    });
    expect(local.openingBalancePaise).toBe(900);
  });
});

describe('newSince', () => {
  it('does not count rows at the cursor, which every pull brings again', () => {
    const cursor = '2026-10-21T11:00:00.1234+00:00';
    const rows = [{ updated_at: cursor }, { updated_at: '2026-10-21T11:00:00.12345+00:00' }, { updated_at: '2026-10-21T11:00:01+00:00' }];
    expect(newSince(rows, cursor)).toBe(2);
    expect(newSince([{ updated_at: cursor }], cursor)).toBe(0);
    expect(newSince(rows, null)).toBe(3);
  });

  it('tells apart times in the same millisecond', () => {
    expect(isLater('2026-10-21T11:00:00.123456+00:00', '2026-10-21T11:00:00.1234+00:00')).toBe(true);
    expect(isLater('2026-10-21T11:00:00.1234+00:00', '2026-10-21T11:00:00.123456+00:00')).toBe(false);
    expect(nextCursor([{ updated_at: '2026-10-21T11:00:00.1234+00:00' }, { updated_at: '2026-10-21T11:00:00.123456+00:00' }], null)).toBe('2026-10-21T11:00:00.123456+00:00');
  });
});

describe('nextCursor', () => {
  it('keeps the latest timestamp', () => {
    const rows = [
      { ...remote, updated_at: '2026-10-21T10:05:00.000Z' },
      { ...remote, updated_at: '2026-10-21T11:00:00+00:00' },
      { ...remote, updated_at: '2026-10-21T09:00:00.000Z' },
    ];
    expect(nextCursor(rows, '2026-10-20T00:00:00.000Z')).toBe('2026-10-21T11:00:00+00:00');
  });

  it('keeps the previous cursor when nothing is newer', () => {
    expect(nextCursor([], '2026-10-20T00:00:00.000Z')).toBe('2026-10-20T00:00:00.000Z');
    expect(nextCursor([], null)).toBeNull();
  });
});

describe('transaction push', () => {
  const tx = {
    id: 'tx-1',
    occurredAt: '2026-10-21T10:00:00.000Z',
    counterparty: 'SWIGGY',
    kind: 'expense' as const,
    status: 'confirmed' as const,
    confidence: 0.95,
    reviewReason: null,
    categoryReason: 'user',
    categoryRuleId: null,
    userSetFields: '["category"]',
    note: 'Team lunch',
    splitGroupId: 'group-1',
    createdAt: '2026-10-21T10:00:01.000Z',
    updatedAt: null,
    deletedAt: null,
    dirty: 1,
    rev: 3,
  };
  const postingRows = [
    { id: 'p-1', transactionId: 'tx-1', accountId: 'hdfc', amountPaise: -45000, currency: 'INR', createdAt: tx.createdAt },
    { id: 'p-2', transactionId: 'tx-1', accountId: 'food', amountPaise: 45000, currency: 'INR', createdAt: tx.createdAt },
  ];
  const sourceRows = [
    {
      id: 's-1',
      transactionId: 'tx-1',
      kind: 'sms',
      sender: 'HDFCBK',
      externalRef: '629412345678',
      fingerprint: 'abc',
      parsedFields: JSON.stringify({ amount: 45000, direction: 'debit' }),
      receivedAt: tx.occurredAt,
      confidence: 0.95,
      rawText: 'Sent Rs.450.00 From HDFC Bank A/C *1234 To SWIGGY',
      createdAt: tx.createdAt,
    },
  ];

  it('never includes the raw message text', () => {
    const payload = toTransactionPush(tx, postingRows, sourceRows);
    const json = JSON.stringify(payload);
    expect(json).not.toContain('raw');
    expect(json).not.toContain('Sent Rs.450.00');
    expect(payload.postings.map((p) => p.currency)).toEqual(['INR', 'INR']);
    expect(payload.sources[0]!.parsed_fields).toEqual({ amount: 45000, direction: 'debit' });
    expect(payload).toMatchObject({ category_reason: 'user', user_set_fields: ['category'], note: 'Team lunch', split_group_id: 'group-1' });
  });

  it('round-trips a pulled transaction, dropping deleted postings', () => {
    const pulled = fromRemoteTransaction({
      id: 'tx-1',
      user_id: 'user-1',
      occurred_at: tx.occurredAt,
      counterparty: 'SWIGGY',
      kind: 'expense',
      status: 'confirmed',
      confidence: 0.95,
      review_reason: null,
      category_reason: 'dictionary',
      category_rule_id: null,
      user_set_fields: ['counterparty'],
      note: null,
      created_at: tx.createdAt,
      updated_at: '2026-10-21T10:05:00.000Z',
      deleted_at: null,
      postings: [
        { id: 'p-1', transaction_id: 'tx-1', account_id: 'hdfc', amount_paise: '-45000' as unknown as number, created_at: tx.createdAt, deleted_at: null },
        { id: 'p-2', transaction_id: 'tx-1', account_id: 'food', amount_paise: 45000, currency: 'USD', created_at: tx.createdAt, deleted_at: null },
        { id: 'p-old', transaction_id: 'tx-1', account_id: 'misc', amount_paise: 45000, created_at: tx.createdAt, deleted_at: '2026-10-21T10:04:00.000Z' },
      ],
      sources: [],
    });
    expect(pulled.postings.map((p) => p.amountPaise)).toEqual([-45000, 45000]);
    // Postings from before the currencies migration have no currency: they are INR (decision 0017).
    expect(pulled.postings.map((p) => p.currency)).toEqual(['INR', 'USD']);
    expect(pulled.transaction.dirty).toBe(0);
    expect(pulled.transaction.userSetFields).toBe('["counterparty"]');
    // Rows from before group expenses have no split_group_id.
    expect(pulled.transaction.splitGroupId).toBeNull();
  });
});
