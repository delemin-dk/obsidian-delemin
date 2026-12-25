// deleminAPI and deleminMCP – the same operations, the same data and the same credits (delemin's rule: no channel is better
// than another). With an API key the plugin calls the REST API (/api/v1); signed in with OAuth it calls the same operation
// as a tool on /mcp, as delemin's OAuth tokens are issued for deleminMCP. Obsidian's requestUrl has no CORS limits and works
// on desktop and mobile. Nothing is sent anywhere but delemin.com.
import { requestUrl, type RequestUrlResponse } from "obsidian";
import { SITE } from "./note";
import { mcpResult, McpToolError, parseMcpText, type McpBody } from "./mcp";

export const API_BASE = `${SITE}/api/v1`;
export const MCP_URL = `${SITE}/mcp`;
/** delemin's prices in credits on Pro and Team (valoer.price / the portal's API_CREDITS) – shown in the settings. */
export const CREDITS = { lookup: 2, search: 5 } as const;

export type Operation = "search_companies" | "get_company" | "get_company_people" | "get_credit_score" | "get_usage";
export type Result<T> = { data: T; credits: number; free: boolean };
export type Auth = { kind: "key"; key: string } | { kind: "oauth"; token: () => Promise<string> };

export class ApiError extends Error {
  constructor(public code: "auth" | "credits" | "rate" | "not_found" | "plan" | "network" | "server" | "other", message: string) { super(message); }
}

const VERSION = "1.0.4";
/** A string or a number as text; anything else as "". */
const text = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const UA = `delemin-obsidian/${VERSION}`;

function restPath(op: Operation, args: Record<string, unknown>): string {
  const cvr = encodeURIComponent(text(args["cvr"]));
  switch (op) {
    case "search_companies": return `/companies?q=${encodeURIComponent(text(args["query"]))}&limit=${Number(args["limit"] ?? 10)}${args["mode"] ? `&mode=${encodeURIComponent(text(args["mode"]))}` : ""}`;
    case "get_company": return `/companies/${cvr}`;
    case "get_company_people": return `/companies/${cvr}/people`;
    case "get_credit_score": return `/companies/${cvr}/credit`;
    case "get_usage": return "/usage";
  }
}

function classify(status: number, body: unknown): ApiError {
  const err = (body && typeof body === "object" ? (body as { error?: { code?: string; message?: string } }).error : undefined) ?? {};
  const msg = err.message ?? `HTTP ${status}`;
  if (status === 401 || status === 403 && /key|token/i.test(err.code ?? "")) return new ApiError("auth", msg);
  if (status === 402) return new ApiError("credits", msg);
  if (status === 429) return new ApiError("rate", msg);
  if (status === 404) return new ApiError("not_found", msg);
  if (status === 403) return new ApiError("plan", msg);
  if (status >= 500) return new ApiError("server", msg);
  return new ApiError("other", msg);
}

async function send(url: string, init: { method: "GET" | "POST"; headers: Record<string, string>; body?: string }): Promise<RequestUrlResponse> {
  try {
    return await requestUrl({ url, method: init.method, headers: { "user-agent": UA, ...init.headers }, ...(init.body ? { body: init.body, contentType: "application/json" } : {}), throw: false });
  } catch {
    throw new ApiError("network", "network");
  }
}

const json = (r: RequestUrlResponse): unknown => { try { return r.json; } catch { return null; } };

export async function call<T>(auth: Auth, op: Operation, args: Record<string, unknown> = {}): Promise<Result<T>> {
  if (auth.kind === "key") {
    const r = await send(`${API_BASE}${restPath(op, args)}`, { method: "GET", headers: { authorization: `Bearer ${auth.key}`, accept: "application/json" } });
    const body = json(r) as { data?: T; meta?: { credits?: number } } | null;
    if (r.status >= 400 || !body || body.data === undefined) throw classify(r.status, body);
    const credits = Number(body.meta?.credits ?? r.headers["x-delemin-credits"] ?? 0) || 0;
    return { data: body.data, credits, free: credits === 0 };
  }
  const token = await auth.token();
  const r = await send(MCP_URL, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: op, arguments: args } }),
  });
  if (r.status >= 400) throw classify(r.status, json(r));
  try {
    const out = mcpResult<T>(parseMcpText(r.text) as McpBody<T>);
    const credits = Number(out.credits ?? r.headers["x-delemin-credits"] ?? 0) || 0;
    return { data: out.data, credits, free: credits === 0 };
  } catch (e) {
    if (e instanceof McpToolError) throw new ApiError(e.kind, e.message);
    throw e;
  }
}
