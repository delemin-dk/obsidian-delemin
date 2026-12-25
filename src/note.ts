// The company note, built from deleminAPI's answers – pure (no Obsidian import), so the portal's tests can read it
// (portal src/test/obsidian-plugin.test.ts). The property names are the same as the portal's »Eksportér til Obsidian« vault
// (portal src/lib/obsidian.ts PROPS), so a note made by the plugin and a note from the export sit in the same Bases table.
//
// Private persons: an owner who is a person is NEVER named – counted as »privat ejer«, as in the export. Management
// (executive board, board) is the registered CVR role as the API returns it, as plain text – never a person note or a link.
// Financial strength: only the grade and the score – never the licensed credit fields (credit class, PD, limit, terms).
import { tr, type Lang } from "./i18n";
import { DB25 } from "./industries";

export const SITE = "https://delemin.com";
export const BLOCK_START = "%% delemin:start %%";
export const BLOCK_END = "%% delemin:slut %%";
/** A block written by an earlier version in English is still found. */
const BLOCK_END_ALT = "%% delemin:end %%";

export type Items = Partial<Record<"revenue" | "gross_profit" | "ebit" | "net_profit" | "equity" | "total_assets" | "employees", number | null>>;
export type Statement = { period_end: string; scope?: string; uncertain?: boolean; currency?: string | null; items?: Items };
export type Company = {
  cvr: string; name: string; company_form?: string | null; status?: string | null; status_group?: string | null; active?: boolean;
  municipality?: string | null; industry_code?: string | number | null; industry_text?: string | null; founded_on?: string | null;
  is_listed?: boolean; statements?: Statement[];
};
export type Role = { name: string; /** "person", "company" or "other" (other values may come later). */ kind: string; id?: string; role: string; title?: string | null; ownership_low?: number | null; ownership_high?: number | null };
export type People = { current?: Role[] };
/** get_credit_score – only these fields are read. */
export type Strength = { /** a free key: 200 with nothing but this and a message */ locked?: boolean; status?: string; grade?: string | null; strength_score?: number | null; basis_period_end?: string | null };
export type SearchHit = { cvr: string; name: string; /** a CVR number typed in the search field – no search was made */ direct?: boolean; status?: string | null; active?: boolean; gross_profit?: number | null; equity?: number | null; latest_period_end?: string | null };

/** Property keys – machine names without æøå, the same as the export vault's (portal src/lib/obsidian.ts PROPS). */
export const KEYS: Record<Lang, Record<"cvr" | "name" | "form" | "status" | "industry" | "industryCode" | "municipality" | "founded" | "listed" | "year" | "scope" | "revenue" | "gross" | "ebit" | "net" | "equity" | "assets" | "employees" | "grade" | "score" | "owners" | "privateOwners" | "currency" | "url" | "fetched" | "source", string>> = {
  da: { cvr: "cvr", name: "navn", form: "selskabsform", status: "status", industry: "branche", industryCode: "branchekode", municipality: "kommune", founded: "stiftet", listed: "boersnoteret", year: "regnskabsaar", scope: "regnskab", revenue: "omsaetning_mio", gross: "bruttofortjeneste_mio", ebit: "ebit_mio", net: "resultat_mio", equity: "egenkapital_mio", assets: "balance_mio", employees: "ansatte", grade: "finansiel_styrke", score: "styrke_score", owners: "ejet_af", privateOwners: "private_ejere", currency: "valuta", url: "url", fetched: "hentet", source: "kilde" },
  en: { cvr: "cvr", name: "name", form: "company_form", status: "status", industry: "industry", industryCode: "industry_code", municipality: "municipality", founded: "founded", listed: "listed", year: "financial_year", scope: "accounts", revenue: "revenue_m", gross: "gross_profit_m", ebit: "ebit_m", net: "net_profit_m", equity: "equity_m", assets: "total_assets_m", employees: "employees", grade: "financial_strength", score: "strength_score", owners: "owned_by", privateOwners: "private_owners", currency: "currency", url: "url", fetched: "fetched", source: "source" },
};
/** Every key the plugin owns in a note, both languages – »Opdater selskab« rewrites these and leaves every other property alone. */
export const OWNED_KEYS: ReadonlySet<string> = new Set([...Object.values(KEYS.da), ...Object.values(KEYS.en)].filter(k => k !== "cvr"));

export const validCvr = (v: unknown): string | null => {
  const s = (typeof v === "string" ? v : typeof v === "number" ? String(v) : "").replace(/\s+/g, "").replace(/^DK/i, "");
  return /^[1-9]\d{7}$/.test(s) ? s : null;
};
export const companyUrl = (cvr: string, lang: Lang) => `${SITE}${lang === "en" ? "/en" : ""}/selskab/${cvr}`;
/** Obsidian file names cannot hold / \ : * ? " < > | # ^ [ ] – »LEGO A/S« → »LEGO A-S« (as the export vault names them). The name
 *  also stands in links, so nothing in it may start code (`) or a comment (%%). */
export const noteName = (name: string): string => name.replace(/[\\/:*?"<>|#^[\]`]|%%/g, "-").replace(/\s+/g, " ").trim() || "Uden navn";
/** A name as plain text in a note. A name is somebody else's text, so nothing in it may act as Markdown: no link or picture from
 *  outside, no HTML, code, formula, comment or tag. An ordinary name (»N. FOSS & CO. A/S«) comes out unchanged. */
export const plain = (name: string): string => name.replace(/\s+/g, " ").trim().replace(/[\\`*_[\]<$%#]/g, "\\$&");
/** [[file|name]] – inside a link a backslash does not escape, so a name with a character that could end the link, or start code, HTML
 *  or a comment in it, is shown as its file name instead. */
export const wikilink = (name: string, f = noteName(name)): string =>
  f === name || /[[\]|<>`]|%%/.test(name) ? `[[${f}]]` : `[[${f}|${name}]]`;

const mio = (v: number | null | undefined): number | null => (typeof v === "number" && Number.isFinite(v) ? Math.round(v / 1e5) / 10 : null);
const fmt = (lang: Lang, v: number | null, digits = 1) =>
  v === null ? "–" : v.toLocaleString(lang === "da" ? "da-DK" : "en-GB", { minimumFractionDigits: digits, maximumFractionDigits: digits }).replace(/-/g, "−");
const year = (s: Statement) => s.period_end.slice(0, 4);
const cur = (s: Statement | undefined) => (s?.currency || "DKK").toUpperCase();
/** »mio. kr.« for DKK; a company reporting in another currency (Danfoss: EUR) is shown in that currency – never converted. */
export const unitLabel = (lang: Lang, currency: string) => (currency === "DKK" ? tr(lang, "noteMio") : lang === "da" ? `mio. ${currency}` : `${currency} m`);
export const dateLabel = (lang: Lang, iso: string) => {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  return d.toLocaleDateString(lang === "da" ? "da-DK" : "en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
};

/** CVR's six-digit industry code from whatever shape an answer carries it in: "701010", 701010, "70.10.10", "70101" (a lost
 *  leading zero is not possible for six digits, but a five-digit DB07 code is padded) – null when it is not a code. */
export function industryCode(v: unknown): string {
  const d = (typeof v === "string" ? v : typeof v === "number" ? String(v) : "").replace(/[^0-9]/g, "");
  return d.length === 6 ? d : d.length === 5 ? `0${d}` : d.length === 4 ? `${d}00` : d;
}

/** The industry's name, never its bare code: CVR's own Danish text when the API gives it, otherwise Danmarks Statistik's DB25
 *  title for the code (industries.ts). On English the DB25 English title – only when the code is a DB25 code whose Danish title
 *  is CVR's text (an older DB07 code keeps its Danish text, as the portal does). Null when neither is known. */
export function industryTitle(lang: Lang, c: Pick<Company, "industry_code" | "industry_text">): string | null {
  const code = industryCode(c.industry_code), text = String(c.industry_text ?? "").trim();
  const db = code ? DB25[code] : undefined;
  const same = !!db && (!text || db[0].toLowerCase() === text.toLowerCase());
  if (lang === "en" && db && same) return db[1];
  return text || db?.[0] || null;
}

export function statusLabel(lang: Lang, c: Pick<Company, "status_group">): string {
  const g = c.status_group;
  return tr(lang, g === "active" ? "statusActive" : g === "winding_up" ? "statusWinding" : g === "ceased" ? "statusCeased" : "statusUnknown");
}

/** The statements newest first, the uncertain ones (balance sheet 200 × off both neighbours) left out. */
export function latestStatements(c: Company, n: number): Statement[] {
  return [...(c.statements ?? [])].filter(s => !s.uncertain && s.period_end).sort((a, b) => b.period_end.localeCompare(a.period_end)).slice(0, Math.max(1, n));
}

type Owners = { companies: { name: string; band: string }[]; persons: number; other: number };
const band = (r: Role) => {
  const lo = r.ownership_low, hi = r.ownership_high;
  if (typeof lo !== "number") return "";
  const p = (x: number) => `${Math.round(x * 1000) / 10}`.replace(".", ",");
  return hi && hi !== lo ? `${p(lo)}–${p(hi)} %` : `${p(lo)} %`;
};
export function ownersOf(p: People | null | undefined): Owners {
  const out: Owners = { companies: [], persons: 0, other: 0 };
  for (const r of p?.current ?? []) {
    if (r.role !== "ejer") continue;
    if (r.kind === "company") out.companies.push({ name: r.name, band: band(r) });
    else if (r.kind === "person") out.persons += 1;
    else out.other += 1;
  }
  return out;
}

export type NoteInput = { lang: Lang; company: Company; people?: People | null; strength?: Strength | null; years: number; today: string };

/** The note's properties (frontmatter) – values only for what the API gave; a missing value is left out, never invented. */
export function properties(x: NoteInput): Record<string, unknown> {
  const { lang, company: c } = x, k = KEYS[lang];
  const latest = latestStatements(c, 1)[0];
  const it = latest?.items ?? {};
  const fm: Record<string, unknown> = { [k.cvr]: c.cvr, [k.name]: c.name };
  const put = (key: string, v: unknown) => { if (v !== null && v !== undefined && v !== "") fm[key] = v; };
  put(k.form, c.company_form);
  put(k.status, statusLabel(lang, c));
  put(k.industry, industryTitle(lang, c));
  put(k.industryCode, industryCode(c.industry_code) || null);
  put(k.municipality, c.municipality ? titleCase(c.municipality) : null);
  put(k.founded, c.founded_on);
  if (typeof c.is_listed === "boolean") fm[k.listed] = c.is_listed;
  if (latest) {
    put(k.year, Number(year(latest)));
    if (cur(latest) !== "DKK") put(k.currency, cur(latest));
    put(k.scope, latest.scope === "group" ? tr(lang, "noteGroup") : tr(lang, "noteCompany"));
    put(k.revenue, mio(it.revenue)); put(k.gross, mio(it.gross_profit)); put(k.ebit, mio(it.ebit)); put(k.net, mio(it.net_profit));
    put(k.equity, mio(it.equity)); put(k.assets, mio(it.total_assets)); put(k.employees, it.employees ?? null);
  }
  if (x.strength && x.strength.grade) { put(k.grade, x.strength.grade); put(k.score, x.strength.strength_score); }
  if (x.people) {
    const o = ownersOf(x.people);
    if (o.companies.length) fm[k.owners] = o.companies.map(oc => wikilink(oc.name));
    if (o.persons) fm[k.privateOwners] = o.persons;
  }
  fm[k.url] = companyUrl(c.cvr, lang);
  fm[k.fetched] = x.today;
  fm[k.source] = "delemin";
  fm["tags"] = ["delemin/selskab"];
  return fm;
}

const titleCase = (s: string) => s.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_m, a: string, b: string) => a + b.toUpperCase());

/** The managed block between the markers – the key-figure table, financial strength, management and owners, the source line. */
export function block(x: NoteInput): string {
  const { lang, company: c } = x;
  const L: string[] = [BLOCK_START];
  const st = latestStatements(c, x.years).reverse();
  L.push(`## ${tr(lang, "noteKeyFigures")}`, "");
  if (!st.length) L.push(tr(lang, "noteNoFigures"));
  else {
    const scope = st[st.length - 1]!.scope === "group" ? ` (${tr(lang, "noteGroup")})` : "";
    const unit = cur(st[st.length - 1]);
    L.push(`| ${unitLabel(lang, unit)}${scope} | ${st.map(s => (cur(s) === unit ? year(s) : `${year(s)} (${cur(s)})`)).join(" | ")} |`, `| --- | ${st.map(() => "---:").join(" | ")} |`);
    const row = (label: string, key: keyof Items, money = true) => {
      if (!st.some(s => typeof s.items?.[key] === "number")) return;
      L.push(`| ${label} | ${st.map(s => (money ? fmt(lang, mio(s.items?.[key])) : fmt(lang, s.items?.[key] ?? null, 0))).join(" | ")} |`);
    };
    row(tr(lang, "noteRevenue"), "revenue"); row(tr(lang, "noteGross"), "gross_profit"); row(tr(lang, "noteEbit"), "ebit");
    row(tr(lang, "noteNet"), "net_profit"); row(tr(lang, "noteEquity"), "equity"); row(tr(lang, "noteAssets"), "total_assets");
    row(tr(lang, "noteEmployees"), "employees", false);
  }
  if (x.strength && x.strength.grade) {
    L.push("", `**${tr(lang, "noteStrength")}:** ${x.strength.grade}${typeof x.strength.strength_score === "number" ? ` (${x.strength.strength_score}/100)` : ""}. ${tr(lang, "noteStrengthNoteSentence")}.`);
  }
  if (x.people) {
    const cur = x.people.current ?? [];
    const names = (role: string) => cur.filter(r => r.role === role).map(r => (r.title && role === "bestyrelse" && /^(NÆST)?FORMAND$/i.test(r.title) ? `${plain(r.name)} (${tr(lang, /^NÆST/i.test(r.title) ? "noteViceChair" : "noteChair")})` : plain(r.name)));
    const exec = names("direktion"), board = names("bestyrelse"), auditor = cur.filter(r => r.role === "revisor").map(r => plain(r.name));
    if (exec.length || board.length || auditor.length) {
      L.push("", `## ${tr(lang, "noteManagement")}`, "");
      if (exec.length) L.push(`- **${tr(lang, "noteExecutive")}:** ${exec.join(", ")}`);
      if (board.length) L.push(`- **${tr(lang, "noteBoard")}:** ${board.join(", ")}`);
      if (auditor.length) L.push(`- **${tr(lang, "noteAuditor")}:** ${auditor.join(", ")}`);
    }
    const o = ownersOf(x.people);
    L.push("", `## ${tr(lang, "noteOwners")}`, "");
    if (!o.companies.length && !o.persons && !o.other) L.push(tr(lang, "noteNoOwners"));
    for (const oc of o.companies) L.push(`- ${wikilink(oc.name)}${oc.band ? ` – ${oc.band}` : ""}`);
    if (o.persons) L.push(`- ${tr(lang, o.persons === 1 ? "notePrivateOwners" : "notePrivateOwnersN", { n: o.persons })}`);
    if (o.other) L.push(`- ${tr(lang, o.other === 1 ? "noteOtherOwners" : "noteOtherOwnersN", { n: o.other })}`);
  }
  L.push("", `[${tr(lang, "noteOpen")}](${companyUrl(c.cvr, lang)})`, "", `*${tr(lang, "noteSource", { name: plain(c.name), cvr: c.cvr, date: dateLabel(lang, x.today) })}*`, BLOCK_END);
  return L.join("\n");
}

/** YAML for the frontmatter – strings quoted (CVR numbers stay text, links in properties must be quoted). »<« is written \u003c, the
 *  same value to a reader of YAML, so no name can hold a template command (<% … %>) that a template plugin runs in a new note. */
export function yaml(fm: Record<string, unknown>): string {
  const v = (x: unknown): string => (typeof x === "number" || typeof x === "boolean" ? String(x) : JSON.stringify(String(x)).replace(/</g, "\\u003c"));
  return Object.entries(fm).map(([k, x]) => (Array.isArray(x) ? `${k}: [${x.map(v).join(", ")}]` : `${k}: ${v(x)}`)).join("\n");
}

/** A whole new note: frontmatter, title, the managed block and room for the reader's own notes below it. */
export function newNote(x: NoteInput): string {
  return `---\n${yaml(properties(x))}\n---\n\n# ${plain(x.company.name)}\n\n${block(x)}\n\n`;
}

/** Insert the managed block into an existing note at the cursor (a character offset). When the cursor is missing, inside the
 *  frontmatter or on the note's first heading, the block is appended at the end instead – never inside the properties. A block
 *  already in the note is replaced where it stands. */
export function insertBlock(text: string, next: string, offset: number | null): string {
  if (text.includes(BLOCK_START)) return replaceBlock(text, next);
  const fm = /^---\n[\s\S]*?\n---\n?/.exec(text);
  const bodyStart = fm ? fm[0].length : 0;
  const head = /^\s*#[^\n]*\n?/.exec(text.slice(bodyStart));
  const titleEnd = bodyStart + (head ? head[0].length : 0);
  const atEnd = offset === null || offset < 0 || offset > text.length || offset < titleEnd;
  if (atEnd) return `${text.replace(/\s*$/, "")}\n\n${next}\n`;
  const before = text.slice(0, offset), after = text.slice(offset);
  return `${before}${before.endsWith("\n") || !before ? "" : "\n"}\n${next}\n${after.startsWith("\n") ? "" : "\n"}${after}`;
}

/** Replace the managed block in a note's text; without markers the block is added after the frontmatter (or at the top). The markers
 *  are looked for below the frontmatter only – a property holds the company's name, which is somebody else's text. */
export function replaceBlock(text: string, next: string): string {
  const fm = /^---\n[\s\S]*?\n---\n?/.exec(text);
  const start = text.indexOf(BLOCK_START, fm ? fm[0].length : 0);
  let end = text.indexOf(BLOCK_END, start + 1), endLen = BLOCK_END.length;
  if (end < 0) { end = text.indexOf(BLOCK_END_ALT, start + 1); endLen = BLOCK_END_ALT.length; }
  if (start >= 0 && end > start) return text.slice(0, start) + next + text.slice(end + endLen);
  return fm ? `${fm[0]}\n${next}\n${text.slice(fm[0].length)}` : `${next}\n\n${text}`;
}

/** Apply fresh properties to a frontmatter object in place: the plugin's own keys are replaced (a key the API no longer
 *  gives is removed), every key the reader added is kept. The tag is added once, never duplicated. */
export function mergeProperties(fm: Record<string, unknown>, fresh: Record<string, unknown>): void {
  for (const key of Object.keys(fm)) if (OWNED_KEYS.has(key) && !(key in fresh)) delete fm[key];
  for (const [key, val] of Object.entries(fresh)) {
    if (key === "tags") {
      const cur = Array.isArray(fm["tags"]) ? (fm["tags"] as unknown[]).map(String) : typeof fm["tags"] === "string" ? [fm["tags"]] : [];
      fm["tags"] = cur.includes("delemin/selskab") ? cur : [...cur, "delemin/selskab"];
    } else fm[key] = val;
  }
}

/** get_usage – only these fields are read. */
export type Usage = { tier?: string; used?: number; monthly_limit?: number | null; credits?: { available?: number; used_this_month?: number } | null };
/** The settings' usage line: credits on Pro and Team, calls on a free key. */
export function usageLine(lang: Lang, u: Usage): string {
  const n = (v: number | null | undefined) => fmt(lang, v ?? 0, 0);
  if (!u.tier || u.tier === "free") return tr(lang, "usageCalls", { used: n(u.used), limit: n(u.monthly_limit) });
  return tr(lang, "usageCredits", { plan: u.tier.charAt(0).toUpperCase() + u.tier.slice(1), left: n(u.credits?.available), used: n(u.credits?.used_this_month) });
}

/** ```delemin cvr=12345678``` (also »cvr: 12345678« or a bare number on the first line). */
export function parseCardSource(src: string): string | null {
  const m = /cvr\s*[=:]\s*"?(?:DK)?\s*([0-9 ]{8,11})"?/i.exec(src) ?? /^\s*([0-9]{8})\s*$/m.exec(src);
  return m ? validCvr(m[1]) : null;
}

/** The figures a card shows: the latest year's top line (revenue, else gross profit), net profit, equity, employees. */
export function cardFigures(lang: Lang, c: Company): { label: string; value: string }[] {
  const s = latestStatements(c, 1)[0];
  if (!s) return [];
  const it = s.items ?? {};
  const top = typeof it.revenue === "number" ? ["noteRevenue", it.revenue] as const : ["noteGross", it.gross_profit ?? null] as const;
  const out = [
    { label: tr(lang, top[0]), value: fmt(lang, mio(top[1])) },
    { label: tr(lang, "noteNet"), value: fmt(lang, mio(it.net_profit)) },
    { label: tr(lang, "noteEquity"), value: fmt(lang, mio(it.equity)) },
  ];
  if (typeof it.employees === "number") out.push({ label: tr(lang, "noteEmployees"), value: fmt(lang, it.employees, 0) });
  return out;
}
