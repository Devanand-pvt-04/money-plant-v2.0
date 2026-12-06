import { supabase } from './supabase';
import { holdSync } from './sync';
import { wipeLocal } from './wipe';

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
