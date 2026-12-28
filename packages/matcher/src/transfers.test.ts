import { describe, expect, it } from 'vitest';
import { normaliseSender, parseSms } from '@money-plant/parser';
import { MemoryStore } from './memory-store';
import { checkTransaction, ingestSms, type PipelineContext } from './pipeline';
import { splitTransfer } from './transfers';

function setup(extra: Partial<PipelineContext> = {}) {
  const store = new MemoryStore();
  let n = 0;
  const ctx: PipelineContext = { store, newId: () => `id-${n++}`, ...extra };
  const sms = async (sender: string, body: string, receivedAt: string) => {
    const result = parseSms({ sender, body });
    if (result.status !== 'parsed') throw new Error(`not parsed: ${result.status}`);
    return ingestSms(ctx, { parsed: result.transaction, sender: normaliseSender(sender), receivedAt, fingerprint: `${sender}|${receivedAt}`, rawText: body });
  };
  return { store, ctx, sms };
}

const HDFC_SENT = (amount: string, to: string, ref: string) =>
  `Sent Rs.${amount}\nFrom HDFC Bank A/C *1234\nTo ${to}\nOn 21/10/26\nRef ${ref}\nNot You?\nCall 18002586161/SMS BLOCK UPI to 7308080808`;

describe('splitTransfer (decision 0063)', () => {
  it('turns a wrong pairing back into its two entries, with their payees', async () => {
    const { store, ctx, sms } = setup();
    await sms('VM-HDFCBK', HDFC_SENT('500.00', 'SWIGGY', '629412345600'), '2026-10-21T10:00:00.000Z');
    await sms('AX-ICICIB', 'Dear Customer, Acct XX234 is credited with Rs 500.00 on 21-Oct-26 from PRIYA S. UPI:629412345600-ICICI Bank.', '2026-10-21T18:00:00.000Z');
    const [paired] = store.live();
    expect(paired).toMatchObject({ kind: 'transfer' });

    const owned = new Set([...store.accounts.values()].filter((a) => a.type === 'bank').map((a) => a.id));
    const expense = (await store.systemAccount('uncategorised_expense')).id;
    const income = (await store.systemAccount('uncategorised_income')).id;
    const split = splitTransfer(paired!, (id) => owned.has(id), { expense, income }, ctx.newId)!;
    expect(split).toHaveLength(2);
    const [out, into] = split;
    expect(out).toMatchObject({ id: paired!.id, kind: 'expense', counterparty: 'SWIGGY', status: 'confirmed', occurredAt: '2026-10-21T10:00:00.000Z' });
    expect(into).toMatchObject({ kind: 'income', counterparty: 'PRIYA S', occurredAt: '2026-10-21T18:00:00.000Z' });
    expect(out!.postings[1]!.accountId).toBe(expense);
    expect(into!.postings[1]!.accountId).toBe(income);
    for (const tx of split) {
      expect(checkTransaction(tx)).toBeNull();
      expect(tx.sources).toHaveLength(1);
      // Never paired again.
      expect(tx.userSetFields).toContain('kind');
    }
  });

  it('keeps only the side that has a message, and leaves other entries alone', async () => {
    const { store, ctx, sms } = setup();
    await sms('VM-HDFCBK', 'Update! INR 25,000.00 debited from HDFC Bank XX1234 on 12-OCT-26. Info: BILLPAY HDFC CARD. Avl bal:INR 40,000.00', '2026-10-12T09:00:00.000Z');
    await sms('VM-HDFCBK', 'Payment of Rs 25,000.00 has been received on your HDFC Bank Credit Card ending 5678 on 14-10-2026. Thank you.', '2026-10-14T09:00:00.000Z');
    const [paired] = store.live();
    const owned = new Set([...store.accounts.values()].filter((a) => a.type !== 'category').map((a) => a.id));
    const onlyOut = { ...paired!, sources: paired!.sources.filter((s) => s.parsedFields.direction === 'debit') };
    const split = splitTransfer(onlyOut, (id) => owned.has(id), { expense: 'e', income: 'i' }, ctx.newId)!;
    expect(split).toHaveLength(1);
    expect(split[0]).toMatchObject({ id: paired!.id, kind: 'expense' });
    expect(splitTransfer({ ...paired!, kind: 'expense' }, (id) => owned.has(id), { expense: 'e', income: 'i' }, ctx.newId)).toBeNull();
  });

  it('never pairs a payment the dictionary named', async () => {
    const { store, sms } = setup({
      categorise: async (r) => (r.counterparty === 'SWIGGY' ? { categoryId: 'food', reason: 'dictionary', ruleId: null, confidence: 0.9, autoConfirm: true } : null),
    });
    await sms('VM-HDFCBK', HDFC_SENT('500.00', 'SWIGGY', '629412345600'), '2026-10-21T10:00:00.000Z');
    await sms('AX-ICICIB', 'Dear Customer, Acct XX234 is credited with Rs 500.00 on 21-Oct-26 from PRIYA S. UPI:629412345600-ICICI Bank.', '2026-10-21T18:00:00.000Z');
    expect(store.live().map((tx) => tx.kind).sort()).toEqual(['expense', 'income']);
  });
});
