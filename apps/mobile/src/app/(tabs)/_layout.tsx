import type { ComponentProps } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Feather from '@expo/vector-icons/Feather';
import { router } from 'expo-router';
import { Tabs } from 'expo-router/js-tabs';
import { Text } from '@/components/text';
import { useColors } from '@/components/ui';
import { countPending } from '@/lib/ledger';
import { useLedger } from '@/lib/use-ledger';

type IconName = ComponentProps<typeof Feather>['name'];

/** The active tab's icon sits on a sage pill (decision 0015). */
function icon(name: IconName) {
  return ({ focused }: { focused: boolean }) => <TabIcon name={name} focused={focused} />;
}

function TabIcon({ name, focused }: { name: IconName; focused: boolean }) {
  const colors = useColors();
  return (
    <View style={[pill, focused && { backgroundColor: colors.primarySurface }]}>
      <Feather name={name} color={focused ? colors.primary : colors.muted} size={20} />
    </View>
  );
}

const pill = { width: 56, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' } as const;

/**
 * NAV-1: the five places a user goes every day. Everything else opens on top
 * of them. Quick add floats over every tab, in the same spot (decision 0060).
 * Tab names and titles use the app's Text, so they grow with the phone's font
 * size only as far as the rest of the app.
 */
export default function TabsLayout() {
  const colors = useColors();
  const { data: pending } = useLedger(countPending, 0, 'tab badge');
  const insets = useSafeAreaInsets();
  return (
    <View style={StyleSheet.absoluteFill}>
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: colors.text,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: { height: 64 + insets.bottom, paddingTop: 6, backgroundColor: colors.surface, borderTopColor: colors.border },
        tabBarIconStyle: { width: 56, height: 30 },
        tabBarLabel: ({ focused, children }) => (
          <Text style={{ fontSize: 11, fontWeight: '600', marginTop: 2, color: focused ? colors.text : colors.muted }} numberOfLines={1}>
            {children}
          </Text>
        ),
        headerShadowVisible: false,
        headerStyle: { backgroundColor: colors.background },
        headerTitleAlign: 'left',
        headerTitle: ({ children }) => (
          <Text accessibilityRole="header" style={{ fontSize: 22, fontWeight: '700', color: colors.text }} numberOfLines={1}>
            {children}
          </Text>
        ),
        sceneStyle: { backgroundColor: colors.background },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Home', headerShown: false, tabBarIcon: icon('home') }} />
      <Tabs.Screen
        name="activity"
        options={{
          title: 'Activity',
          tabBarIcon: icon('list'),
          // LED-6: entries waiting for a look.
          tabBarBadge: pending > 0 ? pending : undefined,
          tabBarBadgeStyle: { backgroundColor: colors.warning, color: colors.onInk, fontSize: 10 },
        }}
      />
      <Tabs.Screen name="budgets" options={{ title: 'Budgets', tabBarIcon: icon('pie-chart') }} />
      <Tabs.Screen name="accounts" options={{ title: 'Accounts', headerShown: false, tabBarIcon: icon('credit-card') }} />
      <Tabs.Screen name="people" options={{ title: 'People', tabBarIcon: icon('users') }} />
    </Tabs>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Quick add"
        onPress={() => router.push('/quick-add')}
        style={({ pressed }) => [fab, { bottom: 64 + insets.bottom + 20, backgroundColor: colors.ink }, pressed && { opacity: 0.85 }]}
      >
        <Feather name="plus" size={26} color={colors.onInk} />
      </Pressable>
    </View>
  );
}

const fab = { position: 'absolute', right: 16, width: 56, height: 56, borderRadius: 20, alignItems: 'center', justifyContent: 'center', elevation: 4 } as const;
