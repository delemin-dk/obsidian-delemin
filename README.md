# delemin for Obsidian

Danish company data from the official registers in your own notes. Search for a company by name or CVR number and insert a
note with its key figures, financial strength, management and owners – and keep it current with one command.

The data comes from [delemin](https://delemin.com) through deleminAPI and deleminMCP: the Danish company register (CVR) and
the annual reports filed with the Danish Business Authority (Erhvervsstyrelsen), normalised over several years.

## What it does

- **Insert company** (`delemin: Insert company`) – search by name or CVR number. The company is written as properties
  (`cvr`, `name`, `status`, `industry` (the industry's name) and `industry_code`, `municipality`, `founded`, the latest key figures in DKK m, `financial_strength`,
  `owned_by`, `url`, `fetched`) and a block with the key figures for the last years, financial strength, management and
  owners. Into the open note – at the cursor, or at the end when the cursor is in the properties or on the title – or – with a folder set in the settings – as its own note per company, with a link inserted.
- **Refresh company** (`delemin: Refresh company`) – reads the note's `cvr` property again and rewrites only the plugin's own
  properties and the block between `%% delemin:start %%` and `%% delemin:slut %%`. Your own text and properties are never touched.
- **A live card** – a code block

  ````
  ```delemin
  cvr=59388517
  ```
  ````

  renders a card with name, status, the latest key figures and the grade, with a link to the company on delemin. A card is
  kept for an hour by default, so a note shown again does not draw credits again; »Refresh« on the card fetches it anew.
- **Open the company on delemin** for the current note.

The property names are the same as in delemin's »Export to Obsidian« vault, so notes from the plugin and from the export sit in
the same Bases table. With Obsidian in Danish the notes and property names are in Danish (`navn`, `omsaetning_mio` …); you can
choose the language in the settings.

## Account, plans and credits

You need a delemin account. Connect it in the settings in one of two ways:

- **Sign in with delemin** (desktop): opens delemin in your browser, you approve once, and the plugin gets an access token
  (OAuth 2.1 with PKCE, through deleminMCP's sign-in). You can revoke the access under API keys → Connected apps on delemin.
  Signing out in the plugin revokes it too.
- **API key**: paste a deleminAPI key (`dlm_…`) from Account → API keys. On phones and tablets this is the only way.

Neither the sign-in nor the key is stored in your vault: from version 1.0.4 both are kept in Obsidian's own storage on that device,
so they do not follow the vault into git, a shared folder or a backup. You connect once per vault and device. Sign out, or clear the
key, before you remove the plugin.

**Coming from an older version?** Versions before 1.0.4 kept both in plain text in the plugin's `data.json` in your vault. Version
1.0.4 takes them out of that file the first time it starts and renews the sign-in, so an old copy of the file no longer works. An API
key cannot be renewed that way: make a new one under Account → API keys and delete the old one.

A free key gives a monthly quota of calls (each look-up is one call) and pays no credits. On Pro and Team the look-ups draw
credits: 2 credits a company look-up and 5 a search. »Insert company« with every option on costs 11 credits (one search and
three look-ups: the company, management and owners, financial strength) – 6 when you type the CVR number, because nothing is
searched –, »Refresh company« 6. The settings show the price with your choices. The same company on several cards in a note is
looked up once. Financial strength requires Pro or Team; on a free key the note is written without it.

## Network use and privacy

The plugin talks only to `https://delemin.com` – the REST API (`/api/v1`) with an API key, the MCP endpoint (`/mcp`) when
signed in, and delemin's OAuth endpoints for signing in. On desktop it listens once, briefly, on `127.0.0.1` for the sign-in
answer. It sends no telemetry and has no ads. delemin records each API call against your account for metering, as described in
delemin's privacy policy: https://delemin.com/privatliv

Private persons: an owner who is a private person is never named – the note counts them as »private owner«. Management is the
registered role in CVR as the API returns it, as plain text. The plugin makes no notes about persons.

## Install

From Obsidian's community plugins once listed: Settings → Community plugins → Browse → »delemin«.

By hand: unpack `delemin-obsidian-<version>.zip` into `<your vault>/.obsidian/plugins/` (it holds the folder `delemin` with
`main.js`, `manifest.json` and `styles.css`), then enable »delemin« under Settings → Community plugins.

## Build

```bash
npm install
npm run build     # type-check and bundle main.js
npm run zip       # release/delemin-obsidian-<version>.zip
```

## Support

https://delemin.com/kontakt · Source and licence: MIT, © delemin.tech_ ApS.
