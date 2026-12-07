import { and, eq, isNull } from 'drizzle-orm';
import { DEFAULT_CATEGORIES, flowOfKey, type CategoryFlow, type CategoryLook, type UserCategory } from '@money-plant/categoriser';
import { accounts } from '@money-plant/db-schema';
import { getDb } from './db';
import { currentUserId, derivedId } from './ids';
import { kvGet, kvSet } from './kv';

export interface CategoryNode extends UserCategory {
  /** The icon the user picked; null lets the name and key decide (CAT-1). */
  icon: string | null;
  /** For a sub-category: its parent, so it can share the parent's look. */
  parent: CategoryLook | null;
  flow: CategoryFlow;
  children: CategoryNode[];
}

const SEEDED_KEY = 'categories.seeded';

/**
 * CAT-1: creates the default categories once per user on this phone. Ids are
 * derived from the user id and the key, so a second phone writes the same
 * rows instead of duplicates, and a category the user deleted (a soft-deleted
 * row) is not brought back.
 */
export async function ensureDefaultCategories(): Promise<void> {
  const userId = await currentUserId();
  if ((await kvGet(SEEDED_KEY)) === userId) return;
  const db = await getDb();
  const createdAt = new Date().toISOString();
  const ids = new Map<string, string>();
  for (const category of DEFAULT_CATEGORIES) ids.set(category.key, await derivedId(`category:${category.key}`));
  db.transaction((t) => {
    for (const category of DEFAULT_CATEGORIES) {
      t.insert(accounts)
        .values({
          id: ids.get(category.key)!,
          type: 'category',
          name: category.name,
          institution: null,
          last4: null,
          parentId: null,
          categoryKey: category.key,
          createdAt,
          dirty: 1,
        })
        .onConflictDoNothing()
        .run();
    }
  });
  await kvSet(SEEDED_KEY, userId);
}

/** All live categories as a two-level tree, sorted by name (CAT-1, CAT-5). */
export async function listCategories(): Promise<CategoryNode[]> {
  const db = await getDb();
  const rows = db
    .select()
    .from(accounts)
    .where(and(eq(accounts.type, 'category'), isNull(accounts.deletedAt)))
    .all();
  const nodes = rows.map(
    (row): CategoryNode => ({
      id: row.id,
      name: row.name,
      parentId: row.parentId,
      key: row.categoryKey,
      icon: row.icon,
      parent: null,
      flow: flowOfKey(row.categoryKey),
      children: [],
    }),
  );
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const roots: CategoryNode[] = [];
  for (const node of nodes) {
    const parent = node.parentId ? byId.get(node.parentId) : undefined;
    if (parent) {
      parent.children.push(node);
      node.parent = { key: parent.key, name: parent.name, icon: parent.icon };
    } else roots.push(node);
  }
  const order = (a: CategoryNode, b: CategoryNode) => a.name.localeCompare(b.name);
  for (const node of roots) node.children.sort(order);
  return roots.sort(order);
}

/** Every category, parents before their children. */
export function flatten(tree: readonly CategoryNode[]): CategoryNode[] {
  return tree.flatMap((node) => [node, ...node.children]);
}

/** "Food › Lunch" for every category id, for labels. */
export async function categoryNames(): Promise<Map<string, string>> {
  const all = flatten(await listCategories());
  const byId = new Map(all.map((c) => [c.id, c]));
  return new Map(all.map((c) => [c.id, c.parentId && byId.get(c.parentId) ? `${byId.get(c.parentId)!.name} › ${c.name}` : c.name]));
}
