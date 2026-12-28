import { describe, expect, it } from 'vitest';
import {
  fromRemoteBudget,
  fromRemoteBudgetCarry,
  fromRemoteRecurring,
  fromRemoteDeposit,
  fromRemoteHolding,
  toRemoteHolding,
  toRemoteSipConfirmation,
  toRemoteDispute,
  toRemoteGoal,
  fromRemoteGoal,
  toRemoteGoalAside,
  fromRemoteGoalAside,
  fromRemoteDispute,
  fromRemoteSipConfirmation,
  toRemoteDeposit,
  toRemoteRecurring,
  fromRemoteRule,
  toRemoteBudget,
  toRemoteBudgetCarry,
  toRemoteRule,
  fromRemoteAccount,
  fromRemoteTransaction,
  isLater,
  newSince,
  nextCursor,
  toRemoteAccount,
  toTransactionPush,
  fromRemoteItemLink,
  fromRemoteSharedItem,
  toRemoteItemLink,
  toRemoteSharedItem,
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

describe('budget mapping', () => {
  it('stores months as the first day of the month on the server', () => {
    const local = {
      id: 'b-1',
      month: '2026-10',
      categoryAccountId: null,
      limitPaise: 5000000,
      createdAt: '2026-10-22T10:00:00.000Z',
      updatedAt: null,
      deletedAt: null,
      dirty: 1,
      rev: 0,
    };
    const remote = toRemoteBudget(local);
    expect(remote.month).toBe('2026-10-01');
    const back = fromRemoteBudget({ ...remote, user_id: 'u', updated_at: '2026-10-22T10:00:01+00:00', limit_paise: '5000000' as unknown as number });
    expect(back).toMatchObject({ month: '2026-10', limitPaise: 5000000, dirty: 0 });
  });

  it('keeps a default budget without a month', () => {
    const remote = toRemoteBudget({ id: 'b-2', month: null, categoryAccountId: 'food', limitPaise: 300000, createdAt: '2026-10-22T10:00:00.000Z', updatedAt: null, deletedAt: null, dirty: 1, rev: 0 });
    expect(remote.month).toBeNull();
    expect(fromRemoteBudget({ ...remote, user_id: 'u', updated_at: '2026-10-22T10:00:01+00:00' }).month).toBeNull();
  });
});

describe('budget carry mapping (BUD-5)', () => {
  it('keeps the sign and stores the month as its first day', () => {
    const remote = toRemoteBudgetCarry({ id: 'c-1', month: '2026-11', categoryAccountId: 'fuel', amountPaise: -120000, spreadMonths: 3, stoppedFrom: '2027-01', continuesId: null, createdAt: '2026-11-01T04:00:00.000Z', updatedAt: null, deletedAt: null, dirty: 1, rev: 2 });
    expect(remote).toMatchObject({ month: '2026-11-01', amount_paise: -120000, spread_months: 3, stopped_from: '2027-01-01' });
    const back = fromRemoteBudgetCarry({ ...remote, user_id: 'u', updated_at: '2026-11-01T04:00:01+00:00', amount_paise: '-120000' as unknown as number });
    expect(back).toMatchObject({ month: '2026-11', amountPaise: -120000, spreadMonths: 3, stoppedFrom: '2027-01', dirty: 0 });
  });
});

describe('rule mapping', () => {
  it('sends match as JSON and booleans as booleans', () => {
    const remote = toRemoteRule({
      id: 'r-1',
      kind: 'pattern',
      status: 'proposed',
      match: '{"kind":"pattern","minAmount":1500}',
      categoryAccountId: 'cat',
      autoConfirm: 0,
      hits: 2,
      misses: 0,
      note: 'Office lunch',
      createdAt: '2026-10-22T10:00:00.000Z',
      updatedAt: null,
      deletedAt: null,
      dirty: 1,
      rev: 0,
    });
    expect(remote).toMatchObject({ match: { kind: 'pattern', minAmount: 1500 }, auto_confirm: false, note: 'Office lunch' });
    expect(fromRemoteRule({ ...remote, user_id: 'u', updated_at: 'x' }).match).toBe('{"kind":"pattern","minAmount":1500}');
    expect(fromRemoteRule({ ...remote, user_id: 'u', updated_at: 'x' }).note).toBe('Office lunch');
  });
});

describe('recurring mapping', () => {
  it('keeps the due date as a plain date and amounts as integers', () => {
    const local = {
      id: 'rec-1',
      name: 'Netflix',
      vpa: null,
      merchant: 'netflix',
      amountPaise: 64900,
      currency: 'INR',
      cadence: 'monthly' as const,
      anchorDay: 25,
      nextDue: '2026-10-25',
      accountId: 'card',
      categoryAccountId: null,
      status: 'active' as const,
      origin: 'pre_debit' as const,
      mandateRef: 'SI1234567890',
      lastPaidAt: '2026-09-25T06:30:00.000Z',
      lastTransactionId: 'tx-1',
      notPaidBy: '["tx-0"]',
      createdAt: '2026-10-23T10:00:00.000Z',
      updatedAt: null,
      deletedAt: null,
      dirty: 1,
      rev: 3,
    };
    const remote = toRemoteRecurring(local);
    expect(remote).toMatchObject({ next_due: '2026-10-25', amount_paise: 64900, anchor_day: 25, not_paid_by: ['tx-0'] });
    const back = fromRemoteRecurring({
      ...remote,
      user_id: 'u',
      updated_at: '2026-10-23T10:00:01+00:00',
      amount_paise: '64900' as unknown as number,
      last_paid_at: '2026-09-25T06:30:00+00:00',
    });
    expect(back).toEqual({ ...local, updatedAt: '2026-10-23T10:00:01+00:00', dirty: 0, rev: 0 });
  });
});

describe('shared items (decision 0026)', () => {
  it('sends only what the creator writes and keeps a pending answer local', () => {
    const local = {
      id: 'i-1', userId: 'u', kind: 'share' as const, flow: 'to_them' as const, amountPaise: 60_000, currency: 'INR', occurredOn: '2026-11-13',
      reason: 'Dinner', categoryName: 'Food', groupRef: null, settledOutside: false, counterpartyEmail: 'bala@example.com', counterpartyUserId: 'b',
      answer: 'accepted' as const, answeredAt: '2026-11-13T10:00:00.000Z', myAnswer: null, createdAt: '2026-11-13T09:00:00.000Z',
      updatedAt: null, deletedAt: null, dirty: 1, rev: 1,
    };
    const remote = toRemoteSharedItem(local);
    expect(remote).not.toHaveProperty('answer');
    expect(remote).not.toHaveProperty('counterparty_user_id');
    expect(remote).toMatchObject({ kind: 'share', flow: 'to_them', amount_paise: 60_000, counterparty_email: 'bala@example.com' });
    const back = fromRemoteSharedItem({
      ...remote,
      user_id: 'u',
      amount_paise: '60000' as unknown as number,
      counterparty_user_id: 'b',
      answer: 'accepted',
      answered_at: '2026-11-13T10:00:00+00:00',
      created_at: '2026-11-13T09:00:00+00:00',
      updated_at: '2026-11-13T10:00:01+00:00',
    });
    expect(back).toEqual({ ...local, updatedAt: '2026-11-13T10:00:01+00:00', dirty: 0, rev: 0 });
  });

  it('carries a repayment settled another way, and reads one from an older phone as not', () => {
    const base = {
      id: 'i-2', user_id: 'u', kind: 'repayment' as const, flow: 'to_me' as const, amount_paise: 25_300, currency: 'INR', occurred_on: '2026-11-13',
      reason: null, category_name: null, group_ref: null, counterparty_email: null, counterparty_user_id: null, answer: null, answered_at: null,
      created_at: '2026-11-13T09:00:00+00:00', updated_at: '2026-11-13T09:00:00+00:00', deleted_at: null,
    };
    const settled = fromRemoteSharedItem({ ...base, settled_outside: true });
    expect(settled.settledOutside).toBe(true);
    expect(toRemoteSharedItem(settled)).toMatchObject({ settled_outside: true });
    expect(fromRemoteSharedItem(base).settledOutside).toBe(false);
  });

  it('round-trips a link with what its entry carries', () => {
    const local = {
      id: 'l-1', itemId: 'i-1', personAccountId: 'p', transactionId: 't', linkedKind: 'loan' as const, linkedFlow: 'to_me' as const,
      linkedPaise: 50_000, linkedCurrency: 'INR', createdAt: '2026-11-13T09:00:00.000Z', updatedAt: null, deletedAt: null, dirty: 1, rev: 2,
    };
    const remote = toRemoteItemLink(local);
    const back = fromRemoteItemLink({ ...remote, user_id: 'u', linked_paise: '50000' as unknown as number, updated_at: 'x', created_at: '2026-11-13T09:00:00+00:00' });
    expect(back).toEqual({ ...local, updatedAt: 'x', dirty: 0, rev: 0 });
  });
});

describe('deposit mapping', () => {
  it('keeps dates plain and the rate and amount as integers', () => {
    const local = {
      id: 'dep-1',
      accountId: 'rd-account',
      kind: 'rd' as const,
      amountPaise: 1_200_000,
      rateBp: 750,
      startDate: '2026-04-01',
      maturityDate: '2027-04-01',
      payout: 'reinvest' as const,
      paidFromAccountId: 'icici',
      payee: 'ACME FINANCE',
      closedAt: null,
      createdAt: '2026-10-25T10:00:00.000Z',
      updatedAt: null,
      deletedAt: null,
      dirty: 1,
      rev: 2,
    };
    const remote = toRemoteDeposit(local);
    expect(remote).toMatchObject({ amount_paise: 1_200_000, rate_bp: 750, start_date: '2026-04-01', payee: 'ACME FINANCE' });
    const back = fromRemoteDeposit({
      ...remote,
      user_id: 'u',
      updated_at: '2026-10-25T10:00:01+00:00',
      amount_paise: '1200000' as unknown as number,
      created_at: '2026-10-25T10:00:00+00:00',
    });
    expect(back).toEqual({ ...local, updatedAt: '2026-10-25T10:00:01+00:00', dirty: 0, rev: 0 });
  });
});

describe('holding mapping', () => {
  it('turns bigint strings back into numbers and keeps nulls', () => {
    const local = {
      id: 'h-1',
      accountId: 'fund-account',
      scheme: 'Parag Parikh Flexi Cap Fund - Direct Plan - Growth',
      isin: 'INF879O01027',
      amfiCode: '122639',
      folio: '12345678',
      amc: 'PPFAS Mutual Fund',
      unitsE4: 1_234_560,
      costPaise: 5_000_000,
      navE4: 812_345,
      navDate: '2026-09-30',
      asOf: '2026-09-30',
      sipPaise: null,
      sipDay: null,
      kind: 'fund' as const,
      symbol: null,
      costKnown: 1,
      sipUserSet: 0,
      createdAt: '2026-10-25T10:00:00.000Z',
      updatedAt: null,
      deletedAt: null,
      dirty: 1,
      rev: 1,
    };
    const remote = toRemoteHolding(local);
    expect(remote).toMatchObject({ units_e4: 1_234_560, amfi_code: '122639', as_of: '2026-09-30', sip_paise: null });
    const back = fromRemoteHolding({
      ...remote,
      user_id: 'u',
      updated_at: '2026-10-25T10:00:01+00:00',
      units_e4: '1234560' as unknown as number,
      nav_e4: '812345' as unknown as number,
      created_at: '2026-10-25T10:00:00+00:00',
    });
    expect(back).toEqual({ ...local, updatedAt: '2026-10-25T10:00:01+00:00', dirty: 0, rev: 0 });
  });

  it('keeps a share whose cost the user has not added', () => {
    const remote = toRemoteHolding({
      id: 'h-2', accountId: 'demat', scheme: 'EXAMPLE INDUSTRIES LTD', isin: 'INE000A01011', amfiCode: null, folio: null, amc: null,
      unitsE4: 100_000, costPaise: 1_200_500, navE4: 12_005_000, navDate: '2026-10-31', asOf: '2026-10-31', sipPaise: null, sipDay: null,
      kind: 'share', symbol: 'EXAMPLE', costKnown: 0, sipUserSet: 0, createdAt: '2026-11-03T10:00:00.000Z', updatedAt: null, deletedAt: null, dirty: 1, rev: 1,
    });
    expect(remote).toMatchObject({ kind: 'share', symbol: 'EXAMPLE', cost_known: false });
    const back = fromRemoteHolding({ ...remote, user_id: 'u', updated_at: '2026-11-03T10:00:01+00:00' });
    expect(back).toMatchObject({ kind: 'share', costKnown: 0 });
  });
});

describe('SIP confirmation mapping (decision 0054)', () => {
  it('round-trips units as numbers and keeps a NAV day without units', () => {
    const local = {
      id: 'c-1',
      transactionId: 't-1',
      accountId: 'fund-account',
      navDate: '2026-12-16',
      unitsE4: 123_410,
      createdAt: '2026-12-16T10:00:00.000Z',
      updatedAt: null,
      deletedAt: null,
      dirty: 1,
      rev: 1,
    };
    const remote = toRemoteSipConfirmation(local);
    expect(remote).toMatchObject({ transaction_id: 't-1', nav_date: '2026-12-16', units_e4: 123_410 });
    const back = fromRemoteSipConfirmation({ ...remote, user_id: 'u', updated_at: '2026-12-16T10:00:01+00:00', units_e4: '123410' as unknown as number, created_at: '2026-12-16T10:00:00+00:00' });
    expect(back).toEqual({ ...local, updatedAt: '2026-12-16T10:00:01+00:00', dirty: 0, rev: 0 });
    expect(fromRemoteSipConfirmation({ ...remote, units_e4: null, user_id: 'u', updated_at: 'x' }).unitsE4).toBeNull();
  });
});

describe('dispute mapping (HOME-7, decision 0064)', () => {
  it('round-trips steps as an object and keeps reference numbers', () => {
    const local = {
      id: 'd-1',
      transactionId: 't-1',
      reportedAt: '2026-12-28T02:20:00.000Z',
      steps: '{"block":"2026-12-28T02:25:00.000Z"}',
      bankRef: 'CMP123',
      cyberRef: null,
      state: 'open' as const,
      createdAt: '2026-12-28T02:20:00.000Z',
      updatedAt: null,
      deletedAt: null,
      dirty: 1,
      rev: 1,
    };
    const remote = toRemoteDispute(local);
    expect(remote).toMatchObject({ transaction_id: 't-1', steps: { block: '2026-12-28T02:25:00.000Z' }, bank_ref: 'CMP123' });
    const back = fromRemoteDispute({ ...remote, user_id: 'u', updated_at: '2026-12-28T02:20:01+00:00', created_at: '2026-12-28T02:20:00+00:00', reported_at: '2026-12-28T02:20:00+00:00' });
    expect(back).toEqual({ ...local, updatedAt: '2026-12-28T02:20:01+00:00', dirty: 0, rev: 0 });
    expect(toRemoteDispute({ ...local, steps: 'broken' }).steps).toEqual({});
    expect(fromRemoteDispute({ ...remote, state: 'weird' as never, user_id: 'u', updated_at: 'x' }).state).toBe('open');
  });
});

describe('goal mapping (BUD-7, decision 0064)', () => {
  it('round-trips a yearly cost and a set-aside', () => {
    const goal = {
      id: 'g-1', name: 'Car insurance', kind: 'yearly' as const, targetPaise: 1_800_000, currency: 'INR', dueOn: null, dueMonth: 8, dueDay: 10,
      accountId: null, paused: 0, createdAt: '2026-12-28T10:00:00.000Z', updatedAt: null, deletedAt: null, dirty: 1, rev: 1,
    };
    const remote = toRemoteGoal(goal);
    expect(remote).toMatchObject({ kind: 'yearly', target_paise: 1_800_000, due_month: 8, paused: false });
    expect(fromRemoteGoal({ ...remote, user_id: 'u', updated_at: 'x', target_paise: '1800000' as unknown as number })).toEqual({ ...goal, updatedAt: 'x', dirty: 0, rev: 0 });
    const aside = { id: 'a-1', goalId: 'g-1', month: '2026-12-01', amountPaise: -150_000, createdAt: '2026-12-28T10:00:00.000Z', updatedAt: null, deletedAt: null, dirty: 1, rev: 1 };
    const back = fromRemoteGoalAside({ ...toRemoteGoalAside(aside), user_id: 'u', updated_at: 'x' });
    expect(back).toEqual({ ...aside, updatedAt: 'x', dirty: 0, rev: 0 });
  });
});
