// »Log ind med delemin« – OAuth 2.1 with PKCE (S256) against delemin's own authorisation server (the one deleminMCP uses),
// as a native app (RFC 8252): dynamic client registration with a loopback redirect, http://127.0.0.1:<port>/callback, on a
// port the operating system picks. Desktop only – Obsidian on phones and tablets cannot listen on a local port, so there the
// reader pastes an API key. The tokens: an access token for one hour and a rotating refresh token for 30 days; signing out
// revokes them at delemin.
import { Platform, requestUrl } from "obsidian";
import { SITE } from "./note";

export const ISSUER = SITE;
const META = `${SITE}/.well-known/oauth-authorization-server`;
export const RESOURCE = `${SITE}/mcp`;
export const SCOPE = "mcp";
export const CLIENT_NAME = "delemin for Obsidian";

export type Tokens = { access: string; refresh: string | null; expires: number };
/** delemin itself refused the token (400 or 401): the sign-in is over. Everything else – no connection, 429, 5xx – is passing. */
export class SignInEnded extends Error {}
type Meta = { authorization_endpoint: string; token_endpoint: string; registration_endpoint: string; revocation_endpoint?: string };

export const oauthAvailable = () => Platform.isDesktopApp;

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const random = (n: number) => { const a = new Uint8Array(n); crypto.getRandomValues(a); return b64url(a); };
async function challenge(verifier: string) {
  return b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
}
const form = (o: Record<string, string>) => Object.entries(o).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");

async function meta(): Promise<Meta> {
  const r = await requestUrl({ url: META, throw: false });
  if (r.status !== 200) throw new Error(`metadata ${r.status}`);
  const m = r.json as Meta;
  // only delemin's own endpoints are ever used
  for (const u of [m.authorization_endpoint, m.token_endpoint, m.registration_endpoint]) if (!u || !u.startsWith(`${SITE}/`)) throw new Error("unexpected endpoint");
  return m;
}

async function register(m: Meta, redirect: string): Promise<string> {
  const r = await requestUrl({
    url: m.registration_endpoint, method: "POST", contentType: "application/json", throw: false,
    body: JSON.stringify({ client_name: CLIENT_NAME, client_uri: `${SITE}/integrationer/obsidian`, redirect_uris: [redirect], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }),
  });
  const id = (r.json as { client_id?: string } | null)?.client_id;
  if (r.status >= 300 || !id) throw new Error(`registration ${r.status}`);
  return id;
}

type TokenAnswer = { access_token?: string; refresh_token?: string; expires_in?: number; error_description?: string; error?: string };
/** The answer as JSON – an error page is not, and requestUrl's json then throws. */
const body = (r: { json: unknown }): TokenAnswer | null => { try { return r.json as TokenAnswer | null; } catch { return null; } };

async function tokenRequest(m: Meta, fields: Record<string, string>): Promise<Tokens> {
  const r = await requestUrl({ url: m.token_endpoint, method: "POST", contentType: "application/x-www-form-urlencoded", body: form(fields), throw: false });
  const j = body(r);
  if (r.status !== 200 || !j?.access_token) {
    const msg = j?.error_description ?? j?.error ?? `token ${r.status}`;
    throw r.status === 400 || r.status === 401 ? new SignInEnded(msg) : new Error(msg);
  }
  return { access: j.access_token, refresh: j.refresh_token ?? null, expires: Date.now() + Math.max(60, (j.expires_in ?? 3600) - 60) * 1000 };
}

type Server = { port: number; code: Promise<string>; close: () => void };

/** A one-shot listener on 127.0.0.1 – it answers /callback once with a short page and closes. Only the answer to this sign-in
 *  counts (`state`): anything else that calls the port – another program, an old tab – gets 404, and the wait goes on. */
function listen(lang: "da" | "en", state: string): Promise<Server> {
  // Node's http exists only in the desktop app; phones and tablets never reach this (oauthAvailable), and the module is loaded
  // only here, at sign-in.
  if (!Platform.isDesktopApp) return Promise.reject(new Error("desktop only"));
  const http = Platform.isDesktopApp ? (require("http") as typeof import("http")) : null;
  if (!http) return Promise.reject(new Error("desktop only"));
  return new Promise((resolve, reject) => {
    let done: (code: string) => void, fail: (e: Error) => void;
    const code = new Promise<string>((a, b) => { done = a; fail = b; });
    const page = (ok: boolean) => `<!doctype html><meta charset="utf-8"><title>delemin</title><body style="font:16px system-ui;margin:15vh auto;max-width:28rem;text-align:center;color:#0f172a"><h1 style="font-weight:500">${ok ? (lang === "da" ? "Du er logget ind" : "You are signed in") : (lang === "da" ? "Log ind blev ikke gennemført" : "The sign-in was not completed")}</h1><p>${lang === "da" ? "Du kan lukke fanen og gå tilbage til Obsidian." : "You can close the tab and return to Obsidian."}</p></body>`;
    const server = http.createServer((req, res) => {
      const u = new URL(req.url ?? "/", "http://127.0.0.1");
      if (u.pathname !== "/callback" || u.searchParams.get("state") !== state) { res.writeHead(404); res.end(); return; }
      const c = u.searchParams.get("code"), e = u.searchParams.get("error");
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(page(!!c && !e));
      if (c && !e) done(c); else fail(new Error(u.searchParams.get("error_description") ?? e ?? "no code"));
    });
    const timer = window.setTimeout(() => { fail(new Error("timeout")); server.close(); }, 5 * 60 * 1000);
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      resolve({ port, code, close: () => { window.clearTimeout(timer); server.close(); } });
    });
  });
}

/** The whole sign-in: register (once – the client id is kept), open the browser, wait for the code, swap it for tokens. */
export async function signIn(lang: "da" | "en", clientId: string | null, open: (url: string) => void): Promise<{ tokens: Tokens; clientId: string }> {
  const m = await meta();
  const verifier = random(48), state = random(16);
  const srv = await listen(lang, state);
  try {
    const redirect = `http://127.0.0.1:${srv.port}/callback`;
    const id = clientId ?? (await register(m, redirect));
    const url = `${m.authorization_endpoint}?${form({ response_type: "code", client_id: id, redirect_uri: redirect, scope: SCOPE, state, code_challenge: await challenge(verifier), code_challenge_method: "S256", resource: RESOURCE })}`;
    open(url);
    const code = await srv.code;
    const tokens = await tokenRequest(m, { grant_type: "authorization_code", code, redirect_uri: redirect, client_id: id, code_verifier: verifier, resource: RESOURCE });
    return { tokens, clientId: id };
  } finally { srv.close(); }
}

export async function refresh(clientId: string, t: Tokens): Promise<Tokens> {
  if (!t.refresh) throw new SignInEnded("no refresh token");
  const m = await meta();
  const next = await tokenRequest(m, { grant_type: "refresh_token", refresh_token: t.refresh, client_id: clientId, resource: RESOURCE });
  return { ...next, refresh: next.refresh ?? t.refresh };
}

export async function revoke(clientId: string, t: Tokens): Promise<void> {
  try {
    const m = await meta();
    if (!m.revocation_endpoint?.startsWith(`${SITE}/`)) return;
    for (const token of [t.refresh, t.access]) if (token) await requestUrl({ url: m.revocation_endpoint, method: "POST", contentType: "application/x-www-form-urlencoded", body: form({ token, client_id: clientId }), throw: false });
  } catch { /* signed out locally either way */ }
}
