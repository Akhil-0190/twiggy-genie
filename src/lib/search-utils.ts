/**
 * General, zero-hardcoding morphological stemming & tokenization for search queries,
 * dish names, restaurant names, and cuisines.
 */

const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "some",
  "any",
  "dish",
  "dishes",
  "food",
  "meal",
  "order",
  "want",
  "please",
]);

export function stemToken(raw: string): string {
  const cleaned = raw.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (cleaned.length <= 3) return cleaned;

  // -ies -> -y (e.g. curries -> curry, patties -> patty, biryanies -> biryani)
  if (cleaned.endsWith("ies") && cleaned.length > 4) {
    return cleaned.slice(0, -3) + "y";
  }
  // -ches, -shes, -xes, -zes, -ses -> drop -es (e.g. sandwiches -> sandwich, dishes -> dish)
  if (/(ch|sh|x|z|s)es$/.test(cleaned) && cleaned.length > 4) {
    return cleaned.slice(0, -2);
  }
  // trailing -s (avoid stripping -ss / -us like "hummus"; DO strip -is for Indian plurals like biryanis/rotis/idlis/thalis)
  if (
    cleaned.endsWith("s") &&
    !cleaned.endsWith("ss") &&
    !cleaned.endsWith("us") &&
    cleaned.length > 3
  ) {
    return cleaned.slice(0, -1);
  }
  return cleaned;
}

export function tokenizeForSearch(text: string): string[] {
  const parts = text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
  return Array.from(new Set(parts.map(stemToken)));
}

/**
 * Scores how well a target string (dish name / restaurant name / cuisine) matches
 * query stems. Returns { exactAll: boolean, matchedCount: number, totalQueryTokens: number }.
 */
export function matchQueryStems(
  queryRaw: string,
  targetRaw: string
): { exactAll: boolean; matchedCount: number; totalQueryTokens: number } {
  const queryLower = queryRaw.trim().toLowerCase();
  const targetLower = targetRaw.trim().toLowerCase();
  if (!queryLower) {
    return { exactAll: true, matchedCount: 0, totalQueryTokens: 0 };
  }
  if (targetLower.includes(queryLower)) {
    const qStems = tokenizeForSearch(queryRaw);
    return {
      exactAll: true,
      matchedCount: Math.max(1, qStems.length),
      totalQueryTokens: Math.max(1, qStems.length),
    };
  }

  const qStems = tokenizeForSearch(queryRaw);
  if (qStems.length === 0) {
    return { exactAll: true, matchedCount: 0, totalQueryTokens: 0 };
  }

  const targetStems = tokenizeForSearch(targetRaw);
  let matchedCount = 0;

  for (const qs of qStems) {
    const hit = targetStems.some(
      (ts) => ts === qs || ts.includes(qs) || (qs.length >= 4 && qs.includes(ts) && ts.length >= 4)
    );
    if (hit) matchedCount++;
  }

  return {
    exactAll: matchedCount === qStems.length,
    matchedCount,
    totalQueryTokens: qStems.length,
  };
}
