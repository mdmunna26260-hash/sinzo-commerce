/** Shared client/server tokenization prevents showing popular fallback as search matches. */
export function searchTerms(raw: string): string[] {
  return String(raw || "")
    .replace(/[^\p{L}\p{M}\p{N}\s-]/gu, " ")
    .split(/\s+/)
    .map((term) => term.replace(/^-+|-+$/g, ""))
    .filter((term) => term.length >= 2 && /[\p{L}\p{N}]/u.test(term))
    .slice(0, 6);
}
