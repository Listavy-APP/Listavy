import assert from "node:assert/strict";
import { acceptsMcp, anonymousBlocked, isInitializeBody, notAcceptable, unsupportedProtocolVersion } from "./http.ts";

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

// Protocol version: a supported version or no header passes to the SDK untouched.
const SUPPORTED = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05", "2024-10-07"];
assert.equal(unsupportedProtocolVersion("2025-11-25", SUPPORTED), null);
assert.equal(unsupportedProtocolVersion("2024-10-07", SUPPORTED), null);
assert.equal(unsupportedProtocolVersion(null, SUPPORTED), null, "missing header keeps today's behavior");

// An unsupported version returns the SDK's 400 JSON-RPC shape, with CORS.
const bad = unsupportedProtocolVersion("1999-01-01", SUPPORTED);
assert.ok(bad);
assert.equal(bad.status, 400);
assert.equal(bad.headers.get("access-control-allow-origin"), "*");
const badBody = await bad.json();
assert.equal(badBody.error.code, -32000);
assert.equal(badBody.id, null);
assert.match(badBody.error.message, /Unsupported protocol version: 1999-01-01/);

// Initialize is recognized in single and batch bodies; other bodies are not.
assert.equal(isInitializeBody({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }), true);
assert.equal(isInitializeBody([{ jsonrpc: "2.0", id: 1, method: "tools/list" }, { jsonrpc: "2.0", id: 2, method: "initialize" }]), true);
assert.equal(isInitializeBody({ jsonrpc: "2.0", id: 1, method: "tools/list" }), false);
assert.equal(isInitializeBody(null), false);

console.log("mcp-kit http tests passed");

// start_booking is a write tool and is not marked public, so an anonymous call is refused before the tool runs.
const call = (name: string) => ({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name } });
const tools = [{ name: "search_services", public: true }, { name: "start_booking" }];
assert.equal(anonymousBlocked(call("start_booking"), tools), true, "anonymous start_booking is refused");
assert.equal(anonymousBlocked(call("search_services"), tools), false, "public catalog tools stay open");
assert.equal(anonymousBlocked([call("search_services"), call("start_booking")], tools), true, "a batch with a write tool is refused");
