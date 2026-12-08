import { and, inArray, isNull } from 'drizzle-orm';
import { accounts, budgets } from '@money-plant/db-schema';
import { isNotificationAccessGranted, isSmsReaderAvailable } from '../../modules/sms-reader';
import { getDb } from './db';
import { kvGet, kvSet } from './kv';

/**
 * ACC-10: the "Finish setting up" card on Home, for the steps the first run
 * leaves out. It shows only for people who went through the first run on this
 * phone, and goes away once every step is done or the user hides it. Matching
 * payees to contacts joins the steps when contacts move over from v1.
 */

const STARTED_KEY = 'setup.started';
const DISMISSED_KEY = 'setup.dismissed';
const INVITED_KEY = 'setup.invited';

const INVESTMENT_TYPES = ['mutual_fund', 'stock', 'nps', 'savings_scheme', 'fd', 'rd'] as const;

export type SetupStep = 'notifications' | 'investments' | 'budget' | 'invite';

export interface SetupState {
  steps: { key: SetupStep; done: boolean }[];
  done: number;
}

/** Called when the first run finishes, so the card appears on Home. */
export async function startSetup(): Promise<void> {
  await kvSet(STARTED_KEY, new Date().toISOString());
}

export async function dismissSetup(): Promise<void> {
  await kvSet(DISMISSED_KEY, new Date().toISOString());
}

/** Inviting happens on the server; remember on the phone that the user did it once. */
export async function markInvited(): Promise<void> {
  await kvSet(INVITED_KEY, new Date().toISOString());
}

/** The card's state, or null when it shouldn't show. */
export async function setupState(): Promise<SetupState | null> {
  const [started, dismissed] = await Promise.all([kvGet(STARTED_KEY), kvGet(DISMISSED_KEY)]);
  if (!started || dismissed) return null;
  const db = await getDb();
  const [investments, budget, invited] = await Promise.all([
    db
      .select({ id: accounts.id })
      .from(accounts)
      .where(and(isNull(accounts.deletedAt), inArray(accounts.type, [...INVESTMENT_TYPES])))
      .limit(1),
    db.select({ id: budgets.id }).from(budgets).where(isNull(budgets.deletedAt)).limit(1),
    kvGet(INVITED_KEY),
  ]);
  const steps: SetupState['steps'] = [
    ...(isSmsReaderAvailable ? [{ key: 'notifications' as const, done: isNotificationAccessGranted() }] : []),
    { key: 'investments', done: investments.length > 0 },
    { key: 'budget', done: budget.length > 0 },
    { key: 'invite', done: invited !== null },
  ];
  const done = steps.filter((s) => s.done).length;
  return done === steps.length ? null : { steps, done };
}
