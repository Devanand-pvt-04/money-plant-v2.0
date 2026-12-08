import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, Text } from 'react-native';
import { router } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import type { CategoryFlow } from '@money-plant/categoriser';
import { CategoryIcon } from '@/components/category-icon';
import { NewCategory } from '@/components/category-picker';
import { Sheet } from '@/components/sheet';
import { Button, Card, Chip, Chips, makeStyles, useColors } from '@/components/ui';
import { listCategories, type CategoryNode } from '@/lib/categories';
import { onLedgerChange } from '@/lib/events';

const GROUPS: { flow: CategoryFlow; label: string; note: string }[] = [
  { flow: 'expense', label: 'Spending', note: 'Money spent. Budgets and spending totals count these.' },
  { flow: 'moved', label: 'Not spending', note: "Money that leaves an account without being spent. Budgets and spending totals don't count these." },
  { flow: 'income', label: 'Income', note: 'Money coming in.' },
];

/**
 * CAT-1: the user's categories in their three groups. Each opens its own
 * page to rename, move, merge or delete it (CAT-5), and New category adds one
 * to the group shown, top level or inside a top-level one.
 */
export default function Categories() {
  const styles = useStyles();
  const [tree, setTree] = useState<CategoryNode[]>([]);
  const [flow, setFlow] = useState<CategoryFlow>('expense');
  const [creating, setCreating] = useState(false);

  const load = useCallback(() => {
    listCategories().then(setTree, () => {});
  }, []);

  useEffect(() => {
    load();
    return onLedgerChange(load);
  }, [load]);

  const group = GROUPS.find((g) => g.flow === flow)!;
  const roots = tree.filter((root) => root.flow === flow);

  return (
    <>
      <ScrollView contentContainerStyle={styles.container}>
        <Chips>
          {GROUPS.map((g) => (
            <Chip key={g.flow} label={g.label} selected={g.flow === flow} onPress={() => setFlow(g.flow)} />
          ))}
        </Chips>
        <Text style={styles.note}>{group.note}</Text>
        {roots.length === 0 && <Text style={styles.note}>No categories here yet.</Text>}
        {roots.map((root) => (
          <Card key={root.id} style={styles.card}>
            <Row node={root} />
            {root.children.map((child) => (
              <Row key={child.id} node={child} child />
            ))}
          </Card>
        ))}
        <Button title="New category" variant="secondary" onPress={() => setCreating(true)} />
      </ScrollView>
      <Sheet visible={creating} onClose={() => setCreating(false)} title="New category" tall>
        <NewCategory
          initialName=""
          parents={roots.filter((root) => !root.system)}
          flows={[flow]}
          onCancel={() => setCreating(false)}
          onCreated={() => setCreating(false)}
        />
      </Sheet>
    </>
  );
}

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
      <CategoryIcon category={node} size={child ? 28 : 34} />
      <Text style={styles.name}>{node.name}</Text>
      {node.system ? <Text style={styles.meta}>Built in</Text> : <Feather name="chevron-right" size={18} color={colors.muted} />}
    </Pressable>
  );
}

const useStyles = makeStyles((colors) => ({
  container: { padding: 16, paddingBottom: 48, gap: 8 },
  note: { fontSize: 14, color: colors.muted, lineHeight: 20, marginVertical: 8 },
  card: { paddingVertical: 8, gap: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
  child: { paddingLeft: 24 },
  name: { flex: 1, fontSize: 16, color: colors.text },
  meta: { fontSize: 13, color: colors.muted },
  pressed: { opacity: 0.7 },
}));
