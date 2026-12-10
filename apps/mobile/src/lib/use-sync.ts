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

/**
 * Pull to refresh for a tab: catches up on bank SMS that arrived while the
 * receiver couldn't run (CAP-2), syncs, then runs the budget and categorise
 * passes, and says so only when the server itself failed. Offline is shown
 * by the offline note and retried by itself.
 */
export function useSync() {
  const [refreshing, setRefreshing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  const sync = useCallback(async () => {
    let synced = false;
    try {
      if (isSmsReaderAvailable && hasSmsPermission() && (await hasImportedInbox())) await importInbox();
    } catch {
      // Messages that couldn't be read wait in the capture log; Settings → Bank SMS shows them.
    }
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
  }, []);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await sync();
    setRefreshing(false);
  }, [sync]);

  return { sync, refresh, refreshing, syncError };
}
