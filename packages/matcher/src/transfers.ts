import type { Paise } from '@money-plant/core';
import type { LedgerPosting, LedgerSource, LedgerTransaction } from './types';

/**
 * Decision 0063 (LED-4): the user says an entry matched as a transfer between
 * their own accounts isn't one. It goes back to the entries it was made from:
 * one per side that has a message or row of its own, each with the payee its
 * source named, on the Uncategorised account for its direction, so the
 * categoriser can file it again. A side with no source of its own (a card a
 * bill payment was sent to) is dropped. Each entry is marked as the user's
 * word on its kind, so matching never pairs it again. The money-out side
 * keeps the transfer's id. Null when the entry isn't a plain two-account
 * transfer.
 */
export function splitTransfer(
  tx: LedgerTransaction,
  isOwned: (accountId: string) => boolean,
  uncategorised: { expense: string; income: string },
  newId: () => string,
): LedgerTransaction[] | null {
  if (tx.kind !== 'transfer' || tx.postings.length !== 2 || !tx.postings.every((p) => isOwned(p.accountId))) return null;
  const out = tx.postings.find((p) => p.amount < 0);
  const into = tx.postings.find((p) => p.amount > 0);
  if (!out || !into) return null;
  const outSources: LedgerSource[] = [];
  const inSources: LedgerSource[] = [];
  for (const s of tx.sources) (s.parsedFields.direction === 'credit' ? inSources : outSources).push(s);

  const sides: { leg: LedgerPosting; sources: LedgerSource[] }[] = [
    { leg: out, sources: outSources },
    { leg: into, sources: inSources },
  ].filter((side) => side.sources.length > 0);
  if (sides.length === 0) return null;

  return sides.map(({ leg, sources }, index) => {
    const first = index === 0;
    const debit = leg.amount < 0;
    return {
      ...tx,
      id: first ? tx.id : newId(),
      occurredAt: first ? tx.occurredAt : earliest(sources),
      counterparty: payeeOf(sources),
      kind: debit ? 'expense' : 'income',
      status: 'confirmed',
      reviewReason: null,
      categoryReason: null,
      categoryRuleId: null,
      userSetFields: [...new Set([...tx.userSetFields.filter((f) => f !== 'category'), 'kind' as const])],
      note: first ? tx.note : null,
      postings: [
        { ...leg },
        { id: newId(), accountId: debit ? uncategorised.expense : uncategorised.income, amount: -leg.amount as Paise, ...(leg.currency ? { currency: leg.currency } : {}) },
      ],
      sources,
    };
  });
}

function payeeOf(sources: readonly LedgerSource[]): string | null {
  for (const s of sources) {
    const name = s.parsedFields.counterparty;
    if (typeof name === 'string' && name.trim()) return name.trim();
  }
  return null;
}

function earliest(sources: readonly LedgerSource[]): string {
  return sources.map((s) => s.receivedAt).sort()[0]!;
}
