import { useState } from 'react';
import { FlatList, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import type { CategoryFlow } from '@money-plant/categoriser';
import { wantIcon } from '@/lib/ai-icons';
import { createCategory, flatten, listCategories, type CategoryNode } from '@/lib/categories';
import { toError } from '@/lib/errors';
import { CategoryIcon } from './category-icon';
import { Sheet } from './sheet';
import { Button, Chip, Chips, ErrorText, Field, makeStyles, radius, useColors } from './ui';

const FLOW_LABELS: Record<CategoryFlow, string> = { expense: 'Spending', moved: 'Not spending', income: 'Income' };

/**
 * NAV-2: pick a category, with search. Sub-categories show under their
 * parent. "New category" at the end makes one without leaving the screen and
 * picks it; screens that only choose among existing ones turn it off.
 */
export function CategoryPicker(props: {
  visible: boolean;
  categories: readonly CategoryNode[];
  /** Offer "New category" (NAV-2). On by default. */
  allowCreate?: boolean;
  onPick: (category: CategoryNode) => void;
  onClose: () => void;
}) {
  const colors = useColors();
  const styles = useStyles();
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const allowCreate = props.allowCreate ?? true;
  const q = query.trim().toLowerCase();
  const rows = props.categories
    .flatMap((root) => [root, ...root.children])
    .filter((c) => !q || c.name.toLowerCase().includes(q) || (c.parent?.name.toLowerCase().includes(q) ?? false));
  const exact = q !== '' && flatten(props.categories).some((c) => c.name.toLowerCase() === q);
  // A new category can go in any group the list offers; Uncategorised can't hold one.
  const parents = props.categories.filter((c) => !c.system && c.parentId === null);
  const flows = (Object.keys(FLOW_LABELS) as CategoryFlow[]).filter((f) => props.categories.some((c) => c.flow === f));

  function close() {
    setQuery('');
    setCreating(false);
    props.onClose();
  }

  async function created(id: string) {
    const made = flatten(await listCategories()).find((c) => c.id === id);
    setQuery('');
    setCreating(false);
    if (made) props.onPick(made);
    else props.onClose();
  }

  if (creating) {
    return (
      <Sheet visible={props.visible} onClose={close} title="New category" tall>
        <NewCategory
          initialName={exact ? '' : query.trim()}
          parents={parents}
          flows={flows.length > 0 ? flows : ['expense']}
          onCancel={() => setCreating(false)}
          onCreated={(id) => void created(id)}
        />
      </Sheet>
    );
  }

  return (
    <Sheet visible={props.visible} onClose={close} title="Category" tall>
      <View style={styles.search}>
        <Feather name="search" size={18} color={colors.muted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search categories"
          placeholderTextColor={colors.placeholder}
          accessibilityLabel="Search categories"
          style={styles.searchInput}
          autoCorrect={false}
        />
      </View>
      <FlatList
        data={rows}
        keyExtractor={(c) => c.id}
        keyboardShouldPersistTaps="handled"
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={item.parent ? `${item.parent.name}, ${item.name}` : item.name}
            onPress={() => {
              setQuery('');
              props.onPick(item);
            }}
            style={({ pressed }) => [styles.row, item.parentId !== null && styles.child, pressed && styles.pressed]}
          >
            <CategoryIcon category={item} size={item.parentId ? 28 : 32} />
            <Text style={styles.name}>{item.name}</Text>
          </Pressable>
        )}
        ListEmptyComponent={<Text style={styles.empty}>No category matches.</Text>}
      />
      {allowCreate && (
        <Pressable accessibilityRole="button" onPress={() => setCreating(true)} style={({ pressed }) => [styles.create, pressed && styles.pressed]}>
          <Feather name="plus" size={18} color={colors.primary} />
          <Text style={styles.createText} numberOfLines={1}>
            {q && !exact ? `New category "${query.trim()}"` : 'New category'}
          </Text>
        </Pressable>
      )}
    </Sheet>
  );
}

/**
 * CAT-1: the short form behind "New category": a name, and optionally a
 * top-level category to sit inside (two levels deep, CAT-5). A sub-category
 * takes its parent's group; a top-level one picks its group when there is
 * more than one to choose from.
 */
export function NewCategory(props: {
  initialName: string;
  /** Top-level categories it can go inside. */
  parents: readonly CategoryNode[];
  /** The groups a top-level category can be in; the first is the default. */
  flows: readonly CategoryFlow[];
  onCancel: () => void;
  onCreated: (id: string) => void;
}) {
  const styles = useStyles();
  const [name, setName] = useState(props.initialName);
  const [flow, setFlow] = useState<CategoryFlow>(props.flows[0] ?? 'expense');
  const [parentId, setParentId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const parents = props.parents.filter((p) => p.flow === flow);

  async function save() {
    if (!name.trim() || saving) return;
    setSaving(true);
    setError(null);
    try {
      const id = await createCategory({ name, parentId, flow });
      // CAT-1: a name that matches no icon asks the AI for one.
      wantIcon(id, name).catch(() => {});
      props.onCreated(id);
    } catch (e) {
      setSaving(false);
      setError(toError(e).message);
    }
  }

  return (
    <View style={styles.form}>
      <Field
        label="Name"
        value={name}
        onChangeText={setName}
        placeholder="Breakfast"
        accessibilityLabel="Name"
        maxLength={40}
        autoFocus
        returnKeyType="done"
        onSubmitEditing={() => void save()}
      />
      {props.flows.length > 1 && (
        <>
          <Text style={styles.label}>Group</Text>
          <Chips>
            {props.flows.map((f) => (
              <Chip
                key={f}
                label={FLOW_LABELS[f]}
                selected={f === flow}
                onPress={() => {
                  setFlow(f);
                  setParentId(null);
                }}
              />
            ))}
          </Chips>
        </>
      )}
      {parents.length > 0 && (
        <>
          <Text style={styles.label}>Inside</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.parents} keyboardShouldPersistTaps="handled">
            {[null, ...parents].map((p) => {
              const selected = (p?.id ?? null) === parentId;
              return (
                <Pressable
                  key={p?.id ?? 'none'}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  onPress={() => setParentId(p?.id ?? null)}
                  style={[styles.parentOption, selected && styles.parentOptionOn]}
                >
                  {p && <CategoryIcon category={p} size={22} />}
                  <Text style={[styles.parentText, selected && styles.parentTextOn]}>{p ? p.name : 'Nothing, its own category'}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </>
      )}
      {error && <ErrorText>{error}</ErrorText>}
      <View style={styles.actions}>
        <Button title="Add category" onPress={() => void save()} disabled={!name.trim()} loading={saving} />
        <Button title="Back" variant="secondary" onPress={props.onCancel} />
      </View>
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: radius.md,
    backgroundColor: colors.subtle,
  },
  searchInput: { flex: 1, fontSize: 15, color: colors.text },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingHorizontal: 8, borderRadius: 12 },
  child: { paddingLeft: 32 },
  pressed: { backgroundColor: colors.pressed },
  name: { flex: 1, fontSize: 15, color: colors.text },
  empty: { fontSize: 14, color: colors.muted, padding: 8 },
  create: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 50,
    marginTop: 8,
    paddingHorizontal: 12,
    borderRadius: radius.md,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.primary,
  },
  createText: { fontSize: 15, fontWeight: '600', color: colors.primary },
  form: { gap: 6 },
  label: { fontSize: 13, fontWeight: '600', color: colors.muted, marginTop: 8 },
  parents: { gap: 8, paddingVertical: 4 },
  parentOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 40,
    paddingHorizontal: 12,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
  },
  parentOptionOn: { borderColor: colors.ink, backgroundColor: colors.subtle },
  parentText: { fontSize: 14, color: colors.secondary },
  parentTextOn: { color: colors.text, fontWeight: '600' },
  actions: { gap: 10, marginTop: 16 },
}));
