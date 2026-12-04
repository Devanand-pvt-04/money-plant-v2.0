import { useCallback, useState } from 'react';
import { isOffline } from './errors';
import { syncNow } from './sync';

/**
 * Pull to refresh for a tab: syncs, and says so only when the server itself
 * failed. Offline is shown by the offline note and retried by itself.
 */
export function useSync() {
  const [refreshing, setRefreshing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  const sync = useCallback(async () => {
    try {
      await syncNow();
      setSyncError(null);
    } catch (e) {
      setSyncError(isOffline(e) ? null : "Couldn't sync. Changes stay on this phone and go up next time.");
    }
  }, []);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await sync();
    setRefreshing(false);
  }, [sync]);

  return { sync, refresh, refreshing, syncError };
}
