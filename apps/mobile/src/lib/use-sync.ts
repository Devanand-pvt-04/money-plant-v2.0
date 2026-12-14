import { useCallback, useState } from 'react';
import { hasSmsPermission, isSmsReaderAvailable } from '../../modules/sms-reader';
import { categoriseWithAi } from './ai-categorise';
import { refreshAiReview } from './ai-review';
import { checkPaceAlerts, settleReviewChoices } from './budgets';
import { hasImportedInbox, importInbox } from './capture';
import { refreshDemat } from './demat';
import { refreshDeposits } from './deposits';
import { isOffline } from './errors';
import { refreshFunds } from './funds';
import { refreshRecurring } from './recurring';
import { scheduleMonthReview } from './review';
import { syncNow } from './sync';

/** Catching up (SMS, sync, the passes) on focus at most this often; pulling down always does it. */
const CATCH_UP_MS = 2 * 60_000;
let lastCatchUp = 0;
let running: Promise<string | null> | null = null;

/** Whether a catch-up on focus or on return to the app is due. */
export function catchUpDue(): boolean {
  return Date.now() - lastCatchUp > CATCH_UP_MS;
}

/**
 * Catches up on bank SMS that arrived while the receiver couldn't run (CAP-2),
 * syncs, then runs the budget and categorise passes. Concurrent calls share
 * one run. Resolves to an error to show, only when the server itself failed;
 * offline is shown by the offline note and retried by itself.
 */
export function syncAll(): Promise<string | null> {
  running ??= (async () => {
    lastCatchUp = Date.now();
    let synced = false;
    let error: string | null = null;
    try {
      if (isSmsReaderAvailable && hasSmsPermission() && (await hasImportedInbox())) await importInbox();
    } catch {
      // Messages that couldn't be read wait in the capture log; Settings → Bank SMS shows them.
    }
    try {
      await syncNow();
      synced = true;
    } catch (e) {
      error = isOffline(e) ? null : "Couldn't sync. Changes stay on this phone and go up next time.";
    }
    // The passes run on the phone, so they run offline too.
    // BUD-4: the review notification for the 1st of next month. BUD-2: pace alerts.
    void scheduleMonthReview().catch(() => {});
    void checkPaceAlerts().catch(() => {});
    // REC-1, REC-3, REC-4: payments seen paid, steady payments found, reminders rebuilt.
    void refreshRecurring().catch(() => {});
    // NW-2: RD instalments and FD payments become transfers into their deposits; maturity reminders.
    void refreshDeposits().catch(() => {});
    // NW-3: SIP debits become transfers into their funds; NAVs every 6 hours, SIP orders' NAVs as they come out.
    void refreshFunds().catch(() => {});
    // NW-5, NW-6: money to brokers and NPS becomes transfers into those accounts; closing prices and NPS NAVs every 6 hours.
    void refreshDemat().catch(() => {});
    // BUD-5, BUD-6 (decision 0043): answered carries and review covers follow the month's synced numbers.
    if (synced) await settleReviewChoices().catch(() => {});
    // CAT-2: only shops that rules, patterns and the dictionary couldn't place.
    if (synced) void categoriseWithAi().catch(() => {});
    // BUD-4 (decision 0047): last month's AI write-up, queued once the month ends, at most hourly.
    if (synced) void refreshAiReview().catch(() => {});
    return error;
  })().finally(() => {
    running = null;
  });
  return running;
}

/** Pull to refresh for a tab: syncs, then keeps any error to show. */
export function useSync() {
  const [refreshing, setRefreshing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  const sync = useCallback(async () => {
    setSyncError(await syncAll());
  }, []);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await sync();
    setRefreshing(false);
  }, [sync]);

  return { sync, refresh, refreshing, syncError };
}

/** Pull to refresh for a screen that loads with useLedger: syncs, then reloads it. */
export function usePullToRefresh(reload: () => unknown) {
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      setError(await syncAll());
    } finally {
      setRefreshing(false);
      reload();
    }
  }, [reload]);
  return { refreshing, onRefresh, error };
}
