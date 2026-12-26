import assert from "node:assert/strict";
import { deepLinkTarget } from "./native-links.ts";

assert.equal(deepLinkTarget("https://listavy.com/buscar?trade=plumber"), "/buscar?trade=plumber");
assert.equal(deepLinkTarget("https://www.listavy.com/trabajos/abc#x"), "/trabajos/abc#x");
assert.equal(deepLinkTarget("https://listavy.com/"), "/");
// Refused: other hosts, other schemes, credentials, malformed input.
assert.equal(deepLinkTarget("https://evil.example.com/buscar"), null);
assert.equal(deepLinkTarget("https://listavy.com.evil.example.com/"), null);
assert.equal(deepLinkTarget("http://listavy.com/buscar"), null, "plain http is refused");
assert.equal(deepLinkTarget("listavy://buscar"), null, "custom scheme is refused here");
assert.equal(deepLinkTarget("https://user:pw@listavy.com/"), null);
assert.equal(deepLinkTarget("not a url"), null);
console.log("native-links tests passed");
