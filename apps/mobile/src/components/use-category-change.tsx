import { useState } from 'react';
import { Alert } from 'react-native';
import type { CategoryFlow } from '@money-plant/categoriser';
import { listCategories, type CategoryNode } from '@/lib/categories';
import { addRule, setCategoryForEntries } from '@/lib/entries';
import { CategoryPicker } from './category-picker';

/**
 * The change-category flow shared by Review and the entry screen: pick a
 * category, then offer "always do this" (CAT-3) and mention any pattern the
 * correction completed (CAT-8). Bulk review passes several entries from one
 * payee.
 */
export function useCategoryChange() {
  const [target, setTarget] = useState<{ ids: string[]; merchant: string | null } | null>(null);
  const [tree, setTree] = useState<CategoryNode[]>([]);

  async function open(ids: string[], flow: CategoryFlow, merchant: string | null) {
    const all = await listCategories();
    // Spending entries pick from spending and not-spending categories; money in from income ones.
    setTree(all.filter((c) => (flow === 'income' ? c.flow === 'income' : c.flow !== 'income')));
    setTarget({ ids, merchant });
  }

  async function pick(category: CategoryNode) {
    if (!target) return;
    const { ids, merchant } = target;
    setTarget(null);
    try {
      const { offer, proposed } = await setCategoryForEntries(ids, category.id);
      const label = offer?.merchant ? (merchant ?? offer.merchant) : offer?.vpa;
      if (offer && label) {
        Alert.alert(`Always use ${category.name}?`, `Put every payment ${offer.direction === 'credit' ? 'from' : 'to'} ${label} in ${category.name}.`, [
          { text: 'Just this once', style: 'cancel' },
          { text: 'Always', onPress: () => void addRule(offer, category.id).catch(() => {}) },
        ]);
      } else if (proposed > 0) {
        Alert.alert('New pattern', 'A few of your recent entries look alike. Open Review to accept or decline the pattern.');
      }
    } catch (e) {
      Alert.alert("Couldn't change the category", e instanceof Error ? e.message : 'Try again.');
    }
  }

  const picker = <CategoryPicker visible={target !== null} categories={tree} onPick={(c) => void pick(c)} onClose={() => setTarget(null)} />;
  return {
    picker,
    change: (ids: string | string[], flow: CategoryFlow, merchant: string | null) => void open(typeof ids === 'string' ? [ids] : ids, flow, merchant),
  };
}
