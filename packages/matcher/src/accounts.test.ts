import { describe, expect, it } from 'vitest';
import { parseSms } from '@money-plant/parser';
import { digitsMatch, institutionBank, looksLikePerson, resolveAccount } from './accounts';
import type { LedgerAccount } from './types';

const hdfc: LedgerAccount = { id: 'hdfc', type: 'bank', name: 'HDFC Bank ••1234', institution: 'HDFC Bank', last4: '1234' };

describe('accounts', () => {
  it('matches short and long account digits', () => {
    expect(digitsMatch('234', '1234')).toBe(true);
    expect(digitsMatch('1234', '5234')).toBe(false);
    expect(digitsMatch('34', '1234')).toBe(false);
  });

  it('reads the bank from the institution the user typed', () => {
    expect(institutionBank('HDFC Bank')).toBe('hdfc');
    expect(institutionBank('State Bank of India')).toBe('sbi');
    expect(institutionBank('Acme Co-op Bank')).toBeNull();
  });

  it("finds the account by its last digits, or describes a new one", () => {
    const parsed = parseSms({ sender: 'VM-HDFCBK', body: 'Update! INR 450.00 debited from HDFC Bank XX1234 on 21-OCT-26. Info: UPI-629412345678. Avl bal:INR 9,000.00' });
    if (parsed.status !== 'parsed') throw new Error('not parsed');
    expect(resolveAccount(parsed.transaction, [hdfc])).toMatchObject({ account: { id: 'hdfc' }, certain: true });
    expect(resolveAccount(parsed.transaction, [])).toMatchObject({ create: { type: 'bank', last4: '1234' }, certain: true });
  });

  it('treats a phone-number UPI ID or a plain name as a person', () => {
    expect(looksLikePerson({ channel: 'upi', counterparty: null, vpa: '9876543210@ybl' })).toBe(true);
    expect(looksLikePerson({ channel: 'upi', counterparty: 'RAVI KUMAR', vpa: null })).toBe(true);
    expect(looksLikePerson({ channel: 'upi', counterparty: 'SWIGGY LIMITED', vpa: null })).toBe(false);
    expect(looksLikePerson({ channel: 'card', counterparty: 'RAVI KUMAR', vpa: null })).toBe(false);
    // Names the merchant dictionary knows, or ticket sellers, are businesses.
    expect(looksLikePerson({ channel: 'upi', counterparty: 'IRCTC Ticketing', vpa: null })).toBe(false);
    expect(looksLikePerson({ channel: 'upi', counterparty: 'Redbus Tickets', vpa: null })).toBe(false);
  });

  it("treats a shop's UPI ID as a business, whatever the name (decision 0063)", () => {
    for (const vpa of ['paytmqr281005050101abcd@paytm', 'bharatpe.9000012345@fbpe', 'Q123456789@ybl', 'gpay-11234567890@okbizaxis', 'chaikings.rzp@icici', 'chaikings@okbizicici']) {
      expect(looksLikePerson({ channel: 'upi', counterparty: 'Chai Kings', vpa })).toBe(false);
    }
    expect(looksLikePerson({ channel: 'upi', counterparty: 'Chai Kings', vpa: 'ravi.k@okicici' })).toBe(true);
    expect(looksLikePerson({ channel: 'upi', counterparty: 'Ravi Kumar', vpa: 'qwerty@ybl' })).toBe(true);
  });
});
