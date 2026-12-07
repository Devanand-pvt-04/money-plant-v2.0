import { useCallback, useState } from 'react';
import { checkPaceAlerts, settleReviewChoices } from './budgets';
import { isOffline } from './errors';
import { refreshRecurring } from './recurring';
import { scheduleMonthReview } from './review';
import { syncNow } from './sync';

/**
 * Pull to refresh for a tab: syncs, then runs the budget passes, and says so
 * only when the server itself failed. Offline is shown by the offline note and retried by itself.
 */
export function useSync() {
  const [refreshing, setRefreshing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  const sync = useCallback(async () => {
    let synced = false;
    try {
      await syncNow();
      synced = true;
      setSyncError(null);
    } catch (e) {
      setSyncError(isOffline(e) ? null : "Couldn't sync. Changes stay on this phone and go up next time.");
    }
    // The passes run on the phone, so they run offline too.
    // BUD-4: the review notification for the 1st of next month. BUD-2: pace alerts.
    void scheduleMonthReview().catch(() => {});
    void checkPaceAlerts().catch(() => {});
    // REC-1, REC-3, REC-4: payments seen paid, steady payments found, reminders rebuilt.
    void refreshRecurring().catch(() => {});
    // BUD-5, BUD-6 (decision 0043): answered carries and review covers follow the month's synced numbers.
    if (synced) await settleReviewChoices().catch(() => {});
  }, []);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await sync();
    setRefreshing(false);
  }, [sync]);

  return { sync, refresh, refreshing, syncError };
}
