import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseStatementRow, type StatementRowInput } from './statement';
import type { BankId } from './types';

const root = join(import.meta.dirname, '..', 'fixtures');

// CAP-5: one fixture file of anonymised statement rows per bank, in fixtures/<bank>/statement/.
for (const bank of readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory())) {
  const dir = join(root, bank.name, 'statement');
  if (!existsSync(dir)) continue;
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.json'))) {
    const fixture = JSON.parse(readFileSync(join(dir, file), 'utf8')) as {
      bank: BankId;
      cases: { row: StatementRowInput; expect: Record<string, unknown> | null }[];
    };
    describe(`${bank.name}/statement/${file}`, () => {
      it.each(fixture.cases.map((c, i) => [i, c] as const))('case %i', (_i, { row, expect: expected }) => {
        const parsed = parseStatementRow(fixture.bank, row);
        if (expected === null) expect(parsed).toBeNull();
        else expect(parsed).toMatchObject({ bank: fixture.bank, date: row.date, ...expected });
      });
    });
  }
}

describe('statement refunds (LED-5, decision 0063)', () => {
  it('marks a credit the remarks call a refund or reversal', () => {
    const row = (lines: string[], credit: string | null, debit: string | null = null): StatementRowInput => ({ date: '2026-10-25', lines, debit, credit, balance: null });
    expect(parseStatementRow('hdfc', row(['UPI/REFUND/629412345678/SWIGGY/YBL'], '450.00'))).toMatchObject({ direction: 'credit', refund: true });
    expect(parseStatementRow('hdfc', row(['Reversal of POS txn AMAZON'], '450.00'))).toMatchObject({ refund: true });
    expect(parseStatementRow('hdfc', row(['UPI/629412345678/RAVI KUMAR'], '450.00'))?.refund).toBeUndefined();
    expect(parseStatementRow('hdfc', row(['UPI/REFUND/629412345678/SWIGGY'], null, '450.00'))?.refund).toBeUndefined();
  });
});
