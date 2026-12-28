import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import type { AccountClass, AccountType, Cadence, DepositKind, DepositPayout } from '@money-plant/core';

/**
 * Local copy of public.accounts (see supabase/migrations). Extra local-only
 * column: `dirty` is 1 while the row has changes not yet pushed to Supabase.
 * `updatedAt` holds the server timestamp from the last successful sync.
 */
export const accounts = sqliteTable(
  'accounts',
  {
    id: text('id').primaryKey(),
    type: text('type').$type<AccountType>().notNull(),
    name: text('name').notNull(),
    institution: text('institution'),
    last4: text('last4'),
    currency: text('currency').notNull().default('INR'),
    openingBalancePaise: integer('opening_balance_paise').notNull().default(0),
    /** For `custom` accounts: the user-defined account type (ACC-6). */
    accountTypeId: text('account_type_id'),
    /** For categories: the parent category, one level up at most (CAT-5). */
    parentId: text('parent_id'),
    /** For categories: the standard category key the shared dictionary uses, e.g. "food.lunch". */
    categoryKey: text('category_key'),
    /** For categories: the icon the user picked (a Material Community Icons name); null follows the name and key (CAT-1). */
    icon: text('icon'),
    /** For people: their UPI ID, to pay them and recognise their payments (IOU-3, IOU-4). */
    vpa: text('vpa'),
    /** For people: the email they use Money Plant with, to share IOUs (IOU-2). */
    email: text('email'),
    /** For people: their other UPI IDs, a JSON array, used only to recognise their payments (decision 0021). */
    extraVpas: text('extra_vpas').notNull().default('[]'),
    /** For people: their 10-digit mobile number, to recognise UPI IDs made from it (decision 0021). */
    phone: text('phone'),
    /** For credit cards: the credit limit, so the available limit in card SMS gives the amount owed (decision 0024). */
    creditLimitPaise: integer('credit_limit_paise'),
    /** For credit cards: the day of the month the statement is made, and how many days after it the bill is due (decision 0024). */
    statementDay: integer('statement_day'),
    dueDays: integer('due_days'),
    /** For credit cards: the latest bill, from a statement SMS. Dates are "2026-10-18". */
    billStatementOn: text('bill_statement_on'),
    billDueOn: text('bill_due_on'),
    billTotalPaise: integer('bill_total_paise'),
    billMinimumPaise: integer('bill_minimum_paise'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at'),
    deletedAt: text('deleted_at'),
    dirty: integer('dirty').notNull().default(1),
    /** Bumped on every local change, so a push only clears `dirty` for the version it sent. */
    rev: integer('rev').notNull().default(0),
  },
  (table) => [index('accounts_dirty_idx').on(table.dirty)],
);

/** Small key-value store for the auth session and sync cursors, kept in the encrypted database. */
export const kv = sqliteTable('kv', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

/** Local copy of public.transactions. Postings and sources are pushed together with their transaction. */
export const transactions = sqliteTable(
  'transactions',
  {
    id: text('id').primaryKey(),
    occurredAt: text('occurred_at').notNull(),
    counterparty: text('counterparty'),
    kind: text('kind').$type<'expense' | 'income' | 'transfer' | 'adjustment' | 'iou'>().notNull(),
    status: text('status').$type<'pending' | 'confirmed'>().notNull(),
    confidence: real('confidence').notNull(),
    reviewReason: text('review_reason'),
    categoryReason: text('category_reason'),
    categoryRuleId: text('category_rule_id'),
    /** JSON array of fields the user changed by hand (LED-8). */
    userSetFields: text('user_set_fields').notNull().default('[]'),
    note: text('note'),
    splitGroupId: text('split_group_id'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at'),
    deletedAt: text('deleted_at'),
    dirty: integer('dirty').notNull().default(1),
    rev: integer('rev').notNull().default(0),
  },
  (table) => [
    index('transactions_occurred_idx').on(table.occurredAt),
    index('transactions_dirty_idx').on(table.dirty),
    index('transactions_status_idx').on(table.status),
  ],
);

export const postings = sqliteTable(
  'postings',
  {
    id: text('id').primaryKey(),
    transactionId: text('transaction_id').notNull(),
    accountId: text('account_id').notNull(),
    amountPaise: integer('amount_paise').notNull(),
    /** The currency of `amountPaise`, in minor units (decision 0017). */
    currency: text('currency').notNull().default('INR'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [index('postings_transaction_idx').on(table.transactionId), index('postings_account_idx').on(table.accountId)],
);

/**
 * Where an entry came from (LED-2). `raw_text` is the original message and is
 * local only: it is never selected for sync, logs or AI.
 */
export const sources = sqliteTable(
  'sources',
  {
    id: text('id').primaryKey(),
    transactionId: text('transaction_id').notNull(),
    kind: text('kind').notNull(),
    sender: text('sender'),
    externalRef: text('external_ref'),
    fingerprint: text('fingerprint').notNull(),
    parsedFields: text('parsed_fields').notNull(),
    receivedAt: text('received_at').notNull(),
    confidence: real('confidence').notNull(),
    rawText: text('raw_text'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [index('sources_transaction_idx').on(table.transactionId), uniqueIndex('sources_fingerprint_idx').on(table.fingerprint)],
);

/** Balances the bank reported in SMS (LED-7). */
export const balanceAnchors = sqliteTable(
  'balance_anchors',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    balancePaise: integer('balance_paise').notNull(),
    observedAt: text('observed_at').notNull(),
    sourceId: text('source_id').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at'),
    deletedAt: text('deleted_at'),
    dirty: integer('dirty').notNull().default(1),
    rev: integer('rev').notNull().default(0),
  },
  (table) => [index('balance_anchors_account_idx').on(table.accountId), index('balance_anchors_dirty_idx').on(table.dirty)],
);

/** Local only: what each account's opening balance is derived from (see BalanceRef in @money-plant/matcher). */
export const balanceRefs = sqliteTable('balance_refs', {
  accountId: text('account_id').primaryKey(),
  kind: text('kind').$type<'user' | 'anchor'>().notNull(),
  balancePaise: integer('balance_paise').notNull(),
  at: text('at').notNull(),
});

/** Local only: UPI app notifications waiting for their bank SMS. Parsed fields only. */
export const pendingNotifications = sqliteTable('pending_notifications', {
  id: text('id').primaryKey(),
  receivedAt: text('received_at').notNull(),
  payload: text('payload').notNull(),
});

/**
 * Local only: one row per bank message read, for parse-failure stats (CAP-8).
 * `raw_text` is kept only for failures, so the user can see what went wrong.
 */
export const captureLog = sqliteTable(
  'capture_log',
  {
    fingerprint: text('fingerprint').primaryKey(),
    channel: text('channel').$type<'sms' | 'notification'>().notNull(),
    sender: text('sender').notNull(),
    receivedAt: text('received_at').notNull(),
    status: text('status').$type<'parsed' | 'ignored' | 'failed' | 'waiting'>().notNull(),
    reason: text('reason'),
    rawText: text('raw_text'),
  },
  (table) => [index('capture_log_sender_idx').on(table.sender)],
);

/** User-defined account types (ACC-6), on a fixed asset or liability class. */
export const accountTypes = sqliteTable('account_types', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  class: text('class').$type<AccountClass>().notNull(),
  inNetWorth: integer('in_net_worth').notNull().default(1),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at'),
  deletedAt: text('deleted_at'),
  dirty: integer('dirty').notNull().default(1),
  rev: integer('rev').notNull().default(0),
});

/** User rules and learned patterns (CAT-3, CAT-7, CAT-8). `match` is JSON, see RuleMatch and PatternMatch. */
export const rules = sqliteTable(
  'rules',
  {
    id: text('id').primaryKey(),
    kind: text('kind').$type<'rule' | 'pattern'>().notNull(),
    status: text('status').$type<'active' | 'paused' | 'proposed' | 'declined'>().notNull(),
    match: text('match').notNull(),
    categoryAccountId: text('category_account_id').notNull(),
    autoConfirm: integer('auto_confirm').notNull().default(1),
    hits: integer('hits').notNull().default(0),
    misses: integer('misses').notNull().default(0),
    /** CAT-7: added to entries it categorises that have no note. */
    note: text('note'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at'),
    deletedAt: text('deleted_at'),
    dirty: integer('dirty').notNull().default(1),
    rev: integer('rev').notNull().default(0),
  },
  (table) => [index('rules_dirty_idx').on(table.dirty)],
);

/**
 * Monthly budgets (BUD-1). A null month is the category's default for every
 * month; a row with a month overrides it for that month only. A null category
 * is the overall budget. Ids are derived from user, month and category.
 */
export const budgets = sqliteTable(
  'budgets',
  {
    id: text('id').primaryKey(),
    month: text('month'),
    categoryAccountId: text('category_account_id'),
    limitPaise: integer('limit_paise'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at'),
    deletedAt: text('deleted_at'),
    dirty: integer('dirty').notNull().default(1),
    rev: integer('rev').notNull().default(0),
  },
  (table) => [index('budgets_dirty_idx').on(table.dirty)],
);

/**
 * BUD-5 (decision 0034): a leftover carried into (positive) or an overspend
 * taken off (negative) a category's budgets from one month on, or zero when
 * the user chose to leave it. Ids are derived from user, month and category.
 */
export const budgetCarries = sqliteTable(
  'budget_carries',
  {
    id: text('id').primaryKey(),
    month: text('month').notNull(),
    categoryAccountId: text('category_account_id').notNull(),
    amountPaise: integer('amount_paise').notNull(),
    /** An overspend taken off: null as needed, 2 to 6 equal parts over that many months. */
    spreadMonths: integer('spread_months'),
    /** "2026-12": what's left of the overspend is dropped from this month on. */
    stoppedFrom: text('stopped_from'),
    /** A changed plan: the rest of this earlier overspend, from `month` on. Not an answer to a month's question. */
    continuesId: text('continues_id'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at'),
    deletedAt: text('deleted_at'),
    dirty: integer('dirty').notNull().default(1),
    rev: integer('rev').notNull().default(0),
  },
  (table) => [index('budget_carries_dirty_idx').on(table.dirty)],
);

/**
 * Local only: what the shared merchant dictionary and the AI said about each
 * merchant this phone asked about, keyed by normalised name. A null key means
 * nobody knew; `checked_at` decides when to ask again.
 */
export const merchantCache = sqliteTable('merchant_cache', {
  merchant: text('merchant').primaryKey(),
  categoryKey: text('category_key'),
  displayName: text('display_name'),
  confidence: real('confidence').notNull(),
  source: text('source').$type<'dictionary' | 'ai'>().notNull(),
  checkedAt: text('checked_at').notNull(),
});

/** Recurring payments: autopays, EMIs, rent and subscriptions (REC-1 to REC-4). See RecurringPayment in @money-plant/matcher. */
export const recurring = sqliteTable(
  'recurring',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    vpa: text('vpa'),
    merchant: text('merchant'),
    amountPaise: integer('amount_paise').notNull(),
    currency: text('currency').notNull().default('INR'),
    cadence: text('cadence').$type<Cadence>().notNull(),
    anchorDay: integer('anchor_day'),
    /** "2026-10-25", on the phone's calendar. */
    nextDue: text('next_due').notNull(),
    accountId: text('account_id'),
    categoryAccountId: text('category_account_id'),
    status: text('status').$type<'active' | 'paused' | 'proposed' | 'declined'>().notNull(),
    origin: text('origin').$type<'manual' | 'history' | 'pre_debit'>().notNull(),
    mandateRef: text('mandate_ref'),
    lastPaidAt: text('last_paid_at'),
    lastTransactionId: text('last_transaction_id'),
    /** Decision 0057: JSON list of entry ids the user said didn't pay this. */
    notPaidBy: text('not_paid_by').notNull().default('[]'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at'),
    deletedAt: text('deleted_at'),
    dirty: integer('dirty').notNull().default(1),
    rev: integer('rev').notNull().default(0),
  },
  (table) => [index('recurring_dirty_idx').on(table.dirty)],
);

/** The terms of an FD or RD account (NW-2). Interest and the value today are computed from them, never stored. */
export const deposits = sqliteTable(
  'deposits',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    kind: text('kind').$type<DepositKind>().notNull(),
    /** The principal for an FD, the monthly instalment for an RD. */
    amountPaise: integer('amount_paise').notNull(),
    rateBp: integer('rate_bp').notNull(),
    /** "2026-04-01", on the phone's calendar. */
    startDate: text('start_date').notNull(),
    maturityDate: text('maturity_date').notNull(),
    payout: text('payout').$type<DepositPayout>().notNull().default('reinvest'),
    paidFromAccountId: text('paid_from_account_id'),
    /** Part of the payee name on instalment debits, matched case-insensitively. */
    payee: text('payee'),
    closedAt: text('closed_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at'),
    deletedAt: text('deleted_at'),
    dirty: integer('dirty').notNull().default(1),
    rev: integer('rev').notNull().default(0),
  },
  (table) => [index('deposits_account_idx').on(table.accountId), index('deposits_dirty_idx').on(table.dirty)],
);

export type HoldingKind = 'fund' | 'share' | 'etf' | 'gold_bond' | 'bond' | 'nps';

/**
 * Mutual fund holdings from a CAS (NW-3): one per scheme and folio, each on
 * its own mutual_fund account. Shares, ETFs, gold bonds and bonds from an
 * NSDL or CDSL statement (NW-5): several on one stock account per demat
 * account. NPS schemes (NW-6): several on one nps account. Units and cost
 * are as of `asOf`.
 */
export const holdings = sqliteTable(
  'holdings',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    scheme: text('scheme').notNull(),
    isin: text('isin'),
    amfiCode: text('amfi_code'),
    folio: text('folio'),
    amc: text('amc'),
    /** 123.4560 units is 1234560. */
    unitsE4: integer('units_e4').notNull(),
    costPaise: integer('cost_paise').notNull(),
    /** The NAV on the statement, 45.6789 is 456789. */
    navE4: integer('nav_e4'),
    navDate: text('nav_date'),
    /** "2026-09-30", the day the statement ends. */
    asOf: text('as_of').notNull(),
    sipPaise: integer('sip_paise'),
    sipDay: integer('sip_day'),
    kind: text('kind').$type<HoldingKind>().notNull().default('fund'),
    /** The exchange symbol of a share or ETF, for display. */
    symbol: text('symbol'),
    /** 0 when cost_paise is the statement's value standing in for a cost the user hasn't added (NW-5). */
    costKnown: integer('cost_known').notNull().default(1),
    /** 1 when the user set the SIP day and amount, or stopped the SIP: a later CAS keeps it (decision 0054). */
    sipUserSet: integer('sip_user_set').notNull().default(0),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at'),
    deletedAt: text('deleted_at'),
    dirty: integer('dirty').notNull().default(1),
    rev: integer('rev').notNull().default(0),
  },
  (table) => [index('holdings_account_idx').on(table.accountId), index('holdings_dirty_idx').on(table.dirty)],
);

/**
 * Decision 0054: what the user confirmed about one SIP payment into a fund
 * after its CAS: the NAV day it was priced at and, optionally, the exact
 * units allotted. One row per entry; the id is derived from the entry's.
 */
export const sipConfirmations = sqliteTable(
  'sip_confirmations',
  {
    id: text('id').primaryKey(),
    transactionId: text('transaction_id').notNull(),
    accountId: text('account_id').notNull(),
    /** "2026-12-16". */
    navDate: text('nav_date').notNull(),
    /** 12.3410 units is 123410; null when only the NAV day was confirmed. */
    unitsE4: integer('units_e4'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at'),
    deletedAt: text('deleted_at'),
    dirty: integer('dirty').notNull().default(1),
    rev: integer('rev').notNull().default(0),
  },
  (table) => [index('sip_confirmations_account_idx').on(table.accountId), index('sip_confirmations_dirty_idx').on(table.dirty)],
);

/**
 * HOME-7 (decision 0064): a debit the user says they didn't make. One row per
 * entry; the id is derived from the entry's. The entry itself stays in the
 * ledger with its category; this row tracks getting the money back.
 */
export const disputes = sqliteTable(
  'disputes',
  {
    id: text('id').primaryKey(),
    transactionId: text('transaction_id').notNull(),
    /** When the user started the rescue (ISO). */
    reportedAt: text('reported_at').notNull(),
    /** The steps done, a JSON object of step name to ISO time: {"block": ..., "call1930": ..., "portal": ..., "bank": ...}. */
    steps: text('steps').notNull().default('{}'),
    /** The bank's complaint number, and the 1930 call or cybercrime portal acknowledgement number. */
    bankRef: text('bank_ref'),
    cyberRef: text('cyber_ref'),
    state: text('state').$type<DisputeState>().notNull().default('open'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at'),
    deletedAt: text('deleted_at'),
    dirty: integer('dirty').notNull().default(1),
    rev: integer('rev').notNull().default(0),
  },
  (table) => [index('disputes_transaction_idx').on(table.transactionId), index('disputes_dirty_idx').on(table.dirty)],
);

export type DisputeState = 'open' | 'money_back' | 'closed';

/**
 * BUD-7 (decision 0064): a goal ("Goa trip ₹40,000 by March") or a yearly
 * cost ("Car insurance ₹18,000 every August"). Progress is a linked
 * account's balance, or the sum of its set-aside rows.
 */
export const goals = sqliteTable(
  'goals',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    kind: text('kind').$type<'goal' | 'yearly'>().notNull(),
    /** Minor units of `currency`. */
    targetPaise: integer('target_paise').notNull(),
    currency: text('currency').notNull().default('INR'),
    /** A goal's date, "2027-03-15". */
    dueOn: text('due_on'),
    /** A yearly cost's month (1 to 12) and day. */
    dueMonth: integer('due_month'),
    dueDay: integer('due_day'),
    /** The account its money sits in, when linked; null when set-asides track it. */
    accountId: text('account_id'),
    paused: integer('paused').notNull().default(0),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at'),
    deletedAt: text('deleted_at'),
    dirty: integer('dirty').notNull().default(1),
    rev: integer('rev').notNull().default(0),
  },
  (table) => [index('goals_dirty_idx').on(table.dirty)],
);

/**
 * BUD-7: money set aside for a goal in a month, a label only (nothing moves).
 * A month's plan row has an id derived from the goal and month; a negative
 * row records money used ("Paid the car insurance").
 */
export const goalAsides = sqliteTable(
  'goal_asides',
  {
    id: text('id').primaryKey(),
    goalId: text('goal_id').notNull(),
    /** First day of the month, "2026-12-01". */
    month: text('month').notNull(),
    /** Minor units of the goal's currency; negative for money used. */
    amountPaise: integer('amount_paise').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at'),
    deletedAt: text('deleted_at'),
    dirty: integer('dirty').notNull().default(1),
    rev: integer('rev').notNull().default(0),
  },
  (table) => [index('goal_asides_goal_idx').on(table.goalId), index('goal_asides_dirty_idx').on(table.dirty)],
);

/** Local only, never synced: the latest AMFI NAV per scheme code, fetched once a day. */
export const navs = sqliteTable('navs', {
  amfiCode: text('amfi_code').primaryKey(),
  isin: text('isin'),
  navE4: integer('nav_e4').notNull(),
  /** "2026-10-24", the NAV's own date. */
  date: text('date').notNull(),
});

/**
 * Local only, never synced (NW-3, decision 0015): each held scheme's NAV at
 * the end of past months, from AMFI's NAV history. Past NAVs never change, so
 * the phone asks only for months it doesn't have.
 */
export const navHistory = sqliteTable(
  'nav_history',
  {
    /** The holding's AMFI code, or its ISIN when the statement gave no code. */
    amfiCode: text('amfi_code').notNull(),
    /** "2026-10". */
    month: text('month').notNull(),
    navE4: integer('nav_e4').notNull(),
    /** The NAV's own date, the month's last working day. */
    date: text('date').notNull(),
  },
  (table) => [primaryKey({ columns: [table.amfiCode, table.month] })],
);

/**
 * Local only, never synced (NW-3, decision 0031): for a SIP order, the first
 * NAV AMFI published for a scheme on or after a day. Past NAVs never change,
 * so each pair is asked for once, after that NAV is out.
 */
export const navAfter = sqliteTable(
  'nav_after',
  {
    /** The holding's AMFI code, or its ISIN when the statement gave no code. */
    amfiCode: text('amfi_code').notNull(),
    /** The day asked about, "2026-11-16". */
    fromDate: text('from_date').notNull(),
    navE4: integer('nav_e4').notNull(),
    /** The NAV's own date: the first day on or after from_date that has one. */
    date: text('date').notNull(),
  },
  (table) => [primaryKey({ columns: [table.amfiCode, table.fromDate] })],
);

/**
 * Local only, never synced (NW-3, decision 0015): the purchases, redemptions
 * and charges a CAS listed for each fund, kept as the statement wrote them, for
 * the fund's chart and history. Replaced on each import; another phone fills
 * its own on its next import.
 */
export const fundTransactions = sqliteTable(
  'fund_transactions',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    /** "2026-10-10". */
    date: text('date').notNull(),
    type: text('type').notNull(),
    amount: text('amount'),
    units: text('units'),
    nav: text('nav'),
  },
  (table) => [index('fund_transactions_account_idx').on(table.accountId)],
);

/**
 * Local only, never synced (NW-5, NW-6): the latest closing price of each
 * share, ETF, gold bond and bond held, keyed by ISIN, and each NPS scheme's
 * NAV, keyed by `nps:` and its normalised name.
 */
/**
 * Local only: exchange rates (decision 0017). `perInrE9` is how many major
 * units of `currency` one rupee buys, times 10^9, kept as text because it can
 * pass 2^53 for weak currencies. `date` is the day asked for; `rateDate` the
 * day the rate was published (the nearest earlier working day).
 */
export const fxRates = sqliteTable(
  'fx_rates',
  {
    date: text('date').notNull(),
    currency: text('currency').notNull(),
    perInrE9: text('per_inr_e9').notNull(),
    rateDate: text('rate_date').notNull(),
  },
  (table) => [primaryKey({ columns: [table.date, table.currency] })],
);

export const prices = sqliteTable('prices', {
  key: text('key').primaryKey(),
  priceE4: integer('price_e4').notNull(),
  date: text('date').notNull(),
});

/**
 * Decision 0026: what two people owe each other, one row both read. The same
 * row as public.shared_items, so `flow` is from the creator's side
 * (`user_id`); lib/shared.ts turns it round for the other person. Only the
 * creator's rows are pushed. `my_answer` is local only: this user's accept or
 * decline of a friend's share, waiting to reach answer_shared_item.
 */
export const sharedItems = sqliteTable(
  'shared_items',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    kind: text('kind', { enum: ['share', 'loan', 'repayment'] }).notNull(),
    flow: text('flow', { enum: ['to_them', 'to_me'] }).notNull(),
    amountPaise: integer('amount_paise').notNull(),
    currency: text('currency').notNull().default('INR'),
    occurredOn: text('occurred_on').notNull(),
    reason: text('reason'),
    categoryName: text('category_name'),
    groupRef: text('group_ref'),
    /** Decision 0027: a repayment settled another way; each side writes it against its own "Settled outside the app" account. */
    settledOutside: integer('settled_outside', { mode: 'boolean' }).notNull().default(false),
    counterpartyEmail: text('counterparty_email'),
    counterpartyUserId: text('counterparty_user_id'),
    answer: text('answer', { enum: ['accepted', 'declined'] }),
    answeredAt: text('answered_at'),
    myAnswer: text('my_answer', { enum: ['accepted', 'declined'] }),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at'),
    deletedAt: text('deleted_at'),
    dirty: integer('dirty').notNull().default(1),
    rev: integer('rev').notNull().default(0),
  },
  (table) => [index('shared_items_dirty_idx').on(table.dirty)],
);

/**
 * Decision 0026: this user's link from a shared item to their own person and
 * their own entry, with what that entry carries for it (`linked_*`). Synced
 * between the user's own phones only.
 */
export const itemLinks = sqliteTable(
  'item_links',
  {
    id: text('id').primaryKey(),
    itemId: text('item_id').notNull(),
    personAccountId: text('person_account_id').notNull(),
    transactionId: text('transaction_id'),
    linkedKind: text('linked_kind', { enum: ['share', 'loan', 'repayment'] }),
    linkedFlow: text('linked_flow', { enum: ['to_them', 'to_me'] }),
    linkedPaise: integer('linked_paise'),
    linkedCurrency: text('linked_currency'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at'),
    deletedAt: text('deleted_at'),
    dirty: integer('dirty').notNull().default(1),
    rev: integer('rev').notNull().default(0),
  },
  (table) => [index('item_links_item_idx').on(table.itemId), index('item_links_dirty_idx').on(table.dirty)],
);

/**
 * Decision 0025: what the user knows about each of their people (UPI IDs, phone,
 * bank accounts, payee names). Synced. Ids are derived from the identifier, so
 * every phone writes the same row for the same UPI ID.
 */
export const personIdentifiers = sqliteTable(
  'person_identifiers',
  {
    id: text('id').primaryKey(),
    personAccountId: text('person_account_id').notNull(),
    kind: text('kind', { enum: ['upi', 'phone', 'bank_account', 'payee_name'] }).notNull(),
    value: text('value').notNull(),
    label: text('label'),
    source: text('source', { enum: ['typed', 'learned', 'friend', 'contact'] }).notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at'),
    deletedAt: text('deleted_at'),
    dirty: integer('dirty').notNull().default(1),
    rev: integer('rev').notNull().default(0),
  },
  (table) => [index('person_identifiers_person_idx').on(table.personAccountId), index('person_identifiers_dirty_idx').on(table.dirty)],
);

/** Local only, never synced: which phone contact a person account is (SPL-4). */
export const personContacts = sqliteTable('person_contacts', {
  personAccountId: text('person_account_id').primaryKey(),
  contactId: text('contact_id').notNull(),
});

export type LocalAccount = typeof accounts.$inferSelect;
export type LocalSharedItem = typeof sharedItems.$inferSelect;
export type LocalItemLink = typeof itemLinks.$inferSelect;
export type LocalPersonIdentifier = typeof personIdentifiers.$inferSelect;
export type LocalRecurring = typeof recurring.$inferSelect;
export type LocalDeposit = typeof deposits.$inferSelect;
export type LocalHolding = typeof holdings.$inferSelect;
export type LocalPrice = typeof prices.$inferSelect;
export type LocalFxRate = typeof fxRates.$inferSelect;
export type LocalAccountType = typeof accountTypes.$inferSelect;
export type LocalRule = typeof rules.$inferSelect;
export type LocalBudget = typeof budgets.$inferSelect;
export type LocalBudgetCarry = typeof budgetCarries.$inferSelect;
export type LocalSipConfirmation = typeof sipConfirmations.$inferSelect;
export type LocalGoal = typeof goals.$inferSelect;
export type LocalGoalAside = typeof goalAsides.$inferSelect;
export type LocalDispute = typeof disputes.$inferSelect;
export type LocalTransaction = typeof transactions.$inferSelect;
export type LocalPosting = typeof postings.$inferSelect;
export type LocalSource = typeof sources.$inferSelect;
export type LocalBalanceAnchor = typeof balanceAnchors.$inferSelect;
export type NewLocalAccount = typeof accounts.$inferInsert;

/**
 * Ordered local migrations, applied once each using PRAGMA user_version.
 * Never edit a shipped entry; append a new one instead.
 */
export const LOCAL_MIGRATIONS: readonly string[] = [
  `CREATE TABLE accounts (
    id TEXT PRIMARY KEY NOT NULL,
    type TEXT NOT NULL,
    name TEXT NOT NULL,
    institution TEXT,
    last4 TEXT,
    currency TEXT NOT NULL DEFAULT 'INR',
    opening_balance_paise INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT,
    deleted_at TEXT,
    dirty INTEGER NOT NULL DEFAULT 1
  );
  CREATE INDEX accounts_dirty_idx ON accounts (dirty);
  CREATE TABLE kv (
    key TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL
  );`,
  // Milestone 2: ledger and capture.
  `ALTER TABLE accounts ADD COLUMN rev INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE transactions (
    id TEXT PRIMARY KEY NOT NULL,
    occurred_at TEXT NOT NULL,
    counterparty TEXT,
    kind TEXT NOT NULL,
    status TEXT NOT NULL,
    confidence REAL NOT NULL,
    review_reason TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT,
    deleted_at TEXT,
    dirty INTEGER NOT NULL DEFAULT 1,
    rev INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX transactions_occurred_idx ON transactions (occurred_at);
  CREATE INDEX transactions_dirty_idx ON transactions (dirty);
  CREATE INDEX transactions_status_idx ON transactions (status);
  CREATE TABLE postings (
    id TEXT PRIMARY KEY NOT NULL,
    transaction_id TEXT NOT NULL,
    account_id TEXT NOT NULL,
    amount_paise INTEGER NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX postings_transaction_idx ON postings (transaction_id);
  CREATE INDEX postings_account_idx ON postings (account_id);
  CREATE TABLE sources (
    id TEXT PRIMARY KEY NOT NULL,
    transaction_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    sender TEXT,
    external_ref TEXT,
    fingerprint TEXT NOT NULL,
    parsed_fields TEXT NOT NULL,
    received_at TEXT NOT NULL,
    confidence REAL NOT NULL,
    raw_text TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX sources_transaction_idx ON sources (transaction_id);
  CREATE UNIQUE INDEX sources_fingerprint_idx ON sources (fingerprint);
  CREATE TABLE balance_anchors (
    id TEXT PRIMARY KEY NOT NULL,
    account_id TEXT NOT NULL,
    balance_paise INTEGER NOT NULL,
    observed_at TEXT NOT NULL,
    source_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT,
    deleted_at TEXT,
    dirty INTEGER NOT NULL DEFAULT 1,
    rev INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX balance_anchors_account_idx ON balance_anchors (account_id);
  CREATE INDEX balance_anchors_dirty_idx ON balance_anchors (dirty);
  CREATE TABLE balance_refs (
    account_id TEXT PRIMARY KEY NOT NULL,
    kind TEXT NOT NULL,
    balance_paise INTEGER NOT NULL,
    at TEXT NOT NULL
  );
  CREATE TABLE pending_notifications (
    id TEXT PRIMARY KEY NOT NULL,
    received_at TEXT NOT NULL,
    payload TEXT NOT NULL
  );
  CREATE TABLE capture_log (
    fingerprint TEXT PRIMARY KEY NOT NULL,
    channel TEXT NOT NULL,
    sender TEXT NOT NULL,
    received_at TEXT NOT NULL,
    status TEXT NOT NULL,
    reason TEXT,
    raw_text TEXT
  );
  CREATE INDEX capture_log_sender_idx ON capture_log (sender);`,
  // Milestone 3: categories, account types, rules, patterns and budgets.
  `ALTER TABLE accounts ADD COLUMN account_type_id TEXT;
  ALTER TABLE accounts ADD COLUMN parent_id TEXT;
  ALTER TABLE accounts ADD COLUMN category_key TEXT;
  ALTER TABLE transactions ADD COLUMN category_reason TEXT;
  ALTER TABLE transactions ADD COLUMN category_rule_id TEXT;
  ALTER TABLE transactions ADD COLUMN user_set_fields TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE transactions ADD COLUMN note TEXT;
  CREATE TABLE account_types (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    class TEXT NOT NULL,
    in_net_worth INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT,
    deleted_at TEXT,
    dirty INTEGER NOT NULL DEFAULT 1,
    rev INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE rules (
    id TEXT PRIMARY KEY NOT NULL,
    kind TEXT NOT NULL,
    status TEXT NOT NULL,
    match TEXT NOT NULL,
    category_account_id TEXT NOT NULL,
    auto_confirm INTEGER NOT NULL DEFAULT 1,
    hits INTEGER NOT NULL DEFAULT 0,
    misses INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT,
    deleted_at TEXT,
    dirty INTEGER NOT NULL DEFAULT 1,
    rev INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX rules_dirty_idx ON rules (dirty);
  CREATE TABLE budgets (
    id TEXT PRIMARY KEY NOT NULL,
    month TEXT NOT NULL,
    category_account_id TEXT,
    limit_paise INTEGER,
    created_at TEXT NOT NULL,
    updated_at TEXT,
    deleted_at TEXT,
    dirty INTEGER NOT NULL DEFAULT 1,
    rev INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX budgets_dirty_idx ON budgets (dirty);
  CREATE TABLE merchant_cache (
    merchant TEXT PRIMARY KEY NOT NULL,
    category_key TEXT,
    display_name TEXT,
    confidence REAL NOT NULL,
    source TEXT NOT NULL,
    checked_at TEXT NOT NULL
  );
  CREATE INDEX accounts_parent_idx ON accounts (parent_id);`,
  // Milestone 4: recurring payments.
  `CREATE TABLE recurring (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    vpa TEXT,
    merchant TEXT,
    amount_paise INTEGER NOT NULL,
    cadence TEXT NOT NULL,
    anchor_day INTEGER,
    next_due TEXT NOT NULL,
    account_id TEXT,
    category_account_id TEXT,
    status TEXT NOT NULL,
    origin TEXT NOT NULL,
    mandate_ref TEXT,
    last_paid_at TEXT,
    last_transaction_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT,
    deleted_at TEXT,
    dirty INTEGER NOT NULL DEFAULT 1,
    rev INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX recurring_dirty_idx ON recurring (dirty);`,
  // Milestone 4: people, IOUs, splits and groups.
  `ALTER TABLE accounts ADD COLUMN vpa TEXT;
  ALTER TABLE accounts ADD COLUMN email TEXT;
  CREATE TABLE ious (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL,
    owner_name TEXT,
    owner_email TEXT,
    owner_vpa TEXT,
    person_account_id TEXT NOT NULL,
    direction TEXT NOT NULL,
    amount_paise INTEGER NOT NULL,
    reason TEXT,
    occurred_on TEXT NOT NULL,
    due_date TEXT,
    transaction_id TEXT,
    counterparty_email TEXT,
    counterparty_user_id TEXT,
    counterparty_person_account_id TEXT,
    counterparty_transaction_id TEXT,
    counterparty_vpa TEXT,
    confirmed_at TEXT,
    declined_at TEXT,
    response TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT,
    deleted_at TEXT,
    dirty INTEGER NOT NULL DEFAULT 1,
    rev INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX ious_dirty_idx ON ious (dirty);
  CREATE TABLE iou_payments (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL,
    iou_id TEXT NOT NULL,
    amount_paise INTEGER NOT NULL,
    paid_at TEXT NOT NULL,
    transaction_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT,
    deleted_at TEXT,
    dirty INTEGER NOT NULL DEFAULT 1,
    rev INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX iou_payments_iou_idx ON iou_payments (iou_id);
  CREATE INDEX iou_payments_dirty_idx ON iou_payments (dirty);
  CREATE TABLE split_groups (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    member_account_ids TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT,
    deleted_at TEXT,
    dirty INTEGER NOT NULL DEFAULT 1,
    rev INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE person_contacts (
    person_account_id TEXT PRIMARY KEY NOT NULL,
    contact_id TEXT NOT NULL
  );`,
  // App review round 1: a budget's month becomes optional (null is the default
  // for every month). Old rows meant "from this month on"; the server converts
  // them, so the phone drops its copy and pulls budgets again.
  `DROP TABLE budgets;
  CREATE TABLE budgets (
    id TEXT PRIMARY KEY NOT NULL,
    month TEXT,
    category_account_id TEXT,
    limit_paise INTEGER,
    created_at TEXT NOT NULL,
    updated_at TEXT,
    deleted_at TEXT,
    dirty INTEGER NOT NULL DEFAULT 1,
    rev INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX budgets_dirty_idx ON budgets (dirty);
  DELETE FROM kv WHERE key = 'sync.budgets.cursor';`,
  // App review round 1: group expenses (SPL-3).
  `ALTER TABLE transactions ADD COLUMN split_group_id TEXT;`,
  // Decision 0009: no overall budget; the month's total is the sum of category budgets (BUD-1).
  `UPDATE budgets SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), dirty = 1, rev = rev + 1
   WHERE category_account_id IS NULL AND deleted_at IS NULL;`,
  // Milestone 5: FD and RD terms (NW-2).
  `CREATE TABLE deposits (
    id TEXT PRIMARY KEY NOT NULL,
    account_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    amount_paise INTEGER NOT NULL,
    rate_bp INTEGER NOT NULL,
    start_date TEXT NOT NULL,
    maturity_date TEXT NOT NULL,
    payout TEXT NOT NULL DEFAULT 'reinvest',
    paid_from_account_id TEXT,
    payee TEXT,
    closed_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT,
    deleted_at TEXT,
    dirty INTEGER NOT NULL DEFAULT 1,
    rev INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX deposits_account_idx ON deposits (account_id);
  CREATE INDEX deposits_dirty_idx ON deposits (dirty);`,
  // Milestone 5: mutual fund holdings and daily NAVs (NW-3).
  `CREATE TABLE holdings (
    id TEXT PRIMARY KEY NOT NULL,
    account_id TEXT NOT NULL,
    scheme TEXT NOT NULL,
    isin TEXT,
    amfi_code TEXT,
    folio TEXT,
    amc TEXT,
    units_e4 INTEGER NOT NULL,
    cost_paise INTEGER NOT NULL,
    nav_e4 INTEGER,
    nav_date TEXT,
    as_of TEXT NOT NULL,
    sip_paise INTEGER,
    sip_day INTEGER,
    created_at TEXT NOT NULL,
    updated_at TEXT,
    deleted_at TEXT,
    dirty INTEGER NOT NULL DEFAULT 1,
    rev INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX holdings_account_idx ON holdings (account_id);
  CREATE INDEX holdings_dirty_idx ON holdings (dirty);
  CREATE TABLE navs (
    amfi_code TEXT PRIMARY KEY NOT NULL,
    isin TEXT,
    nav_e4 INTEGER NOT NULL,
    date TEXT NOT NULL
  );`,
  // Review 4: an icon the user picked for a category (CAT-1, decision 0013).
  `ALTER TABLE accounts ADD COLUMN icon TEXT;`,
  // Investments step: demat holdings, NPS and their prices (NW-5, NW-6, decision 0014).
  `ALTER TABLE holdings ADD COLUMN kind TEXT NOT NULL DEFAULT 'fund';
  ALTER TABLE holdings ADD COLUMN symbol TEXT;
  ALTER TABLE holdings ADD COLUMN cost_known INTEGER NOT NULL DEFAULT 1;
  CREATE TABLE prices (
    key TEXT PRIMARY KEY NOT NULL,
    price_e4 INTEGER NOT NULL,
    date TEXT NOT NULL
  );`,
  // UI revamp: fund charts and history (NW-3, decision 0015).
  `CREATE TABLE nav_history (
    amfi_code TEXT NOT NULL,
    month TEXT NOT NULL,
    nav_e4 INTEGER NOT NULL,
    date TEXT NOT NULL,
    PRIMARY KEY (amfi_code, month)
  );
  CREATE TABLE fund_transactions (
    id TEXT PRIMARY KEY NOT NULL,
    account_id TEXT NOT NULL,
    date TEXT NOT NULL,
    type TEXT NOT NULL,
    amount TEXT,
    units TEXT,
    nav TEXT
  );
  CREATE INDEX fund_transactions_account_idx ON fund_transactions (account_id);`,
  // CAT-7: a default note on rules and patterns.
  `ALTER TABLE rules ADD COLUMN note TEXT;`,
  // Multiple currencies (decision 0017): a currency on every amount, and exchange rates.
  `ALTER TABLE postings ADD COLUMN currency TEXT NOT NULL DEFAULT 'INR';
  ALTER TABLE recurring ADD COLUMN currency TEXT NOT NULL DEFAULT 'INR';
  ALTER TABLE ious ADD COLUMN currency TEXT NOT NULL DEFAULT 'INR';
  ALTER TABLE iou_payments ADD COLUMN currency TEXT NOT NULL DEFAULT 'INR';
  CREATE TABLE fx_rates (
    date TEXT NOT NULL,
    currency TEXT NOT NULL,
    per_inr_e9 TEXT NOT NULL,
    rate_date TEXT NOT NULL,
    PRIMARY KEY (date, currency)
  );`,
  // Several UPI IDs for a person (decision 0021).
  `ALTER TABLE accounts ADD COLUMN extra_vpas TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE accounts ADD COLUMN phone TEXT;`,
  // A credit card's credit limit (decision 0024).
  `ALTER TABLE accounts ADD COLUMN credit_limit_paise INTEGER;`,
  // A credit card's billing cycle and latest bill (decision 0024).
  `ALTER TABLE accounts ADD COLUMN statement_day INTEGER;
  ALTER TABLE accounts ADD COLUMN due_days INTEGER;
  ALTER TABLE accounts ADD COLUMN bill_statement_on TEXT;
  ALTER TABLE accounts ADD COLUMN bill_due_on TEXT;
  ALTER TABLE accounts ADD COLUMN bill_total_paise INTEGER;
  ALTER TABLE accounts ADD COLUMN bill_minimum_paise INTEGER;`,
  // Who a person is (decision 0025).
  `CREATE TABLE person_identifiers (
    id TEXT PRIMARY KEY NOT NULL,
    person_account_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    value TEXT NOT NULL,
    label TEXT,
    source TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT,
    deleted_at TEXT,
    dirty INTEGER NOT NULL DEFAULT 1,
    rev INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX person_identifiers_person_idx ON person_identifiers (person_account_id);
  CREATE INDEX person_identifiers_dirty_idx ON person_identifiers (dirty);`,
  // Shared items (decision 0026): replace IOUs, repayments and split groups.
  `DROP TABLE IF EXISTS ious;
  DROP TABLE IF EXISTS iou_payments;
  DROP TABLE IF EXISTS split_groups;
  CREATE TABLE shared_items (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    flow TEXT NOT NULL,
    amount_paise INTEGER NOT NULL,
    currency TEXT NOT NULL DEFAULT 'INR',
    occurred_on TEXT NOT NULL,
    reason TEXT,
    category_name TEXT,
    group_ref TEXT,
    counterparty_email TEXT,
    counterparty_user_id TEXT,
    answer TEXT,
    answered_at TEXT,
    my_answer TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT,
    deleted_at TEXT,
    dirty INTEGER NOT NULL DEFAULT 1,
    rev INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX shared_items_dirty_idx ON shared_items (dirty);
  CREATE TABLE item_links (
    id TEXT PRIMARY KEY NOT NULL,
    item_id TEXT NOT NULL,
    person_account_id TEXT NOT NULL,
    transaction_id TEXT,
    linked_kind TEXT,
    linked_flow TEXT,
    linked_paise INTEGER,
    linked_currency TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT,
    deleted_at TEXT,
    dirty INTEGER NOT NULL DEFAULT 1,
    rev INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX item_links_item_idx ON item_links (item_id);
  CREATE INDEX item_links_dirty_idx ON item_links (dirty);`,
  // Decision 0027: a repayment settled another way.
  `ALTER TABLE shared_items ADD COLUMN settled_outside INTEGER NOT NULL DEFAULT 0;`,
  // Decision 0031: the NAV each SIP order was allotted at.
  `CREATE TABLE nav_after (
    amfi_code TEXT NOT NULL,
    from_date TEXT NOT NULL,
    nav_e4 INTEGER NOT NULL,
    date TEXT NOT NULL,
    PRIMARY KEY (amfi_code, from_date)
  );`,
  // Decision 0034: carrying a budget's leftover or overspend into the next month (BUD-5).
  `CREATE TABLE budget_carries (
    id TEXT PRIMARY KEY NOT NULL,
    month TEXT NOT NULL,
    category_account_id TEXT NOT NULL,
    amount_paise INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT,
    deleted_at TEXT,
    dirty INTEGER NOT NULL DEFAULT 1,
    rev INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX budget_carries_dirty_idx ON budget_carries (dirty);`,
  // Decision 0034: an overspend comes off as many months as it needs, spread or stopped.
  `ALTER TABLE budget_carries ADD COLUMN spread_months INTEGER;
  ALTER TABLE budget_carries ADD COLUMN stopped_from TEXT;
  ALTER TABLE budget_carries ADD COLUMN continues_id TEXT;`,
  // Decision 0054: a SIP the user set, and SIP orders they confirmed.
  `ALTER TABLE holdings ADD COLUMN sip_user_set INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE sip_confirmations (
    id TEXT PRIMARY KEY NOT NULL,
    transaction_id TEXT NOT NULL,
    account_id TEXT NOT NULL,
    nav_date TEXT NOT NULL,
    units_e4 INTEGER,
    created_at TEXT NOT NULL,
    updated_at TEXT,
    deleted_at TEXT,
    dirty INTEGER NOT NULL DEFAULT 1,
    rev INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX sip_confirmations_account_idx ON sip_confirmations (account_id);
  CREATE INDEX sip_confirmations_dirty_idx ON sip_confirmations (dirty);`,
  // Decision 0057: entries the user said didn't pay a recurring payment.
  `ALTER TABLE recurring ADD COLUMN not_paid_by TEXT NOT NULL DEFAULT '[]';`,
  // HOME-7 (decision 0064): debits the user didn't make, and getting the money back.
  `CREATE TABLE disputes (
    id TEXT PRIMARY KEY NOT NULL,
    transaction_id TEXT NOT NULL,
    reported_at TEXT NOT NULL,
    steps TEXT NOT NULL DEFAULT '{}',
    bank_ref TEXT,
    cyber_ref TEXT,
    state TEXT NOT NULL DEFAULT 'open',
    created_at TEXT NOT NULL,
    updated_at TEXT,
    deleted_at TEXT,
    dirty INTEGER NOT NULL DEFAULT 1,
    rev INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX disputes_transaction_idx ON disputes (transaction_id);
  CREATE INDEX disputes_dirty_idx ON disputes (dirty);`,
  // BUD-7 (decision 0064): goals and yearly costs, and money set aside for them.
  `CREATE TABLE goals (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    target_paise INTEGER NOT NULL,
    currency TEXT NOT NULL DEFAULT 'INR',
    due_on TEXT,
    due_month INTEGER,
    due_day INTEGER,
    account_id TEXT,
    paused INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT,
    deleted_at TEXT,
    dirty INTEGER NOT NULL DEFAULT 1,
    rev INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX goals_dirty_idx ON goals (dirty);
  CREATE TABLE goal_asides (
    id TEXT PRIMARY KEY NOT NULL,
    goal_id TEXT NOT NULL,
    month TEXT NOT NULL,
    amount_paise INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT,
    deleted_at TEXT,
    dirty INTEGER NOT NULL DEFAULT 1,
    rev INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX goal_asides_goal_idx ON goal_asides (goal_id);
  CREATE INDEX goal_asides_dirty_idx ON goal_asides (dirty);`,
];
