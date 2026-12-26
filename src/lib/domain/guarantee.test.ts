import assert from "node:assert/strict";
import { GUARANTEE_TEXT, guaranteeParts } from "../guarantee/text.ts";

// The adopted text is published as written. Pin its key facts so an edit cannot drift silently.
assert.ok(GUARANTEE_TEXT.startsWith("Garantía Listavy de 30 días — "));
assert.ok(GUARANTEE_TEXT.includes("garantía de 30 días sobre la mano de obra"));
assert.ok(GUARANTEE_TEXT.includes("Qué cubre:"));
assert.ok(GUARANTEE_TEXT.includes("Qué no cubre:"));
assert.ok(GUARANTEE_TEXT.includes("Cómo usarla:"));
assert.ok(GUARANTEE_TEXT.includes("máximo de 2 días laborables"));
assert.ok(GUARANTEE_TEXT.endsWith("pagada por ese trabajo."));

// Splitting for display changes layout only: the parts rebuild the exact text.
const parts = guaranteeParts();
assert.equal(parts.length, 4, "lead plus three labelled sections");
assert.equal(parts.join(" "), GUARANTEE_TEXT.replace(/ (?=(?:Qué cubre|Qué no cubre|Cómo usarla):)/g, " "));
assert.ok(parts[1].startsWith("Qué cubre:"));
assert.ok(parts[2].startsWith("Qué no cubre:"));
assert.ok(parts[3].startsWith("Cómo usarla:"));

console.log("guarantee tests passed");
