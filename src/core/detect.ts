// Spots installed AI extensions that aren't on AI LockDown's list, from what
// the extension says about itself in its package.json.
//
// It counts only clear signs: the Marketplace "AI" or "Chat" category, or
// adding its own AI models. It does NOT count "languageModelTools": everyday
// extensions (like Microsoft's C/C++ one) add tools for Copilot to use, and
// those tools go quiet anyway once VS Code's built-in AI is off.

import { isPlainObject } from "./equal";

/** Marketplace categories that mark an AI tool (compared without capitals). */
export const AI_CATEGORIES: readonly string[] = ["ai", "chat"];

/** package.json "contributes" sections that mean the extension brings its own AI models. */
export const AI_MODEL_CONTRIBUTIONS: readonly string[] = ["languageModelChatProviders", "languageModels"];

/** Why an extension looks like an AI tool, in a few words, or undefined if it doesn't. */
export function aiReason(packageJson: unknown): string | undefined {
  if (!isPlainObject(packageJson)) {
    return undefined;
  }
  const categories = Array.isArray(packageJson.categories) ? packageJson.categories : [];
  for (const category of categories) {
    if (typeof category === "string" && AI_CATEGORIES.includes(category.trim().toLowerCase())) {
      return `listed in the Marketplace's ${category.trim()} category`;
    }
  }
  const contributes = packageJson.contributes;
  if (isPlainObject(contributes)) {
    for (const section of AI_MODEL_CONTRIBUTIONS) {
      const value = contributes[section];
      if ((Array.isArray(value) && value.length > 0) || (isPlainObject(value) && Object.keys(value).length > 0)) {
        return "adds its own AI models";
      }
    }
  }
  return undefined;
}
