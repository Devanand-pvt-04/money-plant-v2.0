import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Text } from '@/components/text';
import Feather from '@expo/vector-icons/Feather';
import { displayName, getMe, type Me } from '@/lib/me';
import { supabase } from '@/lib/supabase';
import { makeStyles, useColors } from './ui';

/** The user's initial on a round tile, for the Home header and Settings. */
export function Avatar({ me, size = 40 }: { me: Me | null; size?: number }) {
  const colors = useColors();
  const styles = useStyles();
  const letter = me ? displayName(me).trim().charAt(0).toUpperCase() : '';
  return (
    <View style={[styles.avatar, { width: size, height: size, borderRadius: size / 2 }]}>
      {letter ? (
        <Text style={[styles.text, { fontSize: size * 0.4 }]}>{letter}</Text>
      ) : (
        <Feather name="user" size={size * 0.5} color={colors.primary} />
      )}
    </View>
  );
}

/**
 * The signed-in user, read again whenever the session changes. Saving the
 * name changes the session, so Home, still open behind Settings, shows the
 * new initial at once.
 */
export function useMe(): Me | null {
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => {
    const load = () => void getMe().then(setMe, () => setMe(null));
    load();
    // Deferred: calling supabase-js inside its own auth callback can deadlock.
    const { data } = supabase.auth.onAuthStateChange(() => void setTimeout(load, 0));
    return () => data.subscription.unsubscribe();
  }, []);
  return me;
}

const useStyles = makeStyles((colors) => ({
  avatar: { backgroundColor: colors.primarySurface, alignItems: 'center', justifyContent: 'center' },
  text: { fontWeight: '700', color: colors.primary },
}));
