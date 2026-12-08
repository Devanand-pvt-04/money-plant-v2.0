import type { ComponentProps } from 'react';
import { Platform, Pressable, ScrollView, Switch, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import * as Updates from 'expo-updates';
import Feather from '@expo/vector-icons/Feather';
import { Avatar, useMe } from '@/components/avatar';
import { Card, SectionTitle, makeStyles, useColors } from '@/components/ui';
import { setRoundSummaries, useRoundSummaries } from '@/lib/rounding';
import { signOut } from '@/lib/session';
import { setThemePreference, useThemePreference, type ThemePreference } from '@/lib/theme';

const THEMES: { key: ThemePreference; label: string }[] = [
  { key: 'system', label: 'Phone' },
  { key: 'light', label: 'Light' },
  { key: 'dark', label: 'Dark' },
];

/**
 * NAV-1: settings, opened from the avatar on Home. App lock and the other
 * switches join as they move over from v1.
 */
export default function Settings() {
  const colors = useColors();
  const styles = useStyles();
  const theme = useThemePreference();
  const rounded = useRoundSummaries();
  const me = useMe();

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Profile"
        onPress={() => router.push('/profile')}
        style={({ pressed }) => [styles.profile, pressed && styles.pressed]}
      >
        <Avatar me={me} size={48} />
        <View style={styles.grow}>
          <Text style={styles.name} numberOfLines={1}>
            {me?.name ?? 'Add your name'}
          </Text>
          {me?.email && (
            <Text style={styles.meta} numberOfLines={1}>
              {me.email}
            </Text>
          )}
        </View>
        <Feather name="chevron-right" size={18} color={colors.muted} />
      </Pressable>

      <SectionTitle>App</SectionTitle>
      <Card style={styles.card}>
        <View style={styles.row}>
          <Feather name="moon" size={18} color={colors.muted} />
          <Text style={[styles.name, styles.grow]}>Appearance</Text>
          <View style={styles.segment}>
            {THEMES.map((t) => (
              <Pressable
                key={t.key}
                accessibilityRole="radio"
                accessibilityState={{ selected: theme === t.key }}
                onPress={() => theme !== t.key && setThemePreference(t.key)}
                style={[styles.segmentItem, theme === t.key && styles.segmentOn]}
              >
                <Text style={[styles.segmentText, theme === t.key && styles.segmentTextOn]}>{t.label}</Text>
              </Pressable>
            ))}
          </View>
        </View>
        <View style={[styles.row, styles.divided]}>
          <Feather name="hash" size={18} color={colors.muted} />
          <View style={styles.grow}>
            <Text style={styles.name}>Round off totals</Text>
            <Text style={styles.meta}>Totals, balances and charts in whole units. Entries and splits stay exact.</Text>
          </View>
          <Switch value={rounded} onValueChange={setRoundSummaries} accessibilityLabel="Round off totals" />
        </View>
        <Link icon="tag" title="Categories" href="/categories" />
        <Link icon="layers" title="Account types" href="/account-types" />
        <Link icon="repeat" title="Recurring payments" href="/recurring" />
        <Link icon="zap" title="Rules and patterns" href="/rules" />
      </Card>

      {Platform.OS === 'android' && (
        <>
          <SectionTitle>Capture</SectionTitle>
          <Card style={styles.card}>
            <Link icon="message-square" title="Bank SMS" href="/capture" first />
          </Card>
        </>
      )}

      <SectionTitle>Your data</SectionTitle>
      <Card style={styles.card}>
        <Link icon="database" title="Export, clear or delete" href="/data" first />
      </Card>

      <SectionTitle>Version</SectionTitle>
      <Card style={styles.card}>
        <View style={styles.row}>
          <Feather name="info" size={18} color={colors.muted} />
          <Text style={[styles.meta, styles.grow]}>
            Money Plant {Updates.runtimeVersion ?? 'development build'}
            {Updates.updateId ? ` · update ${Updates.updateId.slice(0, 8)}` : ''}
          </Text>
        </View>
      </Card>

      <Pressable accessibilityRole="button" onPress={() => void signOut()} style={({ pressed }) => [styles.signOut, pressed && styles.pressed]}>
        <Text style={styles.signOutText}>Sign out</Text>
      </Pressable>
    </ScrollView>
  );
}

function Link(props: { icon: ComponentProps<typeof Feather>['name']; title: string; href: Href; first?: boolean }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push(props.href)}
      style={({ pressed }) => [styles.row, !props.first && styles.divided, pressed && styles.pressed]}
    >
      <Feather name={props.icon} size={18} color={colors.muted} />
      <Text style={[styles.name, styles.grow]}>{props.title}</Text>
      <Feather name="chevron-right" size={18} color={colors.muted} />
    </Pressable>
  );
}

const useStyles = makeStyles((colors) => ({
  container: { padding: 16, paddingBottom: 48, gap: 8 },
  profile: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, paddingHorizontal: 4, borderRadius: 14 },
  card: { padding: 0, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingHorizontal: 16, paddingVertical: 10 },
  divided: { borderTopWidth: 1, borderTopColor: colors.divider },
  pressed: { backgroundColor: colors.pressed },
  grow: { flex: 1, minWidth: 0 },
  name: { fontSize: 15, color: colors.text },
  meta: { fontSize: 13, color: colors.muted },
  segment: { flexDirection: 'row', backgroundColor: colors.subtle, borderRadius: 999, padding: 3 },
  segmentItem: { paddingHorizontal: 12, minHeight: 32, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  segmentOn: { backgroundColor: colors.ink },
  segmentText: { fontSize: 13, fontWeight: '600', color: colors.muted },
  segmentTextOn: { color: colors.onInk },
  signOut: { alignSelf: 'center', marginTop: 24, paddingHorizontal: 20, paddingVertical: 12, borderRadius: 12 },
  signOutText: { fontSize: 15, fontWeight: '600', color: colors.danger },
}));
