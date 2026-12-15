import { asc, isNull } from 'drizzle-orm';
import { ACCOUNT_TYPE_LABELS, dateKey, DEFAULT_CURRENCY, minorDecimal, toCsv, type AccountType } from '@money-plant/core';
import { accountTypes, accounts, budgets, postings, recurring, transactions } from '@money-plant/db-schema';
import { getDb } from './db';
import { homeCurrency } from './home-currency';
import { saveCsvFiles } from './save-csv';
import { itemTitle, listItems, statusText } from './shared';

export interface ExportResult {
  folder: string;
  files: string[];
}

const MONEY: ReadonlySet<AccountType> = new Set<AccountType>(['bank', 'cash', 'wallet', 'credit_card', 'loan', 'fd', 'rd', 'mutual_fund', 'stock', 'nps', 'savings_scheme', 'custom']);
const pad = (n: number) => String(n).padStart(2, '0');
const localTime = (iso: string) => {
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/**
 * ACC-4: the user's data as CSV files, written to a folder they pick (for
 * example Downloads). Entries come one row each, readable in a spreadsheet;
 * postings.csv has every leg of every entry, so the ledger can be rebuilt
 * exactly. SMS text is never written: only the fields the app read from it.
 * Every amount sits next to its own currency; budgets are in the home
 * currency (decision 0017).
 * Returns null when the user closes the folder picker. The web build saves
 * one zip file instead (save-csv.web.ts).
 */
export async function exportData(): Promise<ExportResult | null> {
  return saveCsvFiles(dateKey(new Date()), buildFiles);
}

async function buildFiles(): Promise<[string, string][]> {
  const db = await getDb();
  const accountRows = db.select().from(accounts).where(isNull(accounts.deletedAt)).orderBy(asc(accounts.type), asc(accounts.name)).all();
  const typeRows = db.select().from(accountTypes).where(isNull(accountTypes.deletedAt)).all();
  const txRows = db.select().from(transactions).where(isNull(transactions.deletedAt)).orderBy(asc(transactions.occurredAt)).all();
  const postingRows = db.select().from(postings).all();
  const budgetRows = db.select().from(budgets).where(isNull(budgets.deletedAt)).all();
  const recurringRows = db.select().from(recurring).where(isNull(recurring.deletedAt)).all();
  const items = await listItems();

  const byId = new Map(accountRows.map((a) => [a.id, a]));
  const typeName = new Map(typeRows.map((t) => [t.id, t.name]));
  const name = (id: string | null) => (id ? (byId.get(id)?.name ?? '') : '');
  const categoryPath = (id: string | null) => {
    const account = id ? byId.get(id) : undefined;
    if (!account) return '';
    const parent = account.parentId ? byId.get(account.parentId) : undefined;
    return parent ? `${parent.name} > ${account.name}` : account.name;
  };
  const legs = new Map<string, typeof postingRows>();
  for (const p of postingRows) legs.set(p.transactionId, [...(legs.get(p.transactionId) ?? []), p]);

  const entries = txRows.map((t) => {
    // The hidden currency-exchange legs of a transfer between currencies are left out here; postings.csv has them.
    const own = (legs.get(t.id) ?? []).filter((p) => byId.get(p.accountId)?.type !== 'exchange');
    const out = own.filter((p) => p.amountPaise < 0);
    const into = own.filter((p) => p.amountPaise > 0);
    // What left, in its currency (for a transfer between currencies, what was sent).
    const currency = (out[0] ?? into[0])?.currency ?? DEFAULT_CURRENCY;
    const shownAmount = -out.filter((p) => p.currency === currency).reduce((s, p) => s + p.amountPaise, 0);
    const category = own.find((p) => byId.get(p.accountId)?.type === 'category');
    const person = own.find((p) => byId.get(p.accountId)?.type === 'person');
    return [
      dateKey(new Date(t.occurredAt)),
      localTime(t.occurredAt),
      t.kind,
      t.counterparty,
      minorDecimal(shownAmount, currency),
      currency,
      out.map((p) => name(p.accountId)).join(' + '),
      into.map((p) => name(p.accountId)).join(' + '),
      category ? categoryPath(category.accountId) : '',
      person ? name(person.accountId) : '',
      t.note,
      t.status,
      t.id,
    ];
  });

  const postingsCsv = txRows.flatMap((t) =>
    (legs.get(t.id) ?? []).map((p) => [t.id, t.occurredAt, p.accountId, name(p.accountId), minorDecimal(p.amountPaise, p.currency), p.currency]),
  );

  const accountsCsv = accountRows
    .filter((a) => a.type !== 'exchange')
    .map((a) => [
      a.type === 'category' ? 'Category' : a.type === 'custom' ? (typeName.get(a.accountTypeId ?? '') ?? 'Custom') : ACCOUNT_TYPE_LABELS[a.type],
      a.type === 'category' ? categoryPath(a.id) : a.name,
      a.institution,
      a.last4,
      MONEY.has(a.type) ? minorDecimal(a.openingBalancePaise, a.currency) : '',
      MONEY.has(a.type) ? a.currency : '',
      a.id,
    ]);

  const home = homeCurrency();
  const budgetsCsv = budgetRows
    .filter((b) => b.limitPaise !== null)
    .map((b) => [b.month ?? 'Every month', b.categoryAccountId ? categoryPath(b.categoryAccountId) : 'Overall', minorDecimal(b.limitPaise!, home), home]);

  const recurringCsv = recurringRows.map((r) => [
    r.name,
    minorDecimal(r.amountPaise, r.currency),
    r.currency,
    r.cadence,
    r.nextDue,
    name(r.accountId),
    categoryPath(r.categoryAccountId),
    r.status,
    r.vpa ?? r.merchant,
  ]);

  const itemsCsv = items.map((v) => [
    v.occurredOn,
    v.personName,
    itemTitle(v),
    v.flow === 'to_them' ? 'They owe me' : 'I owe them',
    minorDecimal(v.amount, v.currency),
    v.currency,
    v.reason,
    statusText(v),
  ]);

  return [
    ['entries', toCsv(['Date', 'Time', 'Kind', 'Payee', 'Amount', 'Currency', 'From', 'To', 'Category', 'Person', 'Note', 'Status', 'Entry ID'], entries)],
    ['postings', toCsv(['Entry ID', 'When', 'Account ID', 'Account', 'Amount', 'Currency'], postingsCsv)],
    ['accounts', toCsv(['Type', 'Name', 'Bank', 'Last 4', 'Opening balance', 'Currency', 'ID'], accountsCsv)],
    ['budgets', toCsv(['Month', 'Category', 'Limit', 'Currency'], budgetsCsv)],
    ['recurring', toCsv(['Name', 'Amount', 'Currency', 'Every', 'Next due', 'Paid from', 'Category', 'Status', 'Payee'], recurringCsv)],
    ['shared', toCsv(['Date', 'Person', 'What', 'Direction', 'Amount', 'Currency', 'Reason', 'Status'], itemsCsv)],
  ];
}
