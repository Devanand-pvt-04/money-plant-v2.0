import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '@/components/text';
import { router } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import type { CategoryFlow } from '@money-plant/categoriser';
import { CategoryIcon } from '@/components/category-icon';
import { NewCategory } from '@/components/category-picker';
import { FormScroll } from '@/components/keyboard';
import { Sheet } from '@/components/sheet';
import { makeStyles, radius, useColors } from '@/components/ui';
import { listCategories, type CategoryNode } from '@/lib/categories';
import { onLedgerChange } from '@/lib/events';

const GROUPS: { flow: CategoryFlow; label: string; note: string }[] = [
  { flow: 'expense', label: 'Spending', note: 'Money spent. Budgets and spending totals count these.' },
  { flow: 'moved', label: 'Not spending', note: "Money that leaves an account without being spent. Budgets and spending totals don't count these." },
  { flow: 'income', label: 'Income', note: 'Money coming in.' },
];

/**
 * CAT-1: the user's categories in their three groups, with search. Each opens
 * its own page to rename, move, merge or delete it (CAT-5), and New adds one
 * to the group shown, top level or inside a top-level one.
 */
export default function Categories() {
  const colors = useColors();
  const styles = useStyles();
  const [tree, setTree] = useState<CategoryNode[]>([]);
  const [flow, setFlow] = useState<CategoryFlow>('expense');
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState('');

  const load = useCallback(() => {
    listCategories().then(setTree, () => {});
  }, []);

  useEffect(() => {
    load();
    return onLedgerChange(load);
  }, [load]);

  const group = GROUPS.find((g) => g.flow === flow)!;
  const roots = tree.filter((root) => root.flow === flow);
  // A parent shows when it or one of its sub-categories matches; matching sub-categories show under it.
  const q = query.trim().toLowerCase();
  const matches = (node: CategoryNode) => node.name.toLowerCase().includes(q);
  const shown = q
    ? roots
        .map((root) => ({ root, children: matches(root) ? root.children : root.children.filter(matches) }))
        .filter(({ root, children }) => matches(root) || children.length > 0)
    : roots.map((root) => ({ root, children: root.children }));

  return (
    <>
      <FormScroll contentContainerStyle={styles.container}>
        <View style={styles.segment}>
          {GROUPS.map((g) => (
            <Pressable
              key={g.flow}
              accessibilityRole="radio"
              accessibilityState={{ selected: flow === g.flow }}
              onPress={() => setFlow(g.flow)}
              style={[styles.segmentItem, flow === g.flow && styles.segmentOn]}
            >
              <Text style={[styles.segmentText, flow === g.flow && styles.segmentTextOn]} numberOfLines={1}>
                {g.label}
              </Text>
            </Pressable>
          ))}
        </View>
        <View style={styles.searchRow}>
          <View style={styles.search}>
            <Feather name="search" size={18} color={colors.muted} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Search categories"
              placeholderTextColor={colors.muted}
              accessibilityLabel="Search categories"
              style={styles.searchInput}
              autoCorrect={false}
              returnKeyType="search"
            />
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="New category" onPress={() => setCreating(true)} style={({ pressed }) => [styles.add, pressed && styles.addPressed]}>
            <Feather name="plus" size={18} color={colors.onInk} />
            <Text style={styles.addText}>New</Text>
          </Pressable>
        </View>
        {!q && <Text style={styles.meta}>{group.note}</Text>}
        {!q && roots.length === 0 && <Text style={styles.meta}>No categories here yet.</Text>}
        {shown.map(({ root, children }) => (
          <View key={root.id} style={styles.group}>
            <Row node={root} />
            {children.map((child) => (
              <Row key={child.id} node={child} child />
            ))}
          </View>
        ))}
        {q !== '' && shown.length === 0 && (
          <Pressable accessibilityRole="button" onPress={() => setCreating(true)} style={({ pressed }) => [styles.row, styles.group, pressed && styles.pressed]}>
            <Feather name="plus" size={18} color={colors.primary} />
            <Text style={[styles.name, styles.addMatch]} numberOfLines={1}>
              Add "{query.trim()}" as a category
            </Text>
          </Pressable>
        )}
      </FormScroll>
      <Sheet visible={creating} onClose={() => setCreating(false)} title="New category" tall>
        <NewCategory
          initialName={query.trim()}
          parents={roots.filter((root) => !root.system)}
          flows={[flow]}
          onCancel={() => setCreating(false)}
          onCreated={() => {
            setCreating(false);
            setQuery('');
          }}
        />
      </Sheet>
    </>
  );
}

/** A top-level category with its icon, or a sub-category indented under it without one. */
function Row({ node, child = false }: { node: CategoryNode; child?: boolean }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      disabled={node.system}
      onPress={() => router.push(`/category/${node.id}`)}
      style={({ pressed }) => [styles.row, child && styles.child, pressed && styles.pressed]}
    >
      {!child && <CategoryIcon category={node} size={30} />}
      <Text style={[styles.name, !child && styles.parent]} numberOfLines={1}>
        {node.name}
      </Text>
      {node.system ? <Text style={styles.meta}>Built in</Text> : <Feather name="chevron-right" size={18} color={colors.muted} />}
    </Pressable>
  );
}

const useStyles = makeStyles((colors) => ({
  container: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 48, gap: 10 },
  segment: { flexDirection: 'row', backgroundColor: colors.subtle, borderRadius: radius.sm, padding: 3 },
  segmentItem: { flex: 1, minHeight: 36, borderRadius: 8, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  segmentOn: { backgroundColor: colors.ink },
  segmentText: { fontSize: 14, fontWeight: '600', color: colors.muted },
  segmentTextOn: { color: colors.onInk },
  meta: { fontSize: 13, color: colors.muted, lineHeight: 19 },
  group: { backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingHorizontal: 14 },
  child: { paddingLeft: 56, minHeight: 44, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.divider },
  pressed: { backgroundColor: colors.pressed },
  name: { flex: 1, fontSize: 15, color: colors.text },
  parent: { fontWeight: '600' },
  addMatch: { color: colors.primary, fontWeight: '600' },
  searchRow: { flexDirection: 'row', gap: 8 },
  search: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 46, paddingHorizontal: 14, borderRadius: radius.md, backgroundColor: colors.subtle },
  searchInput: { flex: 1, fontSize: 15, color: colors.text, paddingVertical: 10 },
  add: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 46, paddingHorizontal: 16, borderRadius: radius.md, backgroundColor: colors.ink },
  addPressed: { opacity: 0.85 },
  addText: { fontSize: 15, fontWeight: '600', color: colors.onInk },
}));
