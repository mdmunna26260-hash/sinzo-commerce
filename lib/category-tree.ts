/* 3-level category tree helpers (main → sub → child).
   Shared by the admin catalog UI, the product form and the storefront nav. */

export type CatLike = { id: number; name: string; slug: string; parentId?: number | null; position?: number };
type IdParent = { id: number; parentId?: number | null };

export type CatNode<T extends CatLike = CatLike> = T & {
  level: number;          // 1 = main, 2 = sub, 3 = child
  children: CatNode<T>[];
  path: string;           // "Main › Sub › Child"
};

export const MAX_CATEGORY_DEPTH = 3;

/** Build a forest from a flat list; returns roots (level 1) with nested children. */
export function buildCategoryTree<T extends CatLike>(cats: T[]): CatNode<T>[] {
  const byId = new Map<number, CatNode<T>>();
  for (const c of cats) byId.set(c.id, { ...c, level: 1, children: [], path: c.name });
  const roots: CatNode<T>[] = [];
  for (const node of byId.values()) {
    if (node.parentId && byId.has(node.parentId)) {
      const parent = byId.get(node.parentId)!;
      parent.children.push(node);
    } else {
      roots.push(node);
    }
  }
  const setPath = (n: CatNode<T>, level = 1, parentPath = "") => {
    n.level = level;
    n.path = parentPath ? `${parentPath} › ${n.name}` : n.name;
    for (const ch of n.children) setPath(ch, level + 1, n.path);
  };
  for (const r of roots) setPath(r);
  // position (admin reorder) first, then name — position is 0 for legacy rows
  const byName = (a: CatNode<T>, b: CatNode<T>) => (a.position ?? 0) - (b.position ?? 0) || a.name.localeCompare(b.name);
  const sortRec = (nodes: CatNode<T>[]) => { nodes.sort(byName); for (const n of nodes) sortRec(n.children); };
  sortRec(roots);
  return roots;
}

/** Pre-order flatten of the forest (parents always before their children). */
export function flattenCategoryTree<T extends CatLike>(cats: T[]): CatNode<T>[] {
  const out: CatNode<T>[] = [];
  const walk = (nodes: CatNode<T>[]) => { for (const n of nodes) { out.push(n); walk(n.children); } };
  walk(buildCategoryTree(cats));
  return out;
}

/** Depth of a category given the flat list (1 = main). Unknown parents count as root. */
export function categoryLevel(cats: IdParent[], id: number): number {
  const byId = new Map(cats.map((c) => [c.id, c]));
  let level = 1;
  let cur = byId.get(id);
  const seen = new Set<number>();
  while (cur?.parentId && byId.has(cur.parentId) && !seen.has(cur.parentId)) {
    seen.add(cur.parentId);
    level++;
    cur = byId.get(cur.parentId);
  }
  return level;
}

/** "Main › Sub › Child" label for a category. */
export function categoryPathLabel(cats: CatLike[], id: number): string {
  const flat = flattenCategoryTree(cats);
  return flat.find((c) => c.id === id)?.path || "";
}

/** Nav labels stay compatible with the desktop header and filters; identity and
 * parent information let the mobile drawer preserve the actual hierarchy. */
export type NavCategory = { name: string; slug: string; id?: number; parentId?: number | null; rawName?: string; position?: number };
export function navCats<T extends CatLike>(cats: T[]): NavCategory[] {
  return flattenCategoryTree(cats).map((c) => ({
    name: c.level > 1 ? "↳ ".repeat(c.level - 1) + c.name : c.name,
    rawName: c.name,
    slug: c.slug,
    id: c.id,
    parentId: c.parentId ?? null,
    position: c.position,
  }));
}

/** Selecting a category includes all its descendants. Counts and product queries
 * use the same scope; the seen set also prevents malformed cycles from looping. */
export function shopCategoryIds(cats: IdParent[], id: number): number[] {
  const ids = [id];
  const seen = new Set(ids);
  for (let i = 0; i < ids.length; i++) {
    for (const category of cats) {
      if (category.parentId === ids[i] && !seen.has(category.id)) {
        seen.add(category.id);
        ids.push(category.id);
      }
    }
  }
  return ids;
}

/** Roll up active-product counts using the exact same scope as the shop filter.
 * Do not add these overlapping counts together for the overall catalogue total. */
export function shopCategoryCounts(cats: IdParent[], directCounts: Map<number | null, number>): Map<number, number> {
  return new Map(cats.map((category) => [category.id,
    shopCategoryIds(cats, category.id).reduce((sum, id) => sum + (directCounts.get(id) || 0), 0),
  ]));
}
