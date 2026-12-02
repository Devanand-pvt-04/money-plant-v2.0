import type { AccountClass, AccountType, Cadence } from '@money-plant/core';
import type {
  LocalAccount,
  LocalAccountType,
  LocalBalanceAnchor,
  LocalBudget,
  LocalBudgetCarry,
  LocalItemLink,
  LocalPosting,
  LocalRecurring,
  LocalDeposit,
  LocalHolding,
  HoldingKind,
  LocalRule,
  LocalSharedItem,
  LocalPersonIdentifier,
  LocalSource,
  LocalTransaction,
} from './sqlite';

/** A row of public.accounts as the Supabase API returns it. */
export interface RemoteAccount {
  id: string;
  user_id: string;
  type: AccountType;
  name: string;
  institution: string | null;
  last4: string | null;
  currency: string;
  opening_balance_paise: number;
  account_type_id: string | null;
  parent_id: string | null;
  category_key: string | null;
  icon: string | null;
  vpa: string | null;
  email: string | null;
  /** Decision 0021. Missing from rows of a server without the migration. */
  extra_vpas?: string[];
  phone?: string | null;
  /** Decision 0024. Missing from rows of a server without the migration. */
  credit_limit_paise?: number | null;
  statement_day?: number | null;
  due_days?: number | null;
  bill_statement_on?: string | null;
  bill_due_on?: string | null;
  bill_total_paise?: number | null;
  bill_minimum_paise?: number | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

/** What the phone sends on push. user_id and updated_at are set by the server. */
export type RemoteAccountWrite = Omit<RemoteAccount, 'user_id' | 'updated_at'>;

/** A person's other UPI IDs from the local JSON column; anything unreadable is none (decision 0021). */
export function parseExtraVpas(json: string | null | undefined): string[] {
  try {
    const parsed: unknown = JSON.parse(json ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

export function toRemoteAccount(row: LocalAccount): RemoteAccountWrite {
  return {
    id: row.id,
    type: row.type,
    name: row.name,
    institution: row.institution,
    last4: row.last4,
    currency: row.currency,
    opening_balance_paise: row.openingBalancePaise,
    account_type_id: row.accountTypeId,
    parent_id: row.parentId,
    category_key: row.categoryKey,
    icon: row.icon,
    vpa: row.vpa,
    email: row.email,
    extra_vpas: parseExtraVpas(row.extraVpas),
    phone: row.phone,
    credit_limit_paise: row.creditLimitPaise,
    statement_day: row.statementDay,
    due_days: row.dueDays,
    bill_statement_on: row.billStatementOn,
    bill_due_on: row.billDueOn,
    bill_total_paise: row.billTotalPaise,
    bill_minimum_paise: row.billMinimumPaise,
    created_at: row.createdAt,
    deleted_at: row.deletedAt,
  };
}

export function fromRemoteAccount(row: RemoteAccount): LocalAccount {
  return {
    id: row.id,
    type: row.type,
    name: row.name,
    institution: row.institution,
    last4: row.last4,
    currency: row.currency,
    openingBalancePaise: Number(row.opening_balance_paise),
    accountTypeId: row.account_type_id ?? null,
    parentId: row.parent_id ?? null,
    categoryKey: row.category_key ?? null,
    icon: row.icon ?? null,
    vpa: row.vpa ?? null,
    email: row.email ?? null,
    extraVpas: JSON.stringify(row.extra_vpas ?? []),
    phone: row.phone ?? null,
    creditLimitPaise: row.credit_limit_paise == null ? null : Number(row.credit_limit_paise),
    statementDay: row.statement_day ?? null,
    dueDays: row.due_days ?? null,
    billStatementOn: row.bill_statement_on ?? null,
    billDueOn: row.bill_due_on ?? null,
    billTotalPaise: row.bill_total_paise == null ? null : Number(row.bill_total_paise),
    billMinimumPaise: row.bill_minimum_paise == null ? null : Number(row.bill_minimum_paise),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    dirty: 0,
    rev: 0,
  };
}

/**
 * Postgres returns "2026-10-21T10:00:00+00:00"; the phone writes toISOString().
 * Local queries compare timestamps as text, so pulled ones are normalised.
 * updated_at is left as the server sent it, because it is the pull cursor.
 */
const iso = (value: string) => new Date(value).toISOString();

/** A row of public.transactions with its postings and sources embedded, as pulled. */
export interface RemoteTransaction {
  id: string;
  user_id: string;
  occurred_at: string;
  counterparty: string | null;
  kind: LocalTransaction['kind'];
  status: LocalTransaction['status'];
  confidence: number;
  review_reason: string | null;
  category_reason: string | null;
  category_rule_id: string | null;
  user_set_fields: string[] | null;
  note: string | null;
  split_group_id?: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  postings: RemotePosting[];
  sources: RemoteSource[];
}

export interface RemotePosting {
  id: string;
  transaction_id: string;
  account_id: string;
  amount_paise: number;
  /** Minor units' currency (decision 0017). Missing before the currencies migration: INR. */
  currency?: string;
  created_at: string;
  deleted_at: string | null;
}

/** The server copy of a source has the parsed fields only; there is no column for the message text. */
export interface RemoteSource {
  id: string;
  transaction_id: string;
  kind: string;
  sender: string | null;
  external_ref: string | null;
  fingerprint: string;
  parsed_fields: Record<string, unknown>;
  received_at: string;
  confidence: number;
  created_at: string;
  deleted_at: string | null;
}

/** One element of the payload for the push_transactions database function. */
export interface TransactionPush {
  id: string;
  occurred_at: string;
  counterparty: string | null;
  kind: LocalTransaction['kind'];
  status: LocalTransaction['status'];
  confidence: number;
  review_reason: string | null;
  category_reason: string | null;
  category_rule_id: string | null;
  user_set_fields: string[];
  note: string | null;
  split_group_id: string | null;
  created_at: string;
  deleted_at: string | null;
  postings: { id: string; account_id: string; amount_paise: number; currency: string; created_at: string }[];
  sources: {
    id: string;
    kind: string;
    sender: string | null;
    external_ref: string | null;
    fingerprint: string;
    parsed_fields: Record<string, unknown>;
    received_at: string;
    confidence: number;
    created_at: string;
  }[];
}

/**
 * Builds the push payload for a transaction. Fields are copied one by one so
 * that a source's raw_text can never ride along.
 */
export function toTransactionPush(
  tx: LocalTransaction,
  txPostings: readonly LocalPosting[],
  txSources: readonly LocalSource[],
): TransactionPush {
  return {
    id: tx.id,
    occurred_at: tx.occurredAt,
    counterparty: tx.counterparty,
    kind: tx.kind,
    status: tx.status,
    confidence: tx.confidence,
    review_reason: tx.reviewReason,
    category_reason: tx.categoryReason,
    category_rule_id: tx.categoryRuleId,
    user_set_fields: JSON.parse(tx.userSetFields) as string[],
    note: tx.note,
    split_group_id: tx.splitGroupId,
    created_at: tx.createdAt,
    deleted_at: tx.deletedAt,
    postings: txPostings.map((p) => ({
      id: p.id,
      account_id: p.accountId,
      amount_paise: p.amountPaise,
      currency: p.currency,
      created_at: p.createdAt,
    })),
    sources: txSources.map((s) => ({
      id: s.id,
      kind: s.kind,
      sender: s.sender,
      external_ref: s.externalRef,
      fingerprint: s.fingerprint,
      parsed_fields: JSON.parse(s.parsedFields) as Record<string, unknown>,
      received_at: s.receivedAt,
      confidence: s.confidence,
      created_at: s.createdAt,
    })),
  };
}

export function fromRemoteTransaction(row: RemoteTransaction): {
  transaction: LocalTransaction;
  postings: LocalPosting[];
  sources: Omit<LocalSource, 'rawText'>[];
} {
  return {
    transaction: {
      id: row.id,
      occurredAt: iso(row.occurred_at),
      counterparty: row.counterparty,
      kind: row.kind,
      status: row.status,
      confidence: Number(row.confidence),
      reviewReason: row.review_reason,
      categoryReason: row.category_reason ?? null,
      categoryRuleId: row.category_rule_id ?? null,
      userSetFields: JSON.stringify(row.user_set_fields ?? []),
      note: row.note ?? null,
      splitGroupId: row.split_group_id ?? null,
      createdAt: iso(row.created_at),
      updatedAt: row.updated_at,
      deletedAt: row.deleted_at,
      dirty: 0,
      rev: 0,
    },
    postings: row.postings
      .filter((p) => p.deleted_at === null)
      .map((p) => ({
        id: p.id,
        transactionId: row.id,
        accountId: p.account_id,
        amountPaise: Number(p.amount_paise),
        currency: p.currency ?? 'INR',
        createdAt: iso(p.created_at),
      })),
    sources: row.sources
      .filter((s) => s.deleted_at === null)
      .map((s) => ({
        id: s.id,
        transactionId: row.id,
        kind: s.kind,
        sender: s.sender,
        externalRef: s.external_ref,
        fingerprint: s.fingerprint,
        parsedFields: JSON.stringify(s.parsed_fields ?? {}),
        receivedAt: iso(s.received_at),
        confidence: Number(s.confidence),
        createdAt: iso(s.created_at),
      })),
  };
}

export interface RemoteBalanceAnchor {
  id: string;
  user_id: string;
  account_id: string;
  balance_paise: number;
  observed_at: string;
  source_id: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export type RemoteBalanceAnchorWrite = Omit<RemoteBalanceAnchor, 'user_id' | 'updated_at'>;

export function toRemoteAnchor(row: LocalBalanceAnchor): RemoteBalanceAnchorWrite {
  return {
    id: row.id,
    account_id: row.accountId,
    balance_paise: row.balancePaise,
    observed_at: row.observedAt,
    source_id: row.sourceId,
    created_at: row.createdAt,
    deleted_at: row.deletedAt,
  };
}

export function fromRemoteAnchor(row: RemoteBalanceAnchor): LocalBalanceAnchor {
  return {
    id: row.id,
    accountId: row.account_id,
    balancePaise: Number(row.balance_paise),
    observedAt: iso(row.observed_at),
    sourceId: row.source_id,
    createdAt: iso(row.created_at),
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    dirty: 0,
    rev: 0,
  };
}

export interface RemoteAccountType {
  id: string;
  user_id: string;
  name: string;
  class: AccountClass;
  in_net_worth: boolean;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export function toRemoteAccountType(row: LocalAccountType): Omit<RemoteAccountType, 'user_id' | 'updated_at'> {
  return {
    id: row.id,
    name: row.name,
    class: row.class,
    in_net_worth: row.inNetWorth === 1,
    created_at: row.createdAt,
    deleted_at: row.deletedAt,
  };
}

export function fromRemoteAccountType(row: RemoteAccountType): LocalAccountType {
  return {
    id: row.id,
    name: row.name,
    class: row.class,
    inNetWorth: row.in_net_worth ? 1 : 0,
    createdAt: iso(row.created_at),
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    dirty: 0,
    rev: 0,
  };
}

/** Latest updated_at in a pulled batch, used as the next pull cursor. */
export function nextCursor(rows: readonly { updated_at: string }[], previous: string | null): string | null {
  let cursor = previous;
  for (const row of rows) {
    if (cursor === null || isLater(row.updated_at, cursor)) cursor = row.updated_at;
  }
  return cursor;
}

/**
 * Whether server timestamp `a` is after `b`. Postgres keeps microseconds,
 * which Date.parse drops, so two times in the same millisecond are told
 * apart by their text (same zone, trailing zeros trimmed, so text order is
 * time order).
 */
export function isLater(a: string, b: string): boolean {
  const ms = Date.parse(a) - Date.parse(b);
  return ms > 0 || (ms === 0 && a > b);
}

/**
 * Rows a pull brought that the phone hadn't seen: newer than the cursor. A
 * pull asks for rows at the cursor too (rows written together share a
 * time), so those come back every time and are not news.
 */
export function newSince(rows: readonly { updated_at: string }[], cursor: string | null): number {
  return cursor === null ? rows.length : rows.filter((row) => isLater(row.updated_at, cursor)).length;
}
