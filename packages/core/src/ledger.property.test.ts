import { describe, expect, it } from 'vitest';
import { balanceOf, validatePostings, type Posting } from './ledger';
import { paise } from './money';

/** A small seeded generator, so a failing run can be repeated exactly. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

const ACCOUNTS = ['bank', 'card', 'cash', 'food', 'rent', 'ravi'];
const CURRENCIES = ['INR', 'USD', 'KWD'];

/** A balanced transaction: random postings in one or two currencies, each closed by a last posting. */
function transaction(next: () => number): Posting[] {
  const postings: Posting[] = [];
  const currencies = next() < 0.8 ? [CURRENCIES[0]!] : CURRENCIES.slice(0, 2 + Math.floor(next() * 2));
  for (const currency of currencies) {
    const count = 1 + Math.floor(next() * 3);
    let sum = 0;
    for (let i = 0; i < count; i += 1) {
      const amount = (1 + Math.floor(next() * 1_000_000)) * (next() < 0.5 ? -1 : 1);
      sum += amount;
      postings.push({ accountId: ACCOUNTS[Math.floor(next() * ACCOUNTS.length)]!, amount: paise(amount), currency });
    }
    if (sum === 0) {
      postings[postings.length - 1] = { ...postings[postings.length - 1]!, amount: paise(postings[postings.length - 1]!.amount + 1) };
      sum = 1;
    }
    postings.push({ accountId: ACCOUNTS[Math.floor(next() * ACCOUNTS.length)]!, amount: paise(-sum), currency });
  }
  return postings;
}

describe('ledger properties', () => {
  for (const seed of [1, 7, 42, 2026, 99991]) {
    it(`keeps every currency at zero across 500 transactions (seed ${seed})`, () => {
      const next = random(seed);
      const all: Posting[] = [];
      for (let i = 0; i < 500; i += 1) {
        const postings = transaction(next);
        expect(validatePostings(postings)).toBeNull();
        all.push(...postings);
      }
      for (const currency of CURRENCIES) {
        const inCurrency = all.filter((posting) => posting.currency === currency);
        const total = ACCOUNTS.reduce((sum, account) => sum + balanceOf(account, paise(0), inCurrency), 0);
        expect(total).toBe(0);
      }
    });

    it(`rejects a transaction with any one amount changed (seed ${seed})`, () => {
      const next = random(seed);
      for (let i = 0; i < 200; i += 1) {
        const postings = transaction(next);
        const index = Math.floor(next() * postings.length);
        const changed = postings.map((posting, j) => (j === index ? { ...posting, amount: paise(posting.amount + 1) } : posting));
        if (changed[index]!.amount === 0) continue;
        expect(validatePostings(changed)).toMatchObject({ code: 'unbalanced' });
      }
    });
  }
});
