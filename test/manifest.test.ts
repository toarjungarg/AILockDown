// Unit tests for package.json itself. A folder's own .vscode/settings.json can set
// AI LockDown's settings, so every one of them has to be listed as a "restricted
// configuration": VS Code then ignores the folder's value until the folder is trusted.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

interface Manifest {
  capabilities?: {
    untrustedWorkspaces?: { supported?: unknown; description?: unknown; restrictedConfigurations?: unknown };
  };
  contributes?: { configuration?: { properties?: Record<string, unknown> } };
}

// This file is compiled to <project>/out/test/manifest.test.js.
const manifest = JSON.parse(readFileSync(join(__dirname, "..", "..", "package.json"), "utf8")) as Manifest;
const trust = manifest.capabilities?.untrustedWorkspaces;
const settingKeys = Object.keys(manifest.contributes?.configuration?.properties ?? {});

test("manifest: untrusted folders get limited features, with a reason", () => {
  assert.equal(trust?.supported, "limited");
  assert.equal(typeof trust?.description, "string");
  assert.ok(String(trust?.description).length > 20);
});

test("manifest: every AI LockDown setting is restricted until the folder is trusted", () => {
  assert.ok(settingKeys.length > 0, "no settings found in package.json");
  assert.ok(settingKeys.every((key) => key.startsWith("aiLockdown.")));
  const restricted = trust?.restrictedConfigurations;
  assert.ok(Array.isArray(restricted), "restrictedConfigurations is missing");
  assert.deepEqual([...(restricted as string[])].sort(), [...settingKeys].sort());
});
