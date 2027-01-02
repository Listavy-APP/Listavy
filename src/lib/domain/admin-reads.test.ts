import assert from "node:assert/strict";
import { TRAIL_KINDS, TRAIL_LABEL, formatDopEs, municipalityNameFor, sortTrail, trailAmountText } from "./admin-reads.ts";

// Every kind has a Spanish label, and no label is missing.
assert.equal(TRAIL_KINDS.length, 9);
for (const k of TRAIL_KINDS) assert.ok(TRAIL_LABEL[k].length > 0, k);
assert.equal(TRAIL_LABEL.catalog_price, "Precio de catálogo");
assert.equal(TRAIL_LABEL.quote_amended, "Oferta ajustada");
assert.equal(TRAIL_LABEL.lost, "Perdido");

// Amounts: RD$ with separators; an amendment shows the before amount.
assert.equal(formatDopEs(1200), "RD$1,200");
assert.equal(trailAmountText({ kind: "quote_offered", amount_dop: 5000, amount_before_dop: null }), "RD$5,000");
assert.equal(trailAmountText({ kind: "quote_amended", amount_dop: 6000, amount_before_dop: 5000 }), "RD$6,000 (antes RD$5,000)");
assert.equal(trailAmountText({ kind: "lost", amount_dop: null, amount_before_dop: null }), "—");

// Order: date first, then id for ties, oldest first.
const sorted = sortTrail([
  { id: "c", occurred_at: "2027-01-02T10:00:00Z" },
  { id: "b", occurred_at: "2027-01-01T10:00:00Z" },
  { id: "a", occurred_at: "2027-01-01T10:00:00Z" },
]);
assert.deepEqual(sorted.map((e) => e.id), ["a", "b", "c"]);

// Municipality: name when known, dash otherwise.
assert.equal(municipalityNameFor("m1", { m1: "Piantini" }), "Piantini");
assert.equal(municipalityNameFor("zz", {}), "—");
