// Decides which extensions to block: AI LockDown's list, installed extensions
// that look like AI tools, and the user's extras, minus the user's exceptions.
// Pure function; the list of installed extensions is passed in.

import type { CatalogExtension } from "../catalog/aiTools";
import { aiReason } from "./detect";
import { anyRuleCovers, isPublisherRule, normalizeId, publisherOf, ruleCovers, uniqueIds } from "./ids";
import type { BlockedExtension } from "./state";

export interface InstalledExtension {
  /** "publisher.name", lowercase. */
  id: string;
  name: string;
  /** Ships with VS Code (these can't be blocked with the allowed-extensions list). */
  builtin: boolean;
  packageJSON: unknown;
}

export interface BlockOptions {
  /** Also block installed extensions that look like AI tools (aiLockdown.detectAIExtensions). */
  detect: boolean;
  /** aiLockdown.extraExtensions */
  extra: readonly string[];
  /** aiLockdown.allowedExtensions */
  allowed: readonly string[];
  /** AI LockDown's own ID, never blocked. */
  selfId: string;
}

export function computeBlocked(
  catalog: readonly CatalogExtension[],
  installed: readonly InstalledExtension[],
  options: BlockOptions,
): BlockedExtension[] {
  const allowed = uniqueIds(options.allowed);
  const self = normalizeId(options.selfId);
  const result: BlockedExtension[] = [];
  const seen = new Set<string>();

  const add = (rule: string, name: string, why: BlockedExtension["why"]): void => {
    const id = normalizeId(rule);
    if (id === "" || id === "*" || seen.has(id)) {
      return;
    }
    if (isPublisherRule(id)) {
      if (allowed.includes(id)) {
        return;
      }
      const keepsOne = id === publisherOf(self) || allowed.some((entry) => !isPublisherRule(entry) && publisherOf(entry) === id);
      if (keepsOne) {
        // Blocking the whole publisher would also block an allowed extension
        // (or AI LockDown itself), so block its installed extensions one by one.
        for (const extension of installed) {
          if (publisherOf(extension.id) === id) {
            add(extension.id, extension.name, why);
          }
        }
        return;
      }
    } else if (id === self || anyRuleCovers(allowed, id)) {
      return;
    }
    seen.add(id);
    result.push({ id, name, why });
  };

  for (const entry of catalog) {
    add(entry.id, entry.name, "list");
  }
  if (options.detect) {
    for (const extension of installed) {
      if (!extension.builtin && !result.some((entry) => ruleCovers(entry.id, extension.id)) && aiReason(extension.packageJSON) !== undefined) {
        add(extension.id, extension.name, "detected");
      }
    }
  }
  for (const rule of options.extra) {
    const match = installed.find((extension) => normalizeId(extension.id) === normalizeId(rule));
    add(rule, match?.name ?? normalizeId(rule), "extra");
  }
  return result;
}

/** Installed extensions (not built in) that the blocked list covers. */
export function installedBlockedBy(
  blocked: readonly BlockedExtension[],
  installed: readonly InstalledExtension[],
): { id: string; name: string }[] {
  return installed
    .filter((extension) => !extension.builtin && blocked.some((entry) => ruleCovers(entry.id, extension.id)))
    .map((extension) => ({ id: normalizeId(extension.id), name: extension.name }));
}

/** The rule in the blocked list that covers an extension, if any. */
export function coveringRule(blocked: readonly BlockedExtension[], extensionId: string): BlockedExtension | undefined {
  return blocked.find((entry) => ruleCovers(entry.id, extensionId));
}
