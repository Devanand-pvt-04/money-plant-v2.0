import { describe, expect, it } from 'vitest';
import { getTableConfig, type SQLiteTable } from 'drizzle-orm/sqlite-core';
import * as schema from './sqlite';

/** Tables that sync with Supabase; the rest stay on the phone. */
const SYNCED: Record<string, SQLiteTable> = {
  accounts: schema.accounts,
  transactions: schema.transactions,
  balanceAnchors: schema.balanceAnchors,
  accountTypes: schema.accountTypes,
  rules: schema.rules,
  budgets: schema.budgets,
  budgetCarries: schema.budgetCarries,
  recurring: schema.recurring,
  deposits: schema.deposits,
  holdings: schema.holdings,
  sipConfirmations: schema.sipConfirmations,
  disputes: schema.disputes,
  goals: schema.goals,
  goalAsides: schema.goalAsides,
  sharedItems: schema.sharedItems,
  itemLinks: schema.itemLinks,
  personIdentifiers: schema.personIdentifiers,
};

/** Postings and sources travel inside their transaction, so they sync with its updated_at. */
const IN_TRANSACTION: SQLiteTable[] = [schema.postings, schema.sources];

const columns = (table: SQLiteTable) => getTableConfig(table).columns.map((c) => c.name);

describe('local schema', () => {
  it.each(Object.entries(SYNCED))('%s has an id, updated_at and deleted_at for sync', (_, table) => {
    expect(columns(table)).toEqual(expect.arrayContaining(['id', 'updated_at', 'deleted_at']));
  });

  it('gives postings and sources their own id and a link to their transaction', () => {
    for (const table of IN_TRANSACTION) expect(columns(table)).toEqual(expect.arrayContaining(['id', 'transaction_id']));
  });

  it('keeps money in integer columns', () => {
    for (const table of [...Object.values(SYNCED), ...IN_TRANSACTION]) {
      for (const column of getTableConfig(table).columns) {
        if (column.name.endsWith('_paise')) expect(column.columnType, `${getTableConfig(table).name}.${column.name}`).toBe('SQLiteInteger');
      }
    }
  });

  it('keeps the raw message text only in local sources', () => {
    expect(columns(schema.sources)).toContain('raw_text');
  });

  it('has migrations to bring an installed phone up to date', () => {
    expect(schema.LOCAL_MIGRATIONS.length).toBeGreaterThan(0);
    for (const sql of schema.LOCAL_MIGRATIONS) expect(sql.trim()).not.toBe('');
  });
});
