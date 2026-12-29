import assert from "node:assert/strict";
import { acceptsMcp, notAcceptable } from "./http.ts";

const req = (accept?: string) => new Request("https://listavy.com/api/mcp", { method: "POST", headers: accept === undefined ? {} : { accept } });

// Both media types are required, as the MCP Streamable HTTP transport requires.
assert.equal(acceptsMcp(req("application/json, text/event-stream")), true);
assert.equal(acceptsMcp(req("text/event-stream, application/json")), true);
assert.equal(acceptsMcp(req("application/json")), false);
assert.equal(acceptsMcp(req("text/event-stream")), false);
assert.equal(acceptsMcp(req("*/*")), false);
assert.equal(acceptsMcp(req(undefined)), false);

// The refusal is a clean 406 with the SDK's JSON-RPC body and CORS for browser clients.
const res = notAcceptable();
assert.equal(res.status, 406);
assert.equal(res.headers.get("access-control-allow-origin"), "*");
const body = await res.json();
assert.equal(body.error.code, -32000);
assert.match(body.error.message, /Not Acceptable/);

console.log("mcp-kit http tests passed");
