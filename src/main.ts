// delemin for Obsidian – Danish company data from deleminAPI in the reader's own notes (backlog #709 b).
//   * »Indsæt selskab«: search by name or CVR → a company note (properties + a managed block with key figures, financial
//     strength, management and owners) – into the open note, or as its own note in a chosen folder with a link inserted;
//   * »Opdater selskab«: re-reads the company of the note's `cvr` property and rewrites only the plugin's properties and the
//     block between %% delemin:start %% and %% delemin:slut %% – the reader's own text and properties are never touched;
//   * ```delemin cvr=12345678``` renders a live card, kept for a while so a note shown again does not draw credits again.
// Sign-in with delemin (OAuth 2.1 + PKCE, desktop) or an API key. No telemetry; only delemin.com is called.
import { App, Editor, normalizePath, Notice, Plugin, PluginSettingTab, Setting, SuggestModal, TFile, moment } from "obsidian";
import { ApiError, call, CREDITS, type Auth, type Operation } from "./api";
import { detectLang, tr, type Lang, type TextKey } from "./i18n";
import { oauthAvailable, refresh, revoke, SignInEnded, signIn, type Tokens } from "./oauth";
import { BLOCK_START, block, cardFigures, insertBlock, unitLabel, companyUrl, dateLabel, mergeProperties, newNote, noteName, parseCardSource, properties, replaceBlock, statusLabel, usageLine, validCvr, wikilink, type Company, type People, type SearchHit, type Strength, type Usage } from "./note";

const pad = (n: number) => String(n).padStart(2, "0");
/** The reader's local date (YYYY-MM-DD) and time (HH:mm). */
const localDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const localTime = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

type Settings = {
  apiKey: string; oauth: Tokens | null; clientId: string | null;
  people: boolean; strength: boolean; years: number; folder: string; lang: "auto" | Lang; cacheMinutes: number;
};
const DEFAULTS: Settings = { apiKey: "", oauth: null, clientId: null, people: true, strength: true, years: 3, folder: "", lang: "auto", cacheMinutes: 60 };

// The sign-in and the API key are kept in Obsidian's own storage on this computer, per vault – never in data.json, which is a file
// in the vault and goes wherever the vault goes (git, a shared folder, a backup). data.json holds only the choices.
const LOCAL = "delemin-auth";
type Access = Pick<Settings, "apiKey" | "oauth" | "clientId">;
const ACCESS_KEYS = ["apiKey", "oauth", "clientId"] as const;
// Public in Obsidian's API from 1.8.7 (minAppVersion); the type file this folder builds with (1.7.2) does not list the two yet.
declare module "obsidian" {
  interface App { loadLocalStorage(key: string): unknown; saveLocalStorage(key: string, data: unknown): void }
}

type Card = { at: number; company: Company; strength: Strength | null };
type Fetched = { company: Company; people: People | null; strength: Strength | null; credits: number; calls: number };

export default class DeleminPlugin extends Plugin {
  settings: Settings = { ...DEFAULTS };
  private cards = new Map<string, Card>();
  private loading = new Map<string, Promise<Card>>();
  private renewing: Promise<string> | null = null;

  lang(): Lang { return this.settings.lang === "auto" ? detectLang(moment.locale()) : this.settings.lang; }
  t(key: TextKey, vars?: Record<string, string | number>) { return tr(this.lang(), key, vars); }

  override async onload() {
    const file = (await this.loadData()) as Partial<Settings> | null;
    const local = this.app.loadLocalStorage(LOCAL) as Access | null;
    this.settings = { ...DEFAULTS, ...file, ...local };
    if (file && ACCESS_KEYS.some(k => k in file)) await this.moveAccess(!local);
    this.addSettingTab(new DeleminSettings(this.app, this));
    this.addCommand({ id: "insert-company", name: this.t("cmdInsert"), editorCallback: (editor) => this.insert(editor) });
    this.addCommand({ id: "insert-card", name: this.t("cmdCard"), editorCallback: (editor) => this.pick(hit => editor.replaceSelection(`\`\`\`delemin\ncvr=${hit.cvr}\n\`\`\`\n`)) });
    this.addCommand({
      id: "refresh-company", name: this.t("cmdRefresh"),
      checkCallback: (checking) => { const f = this.app.workspace.getActiveFile(); if (!f) return false; if (!checking) void this.refreshNote(f); return true; },
    });
    this.addCommand({
      id: "open-company", name: this.t("cmdOpen"),
      checkCallback: (checking) => { const cvr = this.noteCvr(this.app.workspace.getActiveFile()); if (!cvr) return false; if (!checking) window.open(companyUrl(cvr, this.lang())); return true; },
    });
    this.registerMarkdownCodeBlockProcessor("delemin", (src, el) => this.card(src, el));
  }

  async save() {
    const { apiKey, oauth, clientId, ...choices } = this.settings;
    this.app.saveLocalStorage(LOCAL, { apiKey, oauth, clientId } satisfies Access);
    await this.saveData(choices);
  }

  /** Version 1.0.3 and older kept the sign-in in data.json. It is taken out of the file, and the pair is renewed once: a copy of the
   *  old file (git, a backup) then holds nothing that works. Without a connection the renewal waits for the next look-up. */
  private async moveAccess(taken: boolean) {
    if (taken && this.settings.oauth) this.settings.oauth = { ...this.settings.oauth, expires: 0 };
    await this.save();
    if (taken && this.settings.oauth && this.settings.clientId) this.renew().catch(() => undefined);
  }

  /** One renewal at a time, shared by everybody who waits: a refresh token works once, and a note may hold several cards. Only
   *  delemin's own no ends the sign-in – without a connection, or while delemin is down, it is kept. */
  private renew(): Promise<string> {
    return this.renewing ??= (async () => {
      const was = this.settings.oauth!;
      try {
        const next = await refresh(this.settings.clientId!, was);
        // signed out while the answer was on its way: stay signed out
        if (this.settings.oauth !== was) throw new SignInEnded("signed out");
        this.settings.oauth = next;
        await this.save();
        return next.access;
      } catch (e) {
        if (!(e instanceof SignInEnded)) throw new ApiError("network", "refresh");
        if (this.settings.oauth === was) { this.settings.oauth = null; await this.save(); }
        throw new ApiError("auth", "refresh");
      }
    })().finally(() => { this.renewing = null; });
  }

  auth(): Auth | null {
    if (this.settings.oauth && this.settings.clientId) {
      return { kind: "oauth", token: async () => {
        const t = this.settings.oauth!;
        return Date.now() < t.expires ? t.access : this.renew();
      } };
    }
    const key = this.settings.apiKey.trim();
    return key ? { kind: "key", key } : null;
  }

  async api<T>(op: Operation, args: Record<string, unknown> = {}) {
    const a = this.auth();
    if (!a) throw new ApiError("auth", "none");
    return call<T>(a, op, args);
  }

  /** What went wrong, in the reader's language – the same words in a notice and on a card. */
  errorText(e: unknown, cvr?: string): string {
    const code = e instanceof ApiError ? e.code : "other";
    if (code === "other" && e instanceof Error) return `delemin: ${e.message}`;
    const key: TextKey = code === "auth" ? (e instanceof ApiError && e.message === "none" ? "noAuth" : "errAuth") : code === "credits" ? "errCredits" : code === "rate" ? "errRate"
      : code === "not_found" ? "errNotFound" : code === "plan" ? "errPlan" : code === "server" ? "errServer" : "errNetwork";
    return this.t(key, { cvr: cvr ?? "" });
  }
  fail(e: unknown, cvr?: string) { new Notice(this.errorText(e, cvr), 8000); }

  noteCvr(file: TFile | null): string | null {
    if (!file) return null;
    return validCvr(this.app.metadataCache.getFileCache(file)?.frontmatter?.["cvr"]);
  }

  /** get_company (+ people, + strength by the settings) – the strength is skipped quietly on a free key. */
  async fetchCompany(cvr: string): Promise<Fetched> {
    const c = await this.api<Company>("get_company", { cvr });
    let credits = c.credits, calls = 1, people: People | null = null, strength: Strength | null = null;
    if (this.settings.people) { const p = await this.api<People>("get_company_people", { cvr }); people = p.data; credits += p.credits; calls++; }
    if (this.settings.strength) {
      try {
        const s = await this.api<Strength>("get_credit_score", { cvr });
        credits += s.credits; calls++;
        if (s.data.locked) new Notice(this.t("errPlan"), 8000); else strength = s.data;
      }
      catch (e) {
        // a free key cannot read financial strength: the note is written without it, and the reader is told so – never silently
        if (!(e instanceof ApiError && (e.code === "plan" || e.code === "other"))) throw e;
        new Notice(e.code === "plan" ? this.t("errPlan") : `${this.t("errPlan")} (${e.message})`, 8000);
      }
    }
    return { company: c.data, people, strength, credits, calls };
  }

  pick(then: (hit: SearchHit) => void) {
    if (!this.auth()) { new Notice(this.t("noAuth"), 8000); return; }
    new CompanySearch(this.app, this, then).open();
  }

  insert(editor: Editor) {
    this.pick(hit => void this.insertHit(editor, hit));
  }

  private async insertHit(editor: Editor, hit: SearchHit) {
    const notice = new Notice(this.t("fetching", { name: hit.name }), 0);
    try {
      const f = await this.fetchCompany(hit.cvr);
      const input = { lang: this.lang(), company: f.company, people: f.people, strength: f.strength, years: this.settings.years, today: localDate(new Date()) };
      const folder = this.settings.folder.trim();
      if (folder) {
        // two companies can have the same name: the second one's note carries its CVR number – never the first one's note
        let title = noteName(f.company.name);
        const at = () => this.app.vault.getAbstractFileByPath(normalizePath(`${folder}/${title}.md`));
        let existing = at();
        const owner = existing instanceof TFile ? this.noteCvr(existing) : null;
        if (owner && owner !== f.company.cvr) { title = `${title} (${f.company.cvr})`; existing = at(); }
        if (!this.app.vault.getAbstractFileByPath(folder)) await this.app.vault.createFolder(folder).catch(() => undefined);
        if (existing instanceof TFile) await this.apply(existing, f);
        else await this.app.vault.create(normalizePath(`${folder}/${title}.md`), newNote(input));
        editor.replaceSelection(wikilink(f.company.name, title));
      } else {
        const file = this.app.workspace.getActiveFile();
        if (!file) throw new Error(this.t("noFile"));
        const text = editor.getValue();
        // One write to the file (no editor edit racing the frontmatter write): the block at the cursor – or at the end when the
        // cursor is in the properties or on the title – then the properties, unless the note already belongs to another company.
        const next = text.trim() ? insertBlock(text, block(input), editor.posToOffset(editor.getCursor())) : newNote(input);
        await this.app.vault.modify(file, next);
        const own = this.noteCvr(file);
        if (text.trim() && (!own || own === f.company.cvr)) await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => mergeProperties(fm, properties(input)));
        if (!(await this.app.vault.read(file)).includes(BLOCK_START)) throw new Error(this.t("errBlock"));
      }
      notice.hide();
      const credits = f.credits + (hit.direct ? 0 : CREDITS.search), calls = f.calls + (hit.direct ? 0 : 1);
      new Notice(f.credits > 0 ? this.t("inserted", { name: f.company.name, credits }) : this.t("freeCalls", { name: f.company.name, calls }), 6000);
    } catch (e) { notice.hide(); this.fail(e, hit.cvr); }
  }

  async apply(file: TFile, f: Fetched) {
    const input = { lang: this.lang(), company: f.company, people: f.people, strength: f.strength, years: this.settings.years, today: localDate(new Date()) };
    await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => mergeProperties(fm, properties(input)));
    await this.app.vault.process(file, text => replaceBlock(text, block(input)));
  }

  async refreshNote(file: TFile) {
    const cvr = this.noteCvr(file);
    if (!cvr) { new Notice(this.t("noCvr"), 8000); return; }
    if (!this.auth()) { new Notice(this.t("noAuth"), 8000); return; }
    try {
      const f = await this.fetchCompany(cvr);
      await this.apply(file, f);
      new Notice(this.t("refreshed", { name: f.company.name, credits: f.credits }), 5000);
    } catch (e) { this.fail(e, cvr); }
  }

  /** A card's figures. One look-up per company at a time: a note that shows the same company twice asks for both at the same moment,
   *  and they share one answer – and one price. */
  private lookUp(cvr: string): Promise<Card> {
    let running = this.loading.get(cvr);
    if (!running) {
      running = (async () => {
        const c = await this.api<Company>("get_company", { cvr });
        let strength: Strength | null = null;
        if (this.settings.strength) { try { strength = (await this.api<Strength>("get_credit_score", { cvr })).data; } catch { strength = null; } }
        const hit = { at: Date.now(), company: c.data, strength };
        this.cards.set(cvr, hit);
        return hit;
      })().finally(() => { this.loading.delete(cvr); });
      this.loading.set(cvr, running);
    }
    return running;
  }

  async card(src: string, el: HTMLElement, force = false) {
    const lang = this.lang();
    el.empty();
    const box = el.createDiv({ cls: "delemin-card" });
    const cvr = parseCardSource(src);
    if (!cvr) { box.createDiv({ cls: "delemin-card-note", text: this.t("cardInvalid") }); return; }
    let hit = this.cards.get(cvr);
    if (force || !hit || Date.now() - hit.at > this.settings.cacheMinutes * 60_000) {
      if (!this.auth()) { box.createDiv({ cls: "delemin-card-note", text: this.t("noAuth") }); return; }
      box.createDiv({ cls: "delemin-card-note", text: this.t("cardLoading") });
      try {
        hit = await this.lookUp(cvr);
      } catch (e) {
        box.empty();
        box.createDiv({ cls: "delemin-card-note", text: this.errorText(e, cvr) });
        return;
      }
      box.empty();
    }
    const c = hit.company;
    const head = box.createDiv({ cls: "delemin-card-head" });
    head.createEl("a", { cls: "delemin-card-name", text: c.name, href: companyUrl(cvr, lang) });
    if (hit.strength?.grade) head.createSpan({ cls: `delemin-card-grade delemin-grade-${hit.strength.grade.toLowerCase()}`, text: hit.strength.grade, attr: { title: `${this.t("noteStrength")} – ${this.t("noteStrengthNote")}` } });
    const sub = [`CVR ${cvr}`, c.company_form, statusLabel(lang, c), c.municipality ? c.municipality.charAt(0) + c.municipality.slice(1).toLowerCase() : null].filter(Boolean).join(" · ");
    box.createDiv({ cls: "delemin-card-sub", text: sub });
    const figs = cardFigures(lang, c);
    if (figs.length) {
      const year = [...(c.statements ?? [])].filter(s => !s.uncertain).sort((a, b) => b.period_end.localeCompare(a.period_end))[0]?.period_end.slice(0, 4);
      const grid = box.createDiv({ cls: "delemin-card-figures" });
      for (const f of figs) { const cell = grid.createDiv(); cell.createDiv({ cls: "delemin-card-label", text: f.label }); cell.createDiv({ cls: "delemin-card-value", text: f.value }); }
      const latest = [...(c.statements ?? [])].filter(s => !s.uncertain).sort((a, b) => b.period_end.localeCompare(a.period_end))[0];
      box.createDiv({ cls: "delemin-card-note", text: `${unitLabel(lang, (latest?.currency || "DKK").toUpperCase())} · ${tr(lang, "noteYear").toLowerCase()} ${year ?? ""}` });
    } else box.createDiv({ cls: "delemin-card-note", text: tr(lang, "noteNoFigures") });
    const foot = box.createDiv({ cls: "delemin-card-foot" });
    foot.createSpan({ text: this.t("cardFetched", { time: localTime(new Date(hit.at)) }) + ` · ${tr(lang, "noteSource", { name: c.name, cvr, date: dateLabel(lang, localDate(new Date(hit.at))) }).split(".")[0]}` });
    const btn = foot.createEl("button", { cls: "delemin-card-refresh", text: this.t("cardRefresh") });
    btn.addEventListener("click", () => void this.card(src, el, true));
  }
}

class CompanySearch extends SuggestModal<SearchHit> {
  private timer: number | null = null;
  private last = "";
  private hits: SearchHit[] = [];
  constructor(app: App, private plugin: DeleminPlugin, private then: (hit: SearchHit) => void) {
    super(app);
    this.setPlaceholder(plugin.t("searchPlaceholder"));
    this.emptyStateText = plugin.t("searchHint", { n: CREDITS.search });
    this.limit = 20;
  }
  /** Searches only after a pause in typing (650 ms) – a search costs credits on Pro and Team, so not one per key press. */
  getSuggestions(query: string): SearchHit[] | Promise<SearchHit[]> {
    const q = query.trim();
    if (q.length < 2) { this.emptyStateText = this.plugin.t("searchHint", { n: CREDITS.search }); return []; }
    if (q === this.last) return this.hits;
    const cvr = validCvr(q);
    if (cvr) return [{ cvr, name: `CVR ${cvr}`, direct: true }];
    return new Promise(resolve => {
      if (this.timer) window.clearTimeout(this.timer);
      this.timer = window.setTimeout(() => void (async () => {
        this.emptyStateText = this.plugin.t("searching");
        try {
          const r = await this.plugin.api<{ results?: SearchHit[] }>("search_companies", { query: q, limit: 15, mode: "name" });
          this.last = q; this.hits = (r.data.results ?? []).map(h => ({ ...h, cvr: String(h.cvr).padStart(8, "0") }));
          this.emptyStateText = this.plugin.t("noResults");
          resolve(this.hits);
        } catch (e) { this.plugin.fail(e); resolve([]); }
      })(), 650);
    });
  }
  renderSuggestion(h: SearchHit, el: HTMLElement) {
    el.createDiv({ text: h.name });
    el.createEl("small", { cls: "delemin-muted", text: `CVR ${h.cvr}${h.active === false ? ` · ${this.plugin.t("inactive")}` : ""}` });
  }
  onChooseSuggestion(h: SearchHit) { this.then(h); }
}

class DeleminSettings extends PluginSettingTab {
  constructor(app: App, private plugin: DeleminPlugin) { super(app, plugin); }
  display() {
    const p = this.plugin, s = p.settings, el = this.containerEl;
    el.empty();
    new Setting(el).setName(p.t("setConnection")).setHeading();
    if (oauthAvailable()) {
      const row = new Setting(el).setName(p.t("setSignIn")).setDesc(s.oauth ? p.t("setSignedIn") : p.t("setSignInDesc"));
      if (s.oauth) row.addButton(b => b.setButtonText(p.t("setSignOutBtn")).onClick(async () => {
        if (s.oauth && s.clientId) await revoke(s.clientId, s.oauth);
        s.oauth = null; await p.save(); this.display();
      }));
      else row.addButton(b => b.setCta().setButtonText(p.t("setSignInBtn")).onClick(async () => {
        b.setDisabled(true); b.setButtonText(p.t("setWaiting"));
        try {
          const r = await signIn(p.lang(), s.clientId, url => window.open(url));
          s.oauth = r.tokens; s.clientId = r.clientId; await p.save();
          new Notice(p.t("setSignInDone"));
        } catch (e) {
          // a stored client id that delemin no longer knows: forget it so the next attempt registers again
          s.clientId = null; await p.save();
          new Notice(p.t("setSignInFailed", { msg: e instanceof Error ? e.message : String(e) }), 10000);
        }
        this.display();
      }));
    } else new Setting(el).setName(p.t("setSignIn")).setDesc(p.t("setSignInMobile"));
    new Setting(el).setName(p.t("setKey")).setDesc(p.t("setKeyDesc")).addText(x => {
      x.inputEl.type = "password"; x.inputEl.autocomplete = "off";
      x.setPlaceholder("dlm_…").setValue(s.apiKey).onChange(async v => { s.apiKey = v.trim(); await p.save(); });
    });
    const usage = new Setting(el).setName(p.t("setUsage")).setDesc(p.t("setUsageDesc"));
    usage.addButton(b => b.setButtonText(p.t("setUsageBtn")).onClick(async () => {
      try {
        usage.setDesc(usageLine(p.lang(), (await p.api<Usage>("get_usage")).data));
      } catch (e) { p.fail(e); }
    }));
    const lookups = 1 + (s.people ? 1 : 0) + (s.strength ? 1 : 0);
    new Setting(el).setName(p.t("setCredits")).setDesc(p.t("setCreditsDesc", {
      lookup: CREDITS.lookup, search: CREDITS.search, n: lookups, insert: CREDITS.search + lookups * CREDITS.lookup, refresh: lookups * CREDITS.lookup,
      card: (1 + (s.strength ? 1 : 0)) * CREDITS.lookup, minutes: s.cacheMinutes,
    }));
    new Setting(el).setName(p.t("setContent")).setHeading();
    new Setting(el).setName(p.t("setPeople")).setDesc(p.t("setPeopleDesc", { lookup: CREDITS.lookup })).addToggle(x => x.setValue(s.people).onChange(async v => { s.people = v; await p.save(); this.display(); }));
    new Setting(el).setName(p.t("setStrength")).setDesc(p.t("setStrengthDesc", { lookup: CREDITS.lookup })).addToggle(x => x.setValue(s.strength).onChange(async v => { s.strength = v; await p.save(); this.display(); }));
    new Setting(el).setName(p.t("setYears")).setDesc(p.t("setYearsDesc")).addDropdown(d => d.addOptions({ "1": "1", "3": "3", "5": "5", "10": "10" }).setValue(String(s.years)).onChange(async v => { s.years = Number(v); await p.save(); }));
    new Setting(el).setName(p.t("setFolder")).setDesc(p.t("setFolderDesc")).addText(x => x.setPlaceholder(p.lang() === "da" ? "Selskaber" : "Companies").setValue(s.folder).onChange(async v => { s.folder = v.trim(); await p.save(); }));
    new Setting(el).setName(p.t("setLang")).setDesc(p.t("setLangDesc")).addDropdown(d => d.addOptions({ auto: p.t("setLangAuto"), da: "Dansk", en: "English" }).setValue(s.lang).onChange(async v => { s.lang = v as Settings["lang"]; await p.save(); this.display(); }));
    new Setting(el).setName(p.t("setCache")).addDropdown(d => d.addOptions({ "15": "15", "60": "60", "240": "240", "1440": "1440" }).setValue(String(s.cacheMinutes)).onChange(async v => { s.cacheMinutes = Number(v); await p.save(); this.display(); }));
    el.createEl("p", { cls: "setting-item-description", text: `delemin ${p.manifest.version} · ${p.t("setPrivacy")}` });
  }
}

