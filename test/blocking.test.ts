// Unit tests for choosing which extensions to block. Made-up extensions only.

import { test } from "node:test";
import assert from "node:assert/strict";
import { type InstalledExtension, computeBlocked, coveringRule, installedBlockedBy } from "../src/core/blocking";
import { aiReason } from "../src/core/detect";
import { anyRuleCovers, publisherOf, ruleCovers, uniqueIds } from "../src/core/ids";

const extension = (id: string, packageJSON: unknown = {}, builtin = false): InstalledExtension => ({ id, name: id, builtin, packageJSON });

const catalog = [
  { id: "ghostco", name: "Ghost Co tools" },
  { id: "robo.agent", name: "Robo Agent" },
];
const installed = [
  extension("ghostco.writer"),
  extension("ghostco.reader"),
  extension("robo.agent"),
  extension("smart.helper", { categories: ["AI", "Other"] }),
  extension("chatty.panel", { categories: ["Chat"] }),
  extension("model.maker", { contributes: { languageModelChatProviders: [{ vendor: "x" }] } }),
  extension("cpp.tools", { categories: ["Programming Languages"], contributes: { languageModelTools: [{ name: "x" }] } }),
  extension("plain.formatter", { categories: ["Formatters"] }),
  extension("vscode.builtin-ai", { categories: ["AI"] }, true),
  extension("toarjungarg.other"),
];
const options = { detect: true, extra: [] as string[], allowed: [] as string[], selfId: "toarjungarg.ailockdown" };

test("ids: rules cover one extension or a whole publisher, without capitals mattering", () => {
  assert.equal(publisherOf("Ghostco.Writer"), "ghostco");
  assert.equal(ruleCovers("ghostco", "GhostCo.writer"), true);
  assert.equal(ruleCovers("ghostco.writer", "ghostco.reader"), false);
  assert.equal(ruleCovers("ghost", "ghostco.writer"), false);
  assert.equal(ruleCovers("", "ghostco.writer"), false);
  assert.equal(anyRuleCovers(["a.b", "ghostco"], "ghostco.x"), true);
  assert.deepEqual(uniqueIds([" A.b ", "a.B", "", "c"]), ["a.b", "c"]);
});

test("detection: only the AI and Chat categories or own AI models count", () => {
  assert.match(aiReason({ categories: ["AI"] }) ?? "", /AI category/);
  assert.match(aiReason({ categories: ["chat"] }) ?? "", /chat category/);
  assert.equal(aiReason({ contributes: { languageModelChatProviders: [{}] } }), "adds its own AI models");
  assert.equal(aiReason({ contributes: { languageModelTools: [{}] } }), undefined);
  assert.equal(aiReason({ contributes: { chatParticipants: [{}] } }), undefined);
  assert.equal(aiReason({ categories: ["Machine Learning", "Data Science"] }), undefined);
  assert.equal(aiReason({ contributes: { languageModelChatProviders: [] } }), undefined);
  assert.equal(aiReason(undefined), undefined);
  assert.equal(aiReason("not an object"), undefined);
});

test("blocking: the list, spotted AI extensions and extras are blocked; everyday ones aren't", () => {
  const blocked = computeBlocked(catalog, installed, { ...options, extra: ["plain.formatter"] });
  assert.deepEqual(
    blocked.map((entry) => [entry.id, entry.why]),
    [
      ["ghostco", "list"],
      ["robo.agent", "list"],
      ["smart.helper", "detected"],
      ["chatty.panel", "detected"],
      ["model.maker", "detected"],
      ["plain.formatter", "extra"],
    ],
  );
  const covered = installedBlockedBy(blocked, installed).map((entry) => entry.id);
  assert.deepEqual(covered, ["ghostco.writer", "ghostco.reader", "robo.agent", "smart.helper", "chatty.panel", "model.maker", "plain.formatter"]);
  assert.equal(coveringRule(blocked, "ghostco.reader")?.id, "ghostco");
});

test("blocking: detection can be turned off", () => {
  const blocked = computeBlocked(catalog, installed, { ...options, detect: false });
  assert.deepEqual(blocked.map((entry) => entry.id), ["ghostco", "robo.agent"]);
});

test("blocking: exceptions win, and an excepted extension splits its publisher's block", () => {
  const blocked = computeBlocked(catalog, installed, { ...options, allowed: ["ghostco.reader", "smart.helper", "ROBO"] });
  assert.deepEqual(
    blocked.map((entry) => entry.id),
    ["ghostco.writer", "chatty.panel", "model.maker"],
  );
});

test("blocking: AI LockDown itself and its publisher's other extensions are handled safely", () => {
  const blocked = computeBlocked([{ id: "toarjungarg", name: "Self publisher" }], installed, {
    ...options,
    detect: false,
    extra: ["toarjungarg.ailockdown"],
  });
  assert.deepEqual(blocked.map((entry) => entry.id), ["toarjungarg.other"]);
});

test("blocking: built-in extensions are never counted as installed-and-blocked", () => {
  const blocked = computeBlocked([{ id: "vscode", name: "VS Code" }], installed, { ...options, detect: false });
  assert.deepEqual(installedBlockedBy(blocked, installed), []);
});
