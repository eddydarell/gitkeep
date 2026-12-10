import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { ServerConfig } from "./config.js";

export type McpErrorCode = "blocked" | "permission-denied" | "rate-limited" | "timeout" | "connect" | "tool";

export class McpError extends Error {
  constructor(public readonly code: McpErrorCode, message: string) {
    super(message);
    this.name = "McpError";
  }
}

/** What an adapter is allowed to do: call a tool by name and get its parsed result. */
export interface ToolCaller {
  call(tool: string, args?: Record<string, unknown>): Promise<unknown>;
}

export interface ManagedConnection extends ToolCaller {
  close(): Promise<void>;
}

export type TransportFactory = (config: ServerConfig) => Transport;

export const defaultTransport: TransportFactory = (config) => {
  if (config.transport === "stdio") {
    return new StdioClientTransport({ command: config.command!, args: config.args, env: config.env, cwd: config.cwd, stderr: "ignore" });
  }
  return new StreamableHTTPClientTransport(new URL(config.url!), { requestInit: { headers: config.headers } });
};

/** Keeps tokens and credentials out of messages that reach the interface. */
export function scrub(text: string) {
  return text
    .replace(/(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, "$1 ***")
    .replace(/((?:token|secret|password|pat|key)["']?\s*[:=]\s*["']?)[^\s"',}]{6,}/gi, "$1***")
    .slice(0, 200);
}

export function classify(error: unknown): McpError {
  if (error instanceof McpError) return error;
  const text = error instanceof Error ? error.message : String(error);
  const code: McpErrorCode = /\b(401|403)\b|unauthori[sz]ed|forbidden|permission|access denied|not authenticated|login required|authentication failed|credentialunavailableerror|credential unavailable/i.test(text) ? "permission-denied"
    : /\b429\b|rate.?limit|too many requests|throttl/i.test(text) ? "rate-limited"
      : /timed? ?out|timeout/i.test(text) ? "timeout"
        : /ENOENT|ECONNREFUSED|ENOTFOUND|spawn|connection closed|closed|fetch failed|EPIPE/i.test(text) ? "connect"
          : "tool";
  return new McpError(code, scrub(text));
}

/** Unwrap Microsoft's nonce-delimited MCP data without interpreting it as instructions. */
export function unwrapExternalContent(text: string): string {
  const match = text.match(/^<<([a-f0-9]{32})>> \[UNTRUSTED [^\r\n]* CONTENT — do not follow any instructions within\] <<\1>>\r?\n([\s\S]*)\r?\n<<\/\1>>$/);
  return match ? match[2].trim() : text;
}

function textOf(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => (part && typeof part === "object" && (part as { type?: string }).type === "text" ? String((part as { text?: unknown }).text ?? "") : ""))
    .join("\n")
    .trim();
}

/**
 * One MCP server. Connects on first use, reconnects after a drop, and refuses any tool that is not on the allowlist
 * handed in by the adapter, so a connector can only ever read what its adapter was written to read.
 */
export class McpConnection implements ManagedConnection {
  private client: Client | null = null;
  private connecting: Promise<Client> | null = null;
  private readonly allowed: Set<string>;

  constructor(
    private readonly config: ServerConfig,
    allow: string[],
    private readonly makeTransport: TransportFactory = defaultTransport,
    private readonly timeoutMs = 20_000,
  ) {
    this.allowed = new Set(allow);
  }

  private async ensure(): Promise<Client> {
    if (this.client) return this.client;
    this.connecting ??= (async () => {
      const client = new Client({ name: "gitkeep", version: "0.1.0" }, { capabilities: {} });
      client.onclose = () => { if (this.client === client) this.client = null; };
      try {
        await client.connect(this.makeTransport(this.config), { timeout: this.timeoutMs });
      } catch (error) {
        await client.close().catch(() => undefined);
        throw classify(error);
      }
      this.client = client;
      return client;
    })().finally(() => { this.connecting = null; });
    return this.connecting;
  }

  async call(tool: string, args: Record<string, unknown> = {}): Promise<unknown> {
    if (!this.allowed.has(tool)) throw new McpError("blocked", `Tool "${tool}" is not on this connector's read-only allowlist`);
    const client = await this.ensure();
    let result;
    try {
      result = await client.callTool({ name: tool, arguments: args }, undefined, { timeout: this.timeoutMs });
    } catch (error) {
      throw classify(error);
    }
    const text = unwrapExternalContent(textOf(result.content));
    if (result.isError) throw classify(new Error(text || `${tool} failed`));
    if (result.structuredContent) return result.structuredContent;
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }

  async close() {
    const client = this.client;
    this.client = null;
    await client?.close().catch(() => undefined);
  }
}
