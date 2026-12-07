import { supabase } from './supabase';
import { notifyLedgerChange } from './events';
import { holdSync, recordClear, syncNow } from './sync';
import { wipeLocal } from './wipe';

/**
 * ACC-7: deletes every entry, account and category on the server and on
 * this phone, and keeps the sign-in, name and UPI ID. The app starts again
 * from first run, with the default categories back. Needs the network,
 * since the server copy goes first. The user's other phones empty
 * themselves at their next sync.
 */
export async function clearMyData(): Promise<void> {
  await holdSync(async () => {
    const { data: clearedAt, error } = await supabase.rpc('clear_my_data');
    if (error) throw error;
    await wipeLocal({ keepSession: true });
    await recordClear(clearedAt as string);
    await supabase.auth.updateUser({ data: { data_cleared_at: clearedAt } }).catch(() => {});
  });
  notifyLedgerChange();
  await syncNow().catch(() => {});
}

/**
 * ACC-4: deletes the sign-in and everything stored with it on the server
 * (every table cascades from the user), then signs out and empties this
 * phone. Needs the network, since the server copy goes first. Sync is held
 * meanwhile, so nothing on the phone is pushed back.
 */
export async function deleteAccount(): Promise<void> {
  await holdSync(async () => {
    const { error } = await supabase.functions.invoke('delete-account', { method: 'POST' });
    if (error) throw error;
    // The session is no longer valid on the server; this only clears it here.
    await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
    await wipeLocal({ keepSession: false });
  });
}
