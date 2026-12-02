import { describe, expect, it } from 'vitest';
import { autopayTarget, type AutopayDeposit, type AutopayFund } from './autopay';
import { paise } from './money';

const rd: AutopayDeposit = { accountId: 'rd', kind: 'rd', amount: paise(1_200_000), payee: 'SHIVALIK', paidFromAccountId: 'icici' };
const ppf: AutopayDeposit = { accountId: 'ppf', kind: 'ppf', amount: paise(0), payee: 'PPF SBI', paidFromAccountId: null };
const fund: AutopayFund = { accountId: 'ppfas', sipPaise: paise(500_000), amc: 'PPFAS Mutual Fund' };
const autopay = (payee: string, rupees: number, accountId: string | null = 'icici') => ({ payee, amount: paise(rupees * 100), accountId });

describe('autopayTarget (decision 0042)', () => {
  it('links an autopay to the RD whose payee and instalment it matches', () => {
    expect(autopayTarget(autopay('SHIVALIK SMALL', 12_000), [rd, ppf], [fund])).toBe('rd');
    expect(autopayTarget(autopay('shivalik small', 12_000, null), [rd], [])).toBe('rd');
  });

  it('needs the instalment amount for an RD, but any amount for PPF', () => {
    expect(autopayTarget(autopay('SHIVALIK SMALL', 12_500), [rd], [])).toBeNull();
    expect(autopayTarget(autopay('PPF SBI ACCOUNT', 3_000), [rd, ppf], [])).toBe('ppf');
  });

  it('guesses an RD with no payee only from the same account and amount', () => {
    const blank = { ...rd, payee: null };
    expect(autopayTarget(autopay('SOME BANK', 12_000), [blank], [])).toBe('rd');
    expect(autopayTarget(autopay('SOME BANK', 12_000, 'hdfc'), [blank], [])).toBeNull();
  });

  it('links a fund SIP by amount and fund payee', () => {
    expect(autopayTarget(autopay('PPFAS MUTUAL FUND', 5_000), [rd], [fund])).toBe('ppfas');
    expect(autopayTarget(autopay('NETFLIX', 5_000), [rd], [fund])).toBeNull();
  });

  it('links nothing when two fit or the payee is missing', () => {
    expect(autopayTarget(autopay('SHIVALIK SMALL', 12_000), [rd, { ...rd, accountId: 'rd2' }], [])).toBeNull();
    expect(autopayTarget({ payee: null, amount: paise(1_200_000), accountId: 'icici' }, [rd], [fund])).toBeNull();
  });
});
