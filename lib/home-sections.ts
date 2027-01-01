export type HomeSectionConfig = { id: string; enabled: boolean };

export const DEFAULT_HOME_SECTIONS: HomeSectionConfig[] = [
  { id: "hero", enabled: true },
  { id: "category-pills", enabled: true },
  /* Off by default: merchants turn it on from Settings → Homepage layout. */
  { id: "featured-drops", enabled: false },
  { id: "featured", enabled: true },
  { id: "featured-pants", enabled: true },
  { id: "categories", enabled: true },
  { id: "discounts", enabled: true },
  { id: "testimonials", enabled: true },
  { id: "recently", enabled: true },
];

/* The new pants section marks the updated layout. Older saved layouts receive
   the requested initial order once, without overwriting visibility or discarding
   any other sections. Once saved with the new id, merchant reordering wins. */
export function mergeHomeSections(value: unknown): HomeSectionConfig[] {
  const saved = Array.isArray(value)
    ? value.flatMap((item): HomeSectionConfig[] => item && typeof item === "object" && typeof item.id === "string"
      ? [{ id: item.id, enabled: item.enabled !== false }]
      : [])
    : [];
  if (!saved.length) return DEFAULT_HOME_SECTIONS.map((section) => ({ ...section }));

  if (!saved.some((section) => section.id === "featured-pants")) {
    const primaryIds = ["hero", "category-pills", "featured-drops", "featured", "featured-pants", "categories", "discounts", "testimonials", "limited"];
    const primary = primaryIds.map((id) => saved.find((section) => section.id === id) || { id, enabled: DEFAULT_HOME_SECTIONS.find((section) => section.id === id)?.enabled ?? true });
    const rest = saved.filter((section) => !primaryIds.includes(section.id));
    const missing = DEFAULT_HOME_SECTIONS.filter((section) => !primaryIds.includes(section.id) && !rest.some((item) => item.id === section.id));
    return [...primary, ...rest, ...missing.map((section) => ({ ...section }))];
  }

  const merged = saved.slice();
  DEFAULT_HOME_SECTIONS.forEach((section, defaultIndex) => {
    if (merged.some((item) => item.id === section.id)) return;
    const precedingIds = DEFAULT_HOME_SECTIONS.slice(0, defaultIndex).map((item) => item.id);
    let insertAfter = -1;
    for (let index = merged.length - 1; index >= 0; index -= 1) {
      if (precedingIds.includes(merged[index].id)) { insertAfter = index; break; }
    }
    merged.splice(insertAfter + 1, 0, { ...section });
  });
  return merged;
}
