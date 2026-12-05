/* Number of 72px color tiles that fit into the first two rows of a flex strip.
   Width is the usable content width (without padding); gap is the computed column gap. */
export function colorThumbnailLimit(width: number, gap: number): number {
  const usable = Number.isFinite(width) ? Math.max(0, width) : 0;
  const spacing = Number.isFinite(gap) ? Math.max(0, gap) : 0;
  const columns = Math.max(1, Math.floor((usable + spacing) / (72 + spacing)));
  return columns * 2;
}

/** The current product counts as the first tile. Null means not measured yet;
    show everything in that case, including when JavaScript is unavailable. */
export function colorThumbnailVisibility(total: number, limit: number | null, expanded: boolean): { visible: number; hidden: number } {
  const count = Math.max(0, Math.floor(total));
  if (limit === null) return { visible: count, hidden: 0 };
  const max = Math.max(1, Math.floor(limit));
  const hidden = Math.max(0, count - max);
  return { visible: expanded ? count : Math.min(count, max), hidden };
}
