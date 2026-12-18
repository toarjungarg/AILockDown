// Extension IDs look like "publisher.name". A rule can name one extension
// ("publisher.name") or every extension from a publisher ("publisher").
// VS Code ignores capital letters in IDs, so everything here is lowercased.

/** Trims and lowercases an extension ID or publisher. */
export function normalizeId(id: string): string {
  return id.trim().toLowerCase();
}

/** The publisher part of an extension ID ("publisher.name" gives "publisher"). */
export function publisherOf(id: string): string {
  const normalized = normalizeId(id);
  const dot = normalized.indexOf(".");
  return dot === -1 ? normalized : normalized.slice(0, dot);
}

/** True when a rule names a whole publisher instead of one extension. */
export function isPublisherRule(rule: string): boolean {
  return !normalizeId(rule).includes(".");
}

/** True when an extension ID is covered by a rule (the same ID, or its publisher). */
export function ruleCovers(rule: string, extensionId: string): boolean {
  const normalizedRule = normalizeId(rule);
  const normalizedId = normalizeId(extensionId);
  if (normalizedRule === "") {
    return false;
  }
  return isPublisherRule(normalizedRule) ? publisherOf(normalizedId) === normalizedRule : normalizedRule === normalizedId;
}

/** True when any rule in the list covers the extension ID. */
export function anyRuleCovers(rules: Iterable<string>, extensionId: string): boolean {
  for (const rule of rules) {
    if (ruleCovers(rule, extensionId)) {
      return true;
    }
  }
  return false;
}

/** Lowercased, trimmed, without blanks or repeats, in the original order. */
export function uniqueIds(ids: Iterable<string>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const id of ids) {
    const normalized = normalizeId(id);
    if (normalized !== "" && !seen.has(normalized)) {
      seen.add(normalized);
      result.push(normalized);
    }
  }
  return result;
}
