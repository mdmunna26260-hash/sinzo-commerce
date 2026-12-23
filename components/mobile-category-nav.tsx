"use client";

import Link from "next/link";
import { useState } from "react";
import { buildCategoryTree, type CatNode, type NavCategory } from "@/lib/category-tree";

type MenuCategory = { id: number; name: string; slug: string; parentId: number | null; position?: number };

/** Category links always navigate; the adjacent button only expands children. */
export default function MobileCategoryNav({ categories, onNavigate }: { categories: NavCategory[]; onNavigate: () => void }) {
  const [expanded, setExpanded] = useState<number[]>([]);
  const tree = buildCategoryTree(categories.map((category, index): MenuCategory => ({
    id: category.id ?? -(index + 1),
    parentId: category.parentId ?? null,
    name: category.rawName ?? category.name,
    slug: category.slug,
    position: category.position,
  })));
  const toggle = (id: number) => setExpanded(current => current.includes(id) ? current.filter(value => value !== id) : [...current, id]);
  const renderNode = (category: CatNode<MenuCategory>) => {
    const hasChildren = category.children.length > 0;
    const isExpanded = expanded.includes(category.id);
    const panelId = `mobile-category-${category.id}`;
    return <li key={category.id} className={`mobile-category level-${Math.min(category.level, 3)}`}>
      <div className="mobile-category-row">
        <Link prefetch href={"/products?category=" + encodeURIComponent(category.slug)} onClick={onNavigate}>{category.name}</Link>
        {hasChildren && <button type="button" className="mobile-category-toggle" aria-label={`${isExpanded ? "Hide" : "Show"} ${category.name} subcategories`} aria-expanded={isExpanded} aria-controls={isExpanded ? panelId : undefined} onClick={() => toggle(category.id)}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={isExpanded ? "M6 15l6-6 6 6" : "M6 9l6 6 6-6"} /></svg>
        </button>}
      </div>
      {hasChildren && isExpanded && <ul className="mobile-category-children" id={panelId}>{category.children.map(renderNode)}</ul>}
    </li>;
  };
  return <ul className="mobile-category-list" aria-label="Product categories">{tree.map(renderNode)}</ul>;
}
