// The answer of a deleminMCP tools/call, read the same way as a REST answer – pure (no Obsidian import), so the portal's tests
// can feed it the exact JSON-RPC shape /mcp sends. structuredContent is the operation's data; without it the text content is
// the same data as JSON. An answer marked isError, or a JSON-RPC error, throws with its text.
export type McpBody<T> = {
  result?: { structuredContent?: T; content?: { type: string; text?: string }[]; isError?: boolean; _meta?: { credits?: number } };
  error?: { message?: string };
} | null;

export class McpToolError extends Error {
  constructor(public kind: "credits" | "rate" | "not_found" | "plan" | "other", message: string) { super(message); }
}

export function mcpResult<T>(body: McpBody<T>): { data: T; credits: number | null } {
  if (!body) throw new McpToolError("other", "empty answer");
  if (body.error) throw new McpToolError("other", body.error.message ?? "error");
  const res = body.result;
  const text = res?.content?.find(c => c.type === "text")?.text ?? "";
  if (!res || res.isError) {
    if (/too many requests|today's \d+ (free )?calls/i.test(text)) throw new McpToolError("rate", text);
    if (/credit|kredit|quota|kvote/i.test(text)) throw new McpToolError("credits", text);
    if (/not found|no company with cvr|findes ikke|unknown cvr/i.test(text)) throw new McpToolError("not_found", text);
    if (/\b(pro|team|plan)\b/i.test(text)) throw new McpToolError("plan", text);
    throw new McpToolError("other", text || "error");
  }
  let data = res.structuredContent;
  if (data === undefined || data === null) {
    try { data = JSON.parse(text) as T; } catch { throw new McpToolError("other", "unreadable answer"); }
  }
  const credits = typeof res._meta?.credits === "number" ? res._meta.credits : null;
  return { data, credits };
}

/** A Streamable-HTTP answer sent as an event stream: the JSON-RPC message is the last `data:` line. */
export function parseMcpText(text: string): unknown {
  const t = text.trim();
  if (t.startsWith("{")) { try { return JSON.parse(t); } catch { return null; } }
  const lines = t.split(/\r?\n/).filter(l => l.startsWith("data:")).map(l => l.slice(5).trim());
  for (let i = lines.length - 1; i >= 0; i--) { try { return JSON.parse(lines[i]!); } catch { /* next */ } }
  return null;
}
