import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import * as Crypto from 'expo-crypto';
import { paise, type Paise } from '@money-plant/core';
import {
  DEFAULT_CATEGORIES,
  categorise,
  flowOfKey,
  localTime,
  type CategoriseInput,
  type CategoryDecision,
  type CategoryFlow,
  type CategoryLook,
  type KnownMerchant,
  type PayeeKind,
  type Rule,
  type UserCategory,
} from '@money-plant/categoriser';
import { accounts, budgetCarries, budgets, merchantCache, postings, rules, transactions } from '@money-plant/db-schema';
import {
  SYSTEM_ACCOUNT_NAMES,
  decisionReview,
  looksLikePerson,
  noteFor,
  type CategoriseRequest,
  type LedgerTransaction,
  type SystemAccountKey,
} from '@money-plant/matcher';
import type { ParsedTransaction } from '@money-plant/parser';
import { getDb, type Database } from './db';
import { homeCurrency } from './home-currency';
import { notifyLedgerChange } from './events';
import { currentUserId, derivedId } from './ids';
import { kvGet, kvSet } from './kv';
import { loadTransactions, systemAccountId, writeTransaction } from './ledger-store';
import { toRule } from './rules-store';

export interface CategoryNode extends UserCategory {
  /** The icon the user picked; null lets the name and key decide (CAT-1). */
  icon: string | null;
  /** For a sub-category: its parent, so it can share the parent's look. */
  parent: CategoryLook | null;
  flow: CategoryFlow;
  /** The pipeline's Uncategorised accounts. They can't be renamed, moved or deleted. */
  system: boolean;
  children: CategoryNode[];
}

const SEEDED_KEY = 'categories.seeded';

/**
 * CAT-1: creates the default categories once per user on this phone. Ids are
 * derived from the user id and the key, so a second phone writes the same
 * rows instead of duplicates, and a category the user deleted (a soft-deleted
 * row) is not brought back.
 */
export async function ensureDefaultCategories(): Promise<void> {
  const userId = await currentUserId();
  if ((await kvGet(SEEDED_KEY)) === userId) return;
  const db = await getDb();
  const createdAt = new Date().toISOString();
  const ids = new Map<string, string>();
  for (const category of DEFAULT_CATEGORIES) ids.set(category.key, await derivedId(`category:${category.key}`));
  db.transaction((t) => {
    for (const category of DEFAULT_CATEGORIES) {
      t.insert(accounts)
        .values({
          id: ids.get(category.key)!,
          type: 'category',
          name: category.name,
          institution: null,
          last4: null,
          parentId: null,
          categoryKey: category.key,
          createdAt,
          dirty: 1,
        })
        .onConflictDoNothing()
        .run();
    }
  });
  await kvSet(SEEDED_KEY, userId);
}

/** The Uncategorised accounts by id, for telling them apart from the user's categories. */
export async function systemIds(): Promise<Map<string, SystemAccountKey>> {
  const keys = Object.keys(SYSTEM_ACCOUNT_NAMES) as SystemAccountKey[];
  return new Map(await Promise.all(keys.map(async (key) => [await systemAccountId(key), key] as const)));
}

/** All live categories as a two-level tree, sorted by name, with the Uncategorised accounts last (CAT-1, CAT-5). */
export async function listCategories(): Promise<CategoryNode[]> {
  const db = await getDb();
  const system = await systemIds();
  const rows = db
    .select()
    .from(accounts)
    .where(and(eq(accounts.type, 'category'), isNull(accounts.deletedAt)))
    .all();
  const nodes = rows
    // Adjustments balance corrections; they are never a category anyone picks.
    .filter((row) => system.get(row.id) !== 'adjustments')
    .map(
      (row): CategoryNode => ({
        id: row.id,
        name: row.name,
        parentId: row.parentId,
        key: row.categoryKey,
        icon: row.icon,
        parent: null,
        flow: system.get(row.id) === 'uncategorised_income' ? 'income' : flowOfKey(row.categoryKey),
        system: system.has(row.id),
        children: [],
      }),
    );
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const roots: CategoryNode[] = [];
  for (const node of nodes) {
    const parent = node.parentId ? byId.get(node.parentId) : undefined;
    if (parent) {
      parent.children.push(node);
      node.parent = { key: parent.key, name: parent.name, icon: parent.icon };
    } else roots.push(node);
  }
  const order = (a: CategoryNode, b: CategoryNode) => Number(a.system) - Number(b.system) || a.name.localeCompare(b.name);
  for (const node of roots) node.children.sort(order);
  return roots.sort(order);
}

/** Every category, parents before their children. */
export function flatten(tree: readonly CategoryNode[]): CategoryNode[] {
  return tree.flatMap((node) => [node, ...node.children]);
}

/** "Food › Lunch" for every category id, for labels. */
export async function categoryNames(): Promise<Map<string, string>> {
  const all = flatten(await listCategories());
  const byId = new Map(all.map((c) => [c.id, c]));
  return new Map(all.map((c) => [c.id, c.parentId && byId.get(c.parentId) ? `${byId.get(c.parentId)!.name} › ${c.name}` : c.name]));
}

// ---- Editing categories (CAT-1, CAT-5) ----

/** The root key a top-level category of each group falls under, so its flow is known. */
const FLOW_ROOTS: Record<CategoryFlow, string> = { expense: 'custom', moved: 'investments', income: 'income' };

/**
 * A new category's key: "<root>.custom" under the right root, so its flow
 * (spending, not spending or income) is known but the dictionary and the AI
 * never target it.
 */
function customKey(parent: CategoryNode | undefined, flow: CategoryFlow): string {
  const root = parent?.key?.split('.')[0] ?? FLOW_ROOTS[parent?.flow ?? flow];
  return root === 'custom' ? 'custom' : `${root}.custom`;
}

/**
 * CAT-1: adds a category of the user's own, top level or under a top-level
 * one (two levels deep, CAT-5). A sub-category takes its parent's group.
 */
export async function createCategory(input: { name: string; parentId: string | null; flow: CategoryFlow }): Promise<string> {
  const name = input.name.trim();
  if (!name) throw new Error('Give the category a name');
  const all = flatten(await listCategories());
  const parent = input.parentId ? all.find((c) => c.id === input.parentId) : undefined;
  if (input.parentId && !parent) throw new Error('That category is gone; pick another');
  if (parent && (parent.parentId || parent.system)) throw new Error('Pick a top-level category; categories go two levels deep');
  const db = await getDb();
  const id = Crypto.randomUUID();
  db.insert(accounts)
    .values({
      id,
      type: 'category',
      name,
      institution: null,
      last4: null,
      parentId: parent?.id ?? null,
      categoryKey: customKey(parent, input.flow),
      createdAt: new Date().toISOString(),
      dirty: 1,
    })
    .run();
  notifyLedgerChange();
  return id;
}

export async function renameCategory(id: string, name: string): Promise<void> {
  const db = await getDb();
  db.update(accounts)
    .set({ name: name.trim(), dirty: 1, rev: sql`${accounts.rev} + 1` })
    .where(eq(accounts.id, id))
    .run();
  notifyLedgerChange();
}

/** CAT-1: the icon the user picked for a category, or null to let its name and key decide again. */
export async function setCategoryIcon(id: string, icon: string | null): Promise<void> {
  const db = await getDb();
  db.update(accounts)
    .set({ icon, dirty: 1, rev: sql`${accounts.rev} + 1` })
    .where(eq(accounts.id, id))
    .run();
  notifyLedgerChange();
}

/** CAT-5: moves a category under another top-level one, or to the top. Postings point at its id, so history moves with it. */
export async function moveCategory(id: string, parentId: string | null): Promise<void> {
  const all = flatten(await listCategories());
  const category = all.find((c) => c.id === id);
  const parent = parentId ? all.find((c) => c.id === parentId) : undefined;
  if (!category || category.system) throw new Error("This category can't be moved");
  if (parentId && (!parent || parent.parentId || parent.system || parent.id === id)) throw new Error('Pick a top-level category');
  if (parentId && category.children.length > 0) throw new Error('Move or merge its sub-categories first; categories go two levels deep');
  if (parent && parent.flow !== category.flow) throw new Error("Spending and income categories can't be mixed");
  const db = await getDb();
  db.update(accounts)
    .set({ parentId, dirty: 1, rev: sql`${accounts.rev} + 1` })
    .where(eq(accounts.id, id))
    .run();
  notifyLedgerChange();
}

/**
 * CAT-5: moves every posting, rule and sub-category of `fromId` to `intoId`,
 * then deletes `fromId`. The entries keep their sources and history; only the
 * category they count toward changes.
 */
export async function mergeCategory(fromId: string, intoId: string): Promise<number> {
  const all = flatten(await listCategories());
  const from = all.find((c) => c.id === fromId);
  const into = all.find((c) => c.id === intoId);
  if (!from || !into || from.id === into.id || from.system) throw new Error("This category can't be merged");
  if (into.parentId === from.id) throw new Error("Can't merge a category into its own sub-category");
  if (from.flow !== into.flow) throw new Error("Spending and income categories can't be merged");
  if (from.children.length > 0 && into.parentId) throw new Error('Merge it into a top-level category, so its sub-categories have somewhere to go');

  const db = await getDb();
  const ids = db
    .selectDistinct({ id: postings.transactionId })
    .from(postings)
    .where(eq(postings.accountId, fromId))
    .all()
    .map((row) => row.id);
  const rows = ids.length ? db.select().from(transactions).where(inArray(transactions.id, ids)).all() : [];
  for (const tx of loadTransactions(db, rows)) {
    writeTransaction(db, { ...tx, postings: tx.postings.map((p) => (p.accountId === fromId ? { ...p, accountId: intoId } : p)) });
  }
  const changed = { dirty: 1, rev: sql`${rules.rev} + 1` };
  db.update(rules).set({ categoryAccountId: intoId, ...changed }).where(eq(rules.categoryAccountId, fromId)).run();
  db.update(budgets)
    .set({ deletedAt: new Date().toISOString(), dirty: 1, rev: sql`${budgets.rev} + 1` })
    .where(eq(budgets.categoryAccountId, fromId))
    .run();
  db.update(budgetCarries)
    .set({ deletedAt: new Date().toISOString(), dirty: 1, rev: sql`${budgetCarries.rev} + 1` })
    .where(eq(budgetCarries.categoryAccountId, fromId))
    .run();
  db.update(accounts)
    .set({ parentId: intoId, dirty: 1, rev: sql`${accounts.rev} + 1` })
    .where(and(eq(accounts.parentId, fromId), isNull(accounts.deletedAt)))
    .run();
  db.update(accounts)
    .set({ deletedAt: new Date().toISOString(), dirty: 1, rev: sql`${accounts.rev} + 1` })
    .where(eq(accounts.id, fromId))
    .run();
  notifyLedgerChange();
  return rows.length;
}

/** Deleting a category merges it into its parent, or into Uncategorised for a top-level one. */
export async function deleteCategory(id: string): Promise<void> {
  const all = flatten(await listCategories());
  const category = all.find((c) => c.id === id);
  if (!category || category.system) throw new Error("This category can't be deleted");
  if (category.children.length > 0) throw new Error('Delete or move its sub-categories first');
  const fallback = category.parentId ?? (await systemAccountId(category.flow === 'income' ? 'uncategorised_income' : 'uncategorised_expense'));
  await mergeCategory(id, fallback);
}

// ---- Categorising entries (CAT-2) ----

/** Merchant cache entries count as known for this long; unknown ones are asked about again after it. */
export const MERCHANT_RECHECK_DAYS = 30;

function merchantLookup(db: Database): (merchant: string) => KnownMerchant | null {
  const rows = db.select().from(merchantCache).all();
  const byName = new Map(rows.map((row) => [row.merchant, row]));
  return (merchant) => {
    const row = byName.get(merchant);
    return row?.categoryKey ? { key: row.categoryKey, confidence: row.confidence, source: row.source } : null;
  };
}

function activeRules(db: Database): Rule[] {
  return db
    .select()
    .from(rules)
    .where(and(isNull(rules.deletedAt), eq(rules.status, 'active')))
    .all()
    .map((row) => toRule(row));
}

/** What the categoriser reads, worked out once and shared by every entry in a run. */
function categoriserContext(db: Database, tree: readonly CategoryNode[]) {
  return {
    rules: activeRules(db),
    // The Uncategorised accounts are never a decision.
    categories: flatten(tree).filter((c) => !c.system),
    knownMerchant: merchantLookup(db),
    homeCurrency: homeCurrency(),
    currencyOf: accountCurrencies(db),
  };
}

/** Each account's currency, read once for a run. */
function accountCurrencies(db: Database): (accountId: string) => string | null {
  const byId = new Map(db.select({ id: accounts.id, currency: accounts.currency }).from(accounts).all().map((a) => [a.id, a.currency]));
  return (id) => byId.get(id) ?? null;
}

const offset = (iso: string) => -new Date(iso).getTimezoneOffset();

export function toInput(request: CategoriseRequest): CategoriseInput {
  return { ...request, ...localTime(request.occurredAt, offset(request.occurredAt)) };
}

/** The capture pipeline's categorise step (CAT-2): the user's rules, then patterns, then the merchant cache. */
export async function pipelineCategoriser(): Promise<(request: CategoriseRequest) => Promise<CategoryDecision | null>> {
  await ensureDefaultCategories();
  const db = await getDb();
  const ctx = categoriserContext(db, await listCategories());
  return async (request) => categorise(toInput(request), ctx);
}

/** The parts of an entry the categoriser and the learner need, read from its postings and sources. */
export interface EntryFeatures {
  direction: 'debit' | 'credit';
  amount: Paise;
  accountId: string;
  categoryPostingIndex: number;
  vpa: string | null;
  payeeKind: PayeeKind;
}

export function entryFeatures(tx: LedgerTransaction, ownedIds: ReadonlySet<string>): EntryFeatures | null {
  if ((tx.kind !== 'expense' && tx.kind !== 'income') || tx.postings.length !== 2) return null;
  const ownIndex = tx.postings.findIndex((p) => ownedIds.has(p.accountId));
  if (ownIndex === -1) return null;
  const own = tx.postings[ownIndex]!;
  const sms = tx.sources.find((s) => s.kind === 'sms')?.parsedFields as Partial<ParsedTransaction> | undefined;
  const vpa = sms?.vpa ?? null;
  const person = looksLikePerson({ channel: sms?.channel ?? 'upi', counterparty: tx.counterparty, vpa });
  return {
    direction: own.amount < 0 ? 'debit' : 'credit',
    amount: paise(Math.abs(own.amount)),
    accountId: own.accountId,
    categoryPostingIndex: ownIndex === 0 ? 1 : 0,
    vpa,
    payeeKind: person ? 'person' : 'business',
  };
}

/** Every account that holds the user's money, deleted ones too, so their old entries still read right. */
export function ownedAccountIds(db: Database): Set<string> {
  return new Set(
    db
      .select({ id: accounts.id, type: accounts.type })
      .from(accounts)
      .all()
      .filter((a) => a.type !== 'category' && a.type !== 'person' && a.type !== 'exchange' && a.type !== 'settled')
      .map((a) => a.id),
  );
}

/**
 * Runs the categoriser again over entries automation may still change: not
 * set by the user and not decided by a rule. Used after a new rule, an
 * accepted pattern or new AI answers. `only` limits it to some entries.
 */
export async function recategoriseHistory(options: { only?: (tx: LedgerTransaction) => boolean; uncategorisedOnly?: boolean } = {}): Promise<number> {
  await ensureDefaultCategories();
  const db = await getDb();
  const ctx = categoriserContext(db, await listCategories());
  const owned = ownedAccountIds(db);
  const system = await systemIds();
  const conditions = [isNull(transactions.deletedAt), inArray(transactions.kind, ['expense', 'income'])];
  if (options.uncategorisedOnly) conditions.push(isNull(transactions.categoryReason));
  const rows = db.select().from(transactions).where(and(...conditions)).all();
  let changed = 0;
  for (const tx of loadTransactions(db, rows)) {
    // A refund follows the payment it reverses (LED-5), and a recurring payment's debit the payment (decision 0057), not the rules.
    if (tx.userSetFields.includes('category') || tx.categoryReason === 'user' || tx.categoryReason === 'refund' || tx.categoryReason === 'recurring') continue;
    if (options.only && !options.only(tx)) continue;
    const features = entryFeatures(tx, owned);
    if (!features) continue;
    const decision = categorise(toInput({ ...features, counterparty: tx.counterparty, occurredAt: tx.occurredAt }), ctx);
    if (!decision) continue;
    const leg = tx.postings[features.categoryPostingIndex]!;
    // A rule keeps an entry; only a different answer or a stronger layer moves it.
    if (leg.accountId === decision.categoryId && tx.categoryReason === decision.reason) continue;
    if (tx.categoryReason === 'rule' && decision.reason !== 'rule') continue;
    const next: LedgerTransaction = {
      ...tx,
      categoryReason: decision.reason,
      categoryRuleId: decision.ruleId,
      note: noteFor(tx, decision),
      postings: tx.postings.map((p, i) => (i === features.categoryPostingIndex ? { ...p, accountId: decision.categoryId } : p)),
    };
    const wasUncategorised = system.has(leg.accountId);
    // Entries the user already confirmed stay confirmed; new suggestions on open or uncategorised entries wait in Review.
    if (tx.reviewReason === null && tx.status === 'confirmed' && wasUncategorised) {
      next.reviewReason = decisionReview(decision);
      next.status = next.reviewReason ? 'pending' : 'confirmed';
    } else if (tx.reviewReason === 'person' || tx.reviewReason === 'category_unsure' || tx.reviewReason === 'pattern') {
      next.reviewReason = decisionReview(decision);
      next.status = next.reviewReason ? 'pending' : 'confirmed';
    }
    writeTransaction(db, next);
    changed++;
  }
  if (changed > 0) notifyLedgerChange();
  return changed;
}
