import { useCallback, useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import type { CategoryFlow } from '@money-plant/categoriser';
import { CategoryIcon } from '@/components/category-icon';
import { Card, Chip, Chips, makeStyles } from '@/components/ui';
import { listCategories, type CategoryNode } from '@/lib/categories';
import { onLedgerChange } from '@/lib/events';

const GROUPS: { flow: CategoryFlow; label: string; note: string }[] = [
  { flow: 'expense', label: 'Spending', note: 'Money spent. Budgets and spending totals count these.' },
  { flow: 'moved', label: 'Not spending', note: "Money that leaves an account without being spent. Budgets and spending totals don't count these." },
  { flow: 'income', label: 'Income', note: 'Money coming in.' },
];

/**
 * CAT-1: the user's categories in their three groups. Read-only until the
 * screens for adding, renaming and moving categories come over from v1.
 */
export default function Categories() {
  const styles = useStyles();
  const [tree, setTree] = useState<CategoryNode[]>([]);
  const [flow, setFlow] = useState<CategoryFlow>('expense');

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
    </ScrollView>
  );
}

function Row({ node, child = false }: { node: CategoryNode; child?: boolean }) {
  const styles = useStyles();
  return (
    <View style={[styles.row, child && styles.child]}>
      <CategoryIcon category={node} size={child ? 28 : 34} />
      <Text style={styles.name}>{node.name}</Text>
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  container: { padding: 16, paddingBottom: 48, gap: 8 },
  note: { fontSize: 14, color: colors.muted, lineHeight: 20, marginVertical: 8 },
  card: { paddingVertical: 8, gap: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
  child: { paddingLeft: 24 },
  name: { flex: 1, fontSize: 16, color: colors.text },
}));
