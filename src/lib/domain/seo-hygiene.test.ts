import assert from "node:assert/strict";
import { AI_CRAWLERS, PRIVATE_PATHS, productionRobotRules } from "../seo/site.ts";
import { jsonLdScript } from "../seo/metadata.ts";
import { organizationLd, serviceListLd, websiteLd } from "../seo/site-jsonld.ts";

// robots: each AI crawler group equals the wildcard group; the wildcard group is unchanged; AI groups come first.
const rules = productionRobotRules();
const wildcard = rules.find((r) => r.userAgent === "*");
assert.ok(wildcard, "wildcard group present");
assert.equal(wildcard.allow, "/");
assert.deepEqual(wildcard.disallow, [...PRIVATE_PATHS]);
for (const ua of ["GPTBot", "OAI-SearchBot", "ClaudeBot", "PerplexityBot", "Google-Extended"]) {
  const g = rules.find((r) => r.userAgent === ua);
  assert.ok(g, `${ua} group present`);
  assert.equal(g.allow, wildcard.allow);
  assert.deepEqual(g.disallow, wildcard.disallow);
}
assert.equal(rules.at(-1)?.userAgent, "*");
assert.equal(rules.length, AI_CRAWLERS.length + 1);

// JSON-LD: operator, email, Spanish; no ratings, reviews, prices or availability.
assert.equal(organizationLd().legalName, "Espiga Capital LLC");
assert.equal(organizationLd().contactPoint.email, "hola@listavy.com");
assert.equal(websiteLd().inLanguage, "es");
const text = JSON.stringify(serviceListLd([{ key: "plomeria", label: "Plomería" }]));
for (const banned of ["aggregateRating", "reviewCount", "review", "offers", "price", "availability"]) {
  assert.ok(!text.includes(banned), `no ${banned} in service markup`);
}
assert.ok(!jsonLdScript({ x: "</script>" }).includes("</script"));
console.log("seo-hygiene tests passed");
