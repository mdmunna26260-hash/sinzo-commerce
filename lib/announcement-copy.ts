/** Replace the old seed's return claim without modifying unrelated merchant copy. */
export function normalizeAnnouncementCopy(text: string): string {
  return text.replace(/\beasy 7-day returns\b/gi, "CHECK ON DELIVERY · EXCHANGE WITHIN 2 DAYS");
}
