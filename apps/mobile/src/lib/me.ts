import { isVpa } from '@money-plant/core';
import { supabase } from './supabase';

/**
 * The signed-in user: the name friends will see on shared IOUs (IOU-2) and
 * the UPI ID that goes into "pay me" links (IOU-3). Kept in the Supabase
 * user's metadata, so every phone of the user has it.
 */
export interface Me {
  id: string;
  email: string | null;
  name: string | null;
  vpa: string | null;
}

export async function getMe(): Promise<Me> {
  const { data } = await supabase.auth.getSession();
  const user = data.session?.user;
  if (!user) throw new Error('Not signed in');
  const meta = (user.user_metadata ?? {}) as { name?: unknown; vpa?: unknown };
  return {
    id: user.id,
    email: user.email?.toLowerCase() ?? null,
    name: typeof meta.name === 'string' && meta.name ? meta.name : null,
    vpa: typeof meta.vpa === 'string' && meta.vpa ? meta.vpa : null,
  };
}

/** A name for the user: their own, or the part of their email before @. */
export function displayName(me: Me): string {
  return me.name ?? me.email?.split('@')[0] ?? '';
}

/** Needs the network: the metadata lives on the server. */
export async function updateMe(changes: { name: string; vpa: string }): Promise<void> {
  const vpa = changes.vpa.trim().toLowerCase() || null;
  if (vpa && !isVpa(vpa)) throw new Error('Enter a UPI ID like name@okaxis');
  const name = changes.name.trim().slice(0, 80) || null;
  const { error } = await supabase.auth.updateUser({ data: { name, vpa } });
  if (error) throw error;
}
