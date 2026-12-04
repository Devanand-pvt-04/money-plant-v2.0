import { useState } from 'react';
import { FlatList, Pressable, Text, TextInput, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import type { CategoryNode } from '@/lib/categories';
import { CategoryIcon } from './category-icon';
import { Sheet } from './sheet';
import { makeStyles, radius, useColors } from './ui';

/**
 * NAV-2: pick a category, with search. Sub-categories show under their
 * parent. Adding a category from here comes with the category editing screens.
 */
export function CategoryPicker(props: { visible: boolean; categories: readonly CategoryNode[]; onPick: (category: CategoryNode) => void; onClose: () => void }) {
  const colors = useColors();
  const styles = useStyles();
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const rows = props.categories
    .flatMap((root) => [root, ...root.children])
    .filter((c) => !q || c.name.toLowerCase().includes(q) || (c.parent?.name.toLowerCase().includes(q) ?? false));

  function close() {
    setQuery('');
    props.onClose();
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
    </Sheet>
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
}));
