/**
 * Remote MCP kit: tool definitions and registration. Product-agnostic.
 * A product supplies ToolDef[] plus an optional gate (plan tiers, step-up, …); the kit turns them into MCP tools.
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult, ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import type { z } from "zod";

export type ZodShape = Record<string, z.ZodType>;

/** What a tool returns: text the assistant reads, plus optional structured data. */
export type ToolOutput = { text: string; data?: Record<string, unknown>; isError?: boolean };

/** A refusal the assistant should relay as is (validation, not found, plan upsell). Not logged as a failure. */
export class ToolError extends Error {
  constructor(message: string, readonly data?: Record<string, unknown>) {
    super(message);
    this.name = "ToolError";
  }
}

export type ToolDef<Ctx, S extends ZodShape = ZodShape> = {
  name: string;
  title: string;
  /** Shown to the assistant. Write it in every language the product serves. */
  description: string;
  input: S;
  /**
   * true = callable without a token, on the endpoint's anonymous context (see McpEndpoint.anonymousContext).
   * Default false: the token is required. Existing products are unaffected because they never set it.
   */
  public?: boolean;
  /** Honest hints: readOnlyHint / destructiveHint / idempotentHint / openWorldHint as the tool truly behaves. */
  annotations: Required<Pick<ToolAnnotations, "readOnlyHint" | "destructiveHint" | "idempotentHint" | "openWorldHint">>;
  run: (ctx: Ctx, args: z.infer<z.ZodObject<S>>) => Promise<ToolOutput>;
};

/** Identity helper that keeps the args type tied to the input shape. */
export function defineTool<Ctx, S extends ZodShape>(def: ToolDef<Ctx, S>): ToolDef<Ctx, S> {
  return def;
}

/** Returns a ToolOutput to answer instead of running the tool (e.g. an upsell), or null to run it. */
export type Gate<Ctx> = (tool: ToolDef<Ctx>, ctx: Ctx) => ToolOutput | null | Promise<ToolOutput | null>;

export function toResult(out: ToolOutput): CallToolResult {
  return {
    content: [{ type: "text", text: out.text }],
    ...(out.data ? { structuredContent: out.data } : {}),
    ...(out.isError ? { isError: true } : {}),
  };
}

/**
 * Runs one tool call: context (lazy, once per request), gate, then the tool. A ToolError becomes a plain answer the
 * assistant can relay; any other failure is reported to onError and answered with a generic message (no internals).
 */
export async function runTool<Ctx>(
  tool: ToolDef<Ctx>,
  rawArgs: unknown,
  getCtx: () => Promise<Ctx>,
  opts: { gate?: Gate<Ctx>; onError?: (e: unknown, tool: string) => void; genericError?: string } = {},
): Promise<CallToolResult> {
  try {
    const ctx = await getCtx();
    const refusal = opts.gate ? await opts.gate(tool as ToolDef<Ctx>, ctx) : null;
    if (refusal) return toResult(refusal);
    return toResult(await tool.run(ctx, rawArgs as never));
  } catch (e) {
    if (e instanceof ToolError) return toResult({ text: e.message, data: e.data, isError: true });
    opts.onError?.(e, tool.name);
    return toResult({ text: opts.genericError ?? "Something went wrong. Try again.", isError: true });
  }
}

export function registerTools<Ctx>(
  server: McpServer,
  tools: ToolDef<Ctx>[],
  getCtx: () => Promise<Ctx>,
  opts: { gate?: Gate<Ctx>; onError?: (e: unknown, tool: string) => void; genericError?: string } = {},
): void {
  for (const tool of tools) {
    server.registerTool(
      tool.name,
      { title: tool.title, description: tool.description, inputSchema: tool.input, annotations: { title: tool.title, ...tool.annotations } },
      // The SDK validates args against inputSchema before this runs.
      (async (args: unknown) => runTool(tool, args, getCtx, opts)) as never,
    );
  }
}
