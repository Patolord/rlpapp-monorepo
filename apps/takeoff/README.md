# Takeoff

Fast, precise PDF takeoff and budgeting for RLP Engenharia's HVAC, stair-pressurisation and
exhaust projects. Open a drawing, calibrate the scale, count / measure / detect areas with the
keyboard, price the items and export the budget as an Excel sheet in the RLP
"Planilha Orçamentária" layout.

Windows and macOS desktop app built with Tauri 2 (Rust) + React 19 + TypeScript + Tailwind 4, pdf.js for
rendering. Part of the rlpapp monorepo (`apps/takeoff`, pnpm + Turborepo); its history before the
move lives on in this folder's `git log`.

## Run

From the repository root:

```bash
pnpm install
pnpm dev:takeoff                # native window (needs Rust; on Windows also MSVC build tools + WebView2)
pnpm -F takeoff dev             # frontend only, in a browser (file dialogs disabled)
```

or the same scripts from `apps/takeoff` (`pnpm tauri:dev`, `pnpm dev`). On a machine that only
works on the desktop app, `pnpm install --filter takeoff...` skips the web and mobile apps.

Frontend-only mode accepts `?pdf=<absolute path>` to load a drawing through Vite, e.g.
`http://localhost:1420/?pdf=C:/code/rlpapp/apps/takeoff/samples/.../plan.pdf`.

Build an installer with `pnpm tauri:build` (in `apps/takeoff`).

## Distribution and updates

**Installers.** `pnpm tauri:build` produces, on Windows,
`src-tauri/target/release/bundle/nsis/RLP Takeoff_<v>_x64-setup.exe` (per-user install,
Portuguese); on a Mac, `pnpm tauri build --target universal-apple-darwin` produces a universal
`.dmg` (Apple Silicon + Intel). Nothing is code-signed with a vendor certificate: Windows
SmartScreen shows "unknown publisher" on first run, and macOS (ad-hoc signature) needs
right-click > Open the first time a downloaded copy is launched. Both are fine for internal use;
an Authenticode certificate / Apple Developer ID plug into the same builds later.

**Auto-update.** The app checks `plugins.updater.endpoints` from `src-tauri/tauri.conf.json`
(a single endpoint: the `latest.json` of the latest GitHub Release in
[Patolord/takeoff-releases](https://github.com/Patolord/takeoff-releases), see below)
a few seconds after start and shows an "Atualizar para x.y.z" button; one click downloads the
signed installer, installs it and restarts. Updates are signed with a minisign key kept outside
the repository (`~/.tauri/takeoff.key` + `.password`); its public key is in the config. Losing
that key means existing installs cannot accept new updates, so back it up.

**Releasing a version.** In `apps/takeoff`:

```bash
pnpm release 0.7.0           # bumps package.json, tauri.conf.json, Cargo.toml; commits; tags takeoff-v0.7.0
git push && git push origin takeoff-v0.7.0
```

The `takeoff-v` prefix keeps these tags apart from anything else in the monorepo. The tag
triggers `.github/workflows/takeoff-release.yml` (at the repository root), which builds on
Windows and macOS, signs the updater artifacts and publishes one GitHub Release, named `v0.7.0`
as before the move, in the public repository
[Patolord/takeoff-releases](https://github.com/Patolord/takeoff-releases) with the `.exe`, the
`.dmg`, their `.sig` files and a shared `latest.json` (one entry per platform). Installed copies
read that repository's `releases/latest/download/latest.json` (checked once at launch) and offer
the update. Secrets in this private repository: `TAURI_SIGNING_PRIVATE_KEY`,
`TAURI_SIGNING_PRIVATE_KEY_PASSWORD` and `RELEASE_TOKEN` (a GitHub token that may create
releases in takeoff-releases). To build and sign locally instead, set the two signing variables
and run `pnpm tauri:build`.

If the tag cannot be pushed from where you are (a cloud session may only push its own branch),
run the `takeoff-release` workflow by hand from the Actions tab on a commit that already carries
the bumped version: it checks the version against `tauri.conf.json`, creates the
`takeoff-vX.Y.Z` tag itself and then builds and publishes as usual.

## Quality gates

`.github/workflows/ci.yml` runs types, lint and tests for every workspace package, this one
included, through Turbo on every pull request and push to `master`.
`.github/workflows/takeoff-rust.yml` runs `cargo fmt --check` and `cargo clippy -- -D warnings`
for `src-tauri` when it changes.

```bash
pnpm check-types       # tsc
pnpm lint              # biome (this app keeps Biome; the rest of the monorepo uses ESLint)
pnpm test              # vitest: geometry, quantities, migrations, catalog, ducts, VRF, weights, pdf
pnpm inspect <pdf>     # page sizes, op counts, vector density of a PDF
pnpm bench <pdf>       # vector extraction + indexing timings
```

## Using it

| Key | Action |
| --- | --- |
| `Ctrl+O` / drop a file | Open a PDF (or a `.takeoff.json` project) |
| `V` `H` | Select / pan (space + drag or middle/right drag also pans) |
| `C` | Count: click to place a mark |
| `L` | Linear: click points, `Enter`, double-click or right-click to finish |
| `A` `R` | Area polygon (click first point to close) / area rectangle (drag) |
| `M` | Magic area: click inside an enclosed room to detect its outline |
| `Z` | Location: outline a region (floor, apartment, room) and name it; everything measured inside is grouped by it |
| `Ctrl+K` | Material catalog: search and create a named, grouped, priced item |
| `Ctrl+B` `Ctrl+Shift+B` | Fold the side panel (Itens · Locais · Orçamento) / the takeoff's files on the left (Planilha, Plantas, Documentos, Notas) |
| `Alt`+click / `Alt`+drag | Name the active item from text in the drawing / turn a legend box into items |
| Drag a handle of the selected marking | Reshape one run, area or location: drag a vertex (snapping and `Shift` apply, `Esc` cancels) or a segment's middle diamond to add one. Kit members follow; duct and VRF runs joined at a dragged end follow it (`Ctrl` pulls the end away) |
| `Alt`+click a vertex / `Delete` over it | Remove the vertex (a run keeps 2 points, an area or location 3) |
| `T` | Kit: one drawn run (or one click, for a count kit) measures every material of a preset at once |
| Select a marking or a kit group, type in **Rótulo** | Its own label on the drawing and in the report, on every member of the group (one undo step); empty brings the kit's label back |
| Items → **Marcar em** | Discipline (budget tab) of the next markings, from any item or kit: the same copper goes to AC Pesado in the garage and AC Leve in the party room. Blank: each marking follows its item's discipline. The status bar shows it while set. With more than one discipline in use, the Items list is sectioned by discipline like the budget: an item split over tabs has a line in each, with that tab's quantity |
| Select markings, type in **Disciplina** | Move them (with their kit groups) to another tab; the item's other markings stay. The reset button returns them to the item's discipline |
| `E` | Takeoff por estimativa (also the calculator at the bottom of the tool rail): service calculators generate items from assumptions, no drawing needed. A takeoff with no drawings offers it on its start screen |
| `K` | Calibrate: click two points of a known distance |
| `S` `O` / `Shift` | Toggle snapping to drawing geometry / ortho (45°) lock |
| `1`–`9` | Activate item n (the tool follows the item's kind) |
| `N` | New item of the current kind |
| `Backspace` | Undo last point / remove the vertex under the pointer / delete selection |
| `Ctrl+C` `Ctrl+V` | Copy the selected markings / paste them on the current page, centred on the cursor (any page or drawing) |
| `Ctrl+Shift+V` | Paste in place: same page coordinates (identical floors on another sheet) |
| `Ctrl+D` | Duplicate the selection beside itself on the same page |
| `Ctrl+Z` `Ctrl+Y` | Undo / redo |
| `F` `+` `-` wheel | Fit page / zoom |
| `PgUp` `PgDn` | Previous / next page |
| `Ctrl+S` `Ctrl+E` | Save project / open the Planilha page (the budget workbook in place of the drawing: which discipline tabs, sections by location or group, Resumo tab, zero-quantity items, prices; descriptions, unit prices and each tab's BDI edited in the cells); `Ctrl+E` on that page exports the .xlsx |
| `Ctrl+Shift+E` | Relatório de recortes: marked-up PDF cutouts per location, with a live preview (reopens as it was left) |

**Kits** (`T`, presets edited in "Presets de kit") create one linked measurement per material: a
split's line set draws copper, insulation and cable in one run; a count kit places equipment,
brackets and boxes with one click. The presets are the **company defaults** published with the
catalog (edited in the dashboard under App Takeoff → Kits; the bundled factory presets until the
company publishes any), with the user's own changes on top: a default edited here keeps the local
version ("modificado aqui"), a default removed here stays hidden, a kit created here is "só aqui";
"Restaurar padrão" drops a local edit. Every catalog refresh replaces the defaults and keeps the
overrides, so a kit the user never touched always follows the company's version (the model is in
`lib/overrides.ts` and `lib/kits.ts`, the shared types and factory presets in
`@rlpapp/shared/takeoff/kits`). A component carrying a purchasing code (`sku`, MAT-000123) is
that company material: the item is created from it, under its catalog name, with its price and
quote date, even after purchasing renames it; a component without a code is a custom item,
looked up by name (`kitComponentEntry` in `lib/catalog.ts`). In the items list, an icon beside
each name tells a line that follows the company catalog from the takeoff's own
(`lib/catalogLink.ts`): a blue chain is linked and up to date, an amber one is linked but renamed,
priced by hand or changed in the catalog since, a faded one is a draft, and a pen is a line with
no link (name and price typed here). The status bar shows how current the company catalog is
(`há 5 min`, `lib/catalogSync.ts`), tinted amber when it is over a day old, never arrived, the
last refresh failed or the user is signed out; a click refreshes it. The VRF bill names its materials as the catalog does
(`Tubulação de Cobre 1/4"`, `Isolamento Polipex 1/4" - 13 mm`, `Cabo PP 3x2,5 mm²`), in
the order copper, insulation, cables; prices a takeoff saved under the older names still apply
(`legacyVrfName`). The weight table, the kg/m² per duct gauge, the prices per kg
(Ctrl+K footer) and the VRF brand rules follow the same model: company defaults from the
dashboard's App Takeoff section (the supplier's and the workbook's tables until the company
publishes any), each user's changes kept on their machine. Each kit has a **Rótulo no
desenho** shown before the run's quantity (`1/4" · 3/8" · 3.00 m`; beside the symbol for a count
kit, `VE-01 · 1.200 m³/h`); the line-set presets come labelled with their liquid and gas
diameters. Only one member of a kit run is labelled, on screen and in the report. Runs remember
their kit, so editing a kit's label relabels every run already drawn (and the copy saved in the
open project, for a machine whose catalog lacks the kit); a run's own **Rótulo** (selection bar)
takes over from the kit's. The label order is duct/VRF tag · label · quantity
(`30×20 · VE-01 · 3.00 m`).

Items can be saved to the catalog (star). The catalog is the company app's (there is no bundled
catalog any more: without the company's, the user has their own saved entries and the weight
table): signed in with the company account (see below; the only way, the shared access token of
earlier versions is gone), it is fetched on start, on signing in and by "Atualizar preços" in the
Ctrl+K footer, and cached locally, so the app keeps working offline or signed out with the last
catalog received. Each line's material price shows where it came from (cloud, saved catalog, the app's
tables, typed, by weight) next to the price box. The company catalog carries a labour price per
material (`laborPrice`, set by purchasing in Compras → Materiais). An air terminal (the "Bocas
de Ar" group, or a grelha, difusor or veneziana by name) without labour gets the usual R$ 45 a
piece, and Ctrl+K marks it: the labour shows in italics and the price-source badge gets a dot,
with the reason in the tooltip.

The status bar shows the page scale; click it for the 1:N presets or calibrate by measuring.
Items carry a budget section (Equipamentos, Rede de Dutos, Bocas de Ar, ...), a material and
a labour unit price and an optional waste percentage. The budget lists equipment (fans, filter
boxes) first, then networks and lines, then the other pieces, and the air terminals always last.
The Quote tab shows the grouped sheet with Diversos / Transportes / Supervisão extras, TOTAL
GERAL and the BDI multiplier.

Two tools quantify whole networks instead of single materials. **Duto (D)** asks the section of
each run and the Dutos tab computes sheet metal, insulation, flanges, supports and labour per
"Rede de dutos" item (NBR 16401 workbook). Choosing the norma in "Parâmetros" loads that norma's
gauge limits, thicknesses and allowances from the company's table (dashboard, App Takeoff →
Parâmetros; the workbook's until the company publishes one), which the takeoff may then adjust;
the labour per kg is the company's unless the takeoff sets its own. The calculation itself (gauge tables, norma limits,
bill of materials) lives in `packages/shared/src/engenharia/ducts.ts`
(`@rlpapp/shared/engenharia/ducts`): it is the only duct calculator of the monorepo (the
dashboard's one was removed), so any change to it is a change for every app. **VRF (Y)** asks what each refrigerant run is (saída
da condensadora, trecho intermediário, ramal da evaporadora) and the capacity that sizes it;
the VRF tab derives the gas/liquid diameters from the brand's tables (`lib/vrf.ts`, editable in
"Marcas de VRF": the company's rules published with the catalog, under this machine's
overrides, like the kits), counts evaporators and Y-kits, and bills copper
(priced by weight), elbows, 13 mm insulation, cables, boxes, supports and labour per evaporator,
following the "Levantamento VRF Completo" workbook. The allowance, elbow threshold and
insulation are the takeoff's; the labour per evaporator is the company's (App Takeoff →
Parâmetros) unless the takeoff sets its own. Each system is one "Sistema VRF" item in the
budget (quantity = identical systems); the detail goes to the exported VRF workbook.

The Excel export mirrors the RLP workbook: a `Resumo` sheet, one sheet per system (an item's
"sistema" tag, defaulting to the project system), sections per location (ambiente) or per group
(toggle in the Quote tab), a `Por Local` matrix, and the original styling (Arial, navy item rows,
hair/medium borders, sub-total lines framed in medium, accounting formats, A4 landscape at 75 %).
Zero amounts and quantities print as "-", never as 0. Under each tab's TOTAL GERAL come its stats
lines and the BDI options, the tab's own first and highlighted: a ladder on most tabs, and on
Exaustão and TAE a row of BDIs with Venda (per point) and Venda Total lines under it. The
`Resumo` carries one line per tab with its BDI filled in and the amounts blank, so the estimator
copies each TOTAL GERAL over after a last check; its TOTAL and the BDI options under it compute
from what is typed. The export an outside agent asks for (`export_takeoff_xlsx`, see
"Agente de fora") links them to the tabs instead, since nobody is there to copy them.

The **Relatório de recortes** (Takeoff menu or `Ctrl+Shift+E`) is a PDF for contractors that shows
what was measured, location by location. Choose what to include (presets "Só dutos", "Só VRF",
"Tudo da disciplina atual", or any discipline, category and items), which locations, and the
paper. Each page is one region of a location: the original drawing cropped tight around the
filtered markings (kept vector, the area outside the location washed out), the markings in their
item colours with quantities and duct sections `a×b`, a scale bar for the printed zoom, and the
items measured there (measured quantities, without waste) with the duct runs by section and the
VRF runs by role and tube pair. Prices are off by default. A region too big to print legibly (below the "zoom mínimo", 0.5 by
default) is split into clusters or tiles after a key map; each marking is listed on exactly one
of those pages. An optional cover sums every location and indexes the pages.

The dialog previews the PDF itself on the right: the export's own writer runs half a second
after each change ("atualizando…") and pdf.js shows the pages as thumbnails and one large page
(wheel or `+`/`−` to zoom, drag to pan, `0` fits, `←`/`→` step through the pages). Untick
**incluir** under a thumbnail to leave that page out: page numbers, the cover's index, the key
maps' "pág. n" and "também em" are renumbered, the cover keeps its totals and notes the omitted
pages, and the summary reads "X de Y páginas". **Ver na planta** (or a double click on the large
page) closes the dialog and shows that cutout on its drawing, zoomed to it with its region
selected; "Voltar ao relatório" over the viewer, `Ctrl+Shift+E` or the menu bring the dialog
back with its settings, omitted pages and page in view. Code: `src/lib/report/` (`plan.ts`
decides, `pages.ts` keys and omits pages, `write.ts` draws with pdf-lib; Liberation Sans, OFL,
in `public/fonts/`), `src/lib/reportPreview.ts` and `components/ReportPreview.tsx`.

## Conta da empresa (login)

**Entrar** in the top bar connects this computer to the user's own account on the company app
(app.rlpeng.com.br, Clerk), so the catalog and the material proposals go out *as that person*,
with their permissions:

1. the app opens a one-shot listener on `127.0.0.1:<random port>` (Rust, `src-tauri/src/auth.rs`),
   generates a `state` and a PKCE pair (S256, `src/lib/account/pkce.ts`) and opens the system
   browser at `<web>/takeoff/conectar?port&state&challenge&device`;
2. the page (signed in to the dashboard; it asks to sign in first otherwise) shows "Conectar o
   RLP Takeoff (<computer>) à sua conta?"; on **Conectar** the backend stores a one-time code
   (hash only, 2 min, bound to the user and the challenge) and the browser goes back to
   `http://127.0.0.1:<port>/callback?code=…&state=…`;
3. the app exchanges `{code, verifier}` at `POST <deployment>.convex.site/takeoff/auth/exchange`
   for a **device token** (an agent token, `rlp_…`, named "Takeoff · <computer>" and marked "App
   desktop" in Minha conta › Agentes, where it can be revoked) and a first JWT;
4. the device token goes to the OS credential store (Windows Credential Manager / macOS
   Keychain, `src-tauri/src/keychain.rs`), never to the catalog file or localStorage. The JWT
   (about 1 h) lives in memory and is renewed a few minutes before it expires at
   `POST /api/v1/auth/token` (`src/lib/account/tokens.ts`, `session.ts`).

Signed in, the catalog comes from `takeoffCatalog.current` and proposals go to
`takeoffMaterials.proposeAsUser` through a typed Convex client (`src/lib/account/convex.ts`,
`api.*` and types from `@rlpapp/backend`); the server records the user as the requester.
Proposals still wait in the local outbox when offline. **Sair** revokes the device token on the
server (when reachable) and deletes it from the keychain; if the keychain refuses, the app says
so instead of claiming a clean sign-out. Closing the sign-in (×) at any step keeps nothing (a
token already issued to that attempt is revoked). Each installation has a random id
(`installation-id` in the app data folder, `src-tauri/src/installation.rs`): signing in again
replaces only that installation's previous token, so two computers with the same name never
revoke each other. A token revoked in the dashboard signs the app out on its next call.
The app does not need to stay online: signed in once, it renews its access whenever it reaches
the server and otherwise works from the cached catalog. Signed out, the cached catalog stays in
use, nothing new is fetched and proposals wait in the outbox until the user signs in again. (The
shared catalog token of earlier versions is no longer accepted by the server; a token left in an
old catalog file is dropped on load.)

Proposals of unlinked lines now carry the family, variant and dimensions parsed from the line's
name (`src/lib/proposalMaterial.ts`: `Tubo de cobre 1/2"` → family "Tubo de cobre", variant
`1/2"`, Ø 12.7 mm; `Grelha 400x200` → 400 × 200 mm), so purchasing matches them to the existing
material instead of creating one family per size.

Addresses default to production (`https://rosy-crow-250.convex.cloud`, web
`https://app.rlpeng.com.br`). A dev build sets `VITE_TAKEOFF_CONVEX_URL` (deployment
`.convex.cloud` URL) and
`VITE_TAKEOFF_WEB_URL` (e.g. `http://localhost:3001` for `pnpm dev:web`). The deployment needs
`API_JWT_PRIVATE_KEY` (the same key as the `/api/v1` gateway); without it the exchange answers 503.
Signing in only works in the native window (`pnpm dev:takeoff`), not in the browser-only dev mode.

## Orçamento → app da empresa

A budget goes to the company app in one of two ways; both are explicit, occasional actions, never
an automatic sync. **As a proposal, before it has an obra** (the default): it shows in Orçamentos ›
Propostas, where **Cliente aprovou** creates the obra, the contract, the cost per discipline and
the shopping list. **Straight to an obra that already exists**, once the client **approved** it:
purchasing (Compras) is told and works on it. **Enviar orçamento ao app…** sits in the **Takeoff**
menu and in the account menu (it reads "Atualizar orçamento no app…" once sent to an obra). The
dialog needs the company account (offers **Entrar**) and a takeoff saved in a file, lists the obras
from `takeoffs.desktopPublishOptions`, shows the proposal number, client, tabs, lines and totals,
and, for an obra, asks the user to confirm the client approved it before calling
`takeoffs.publishFromDesktop`. The result lists new, updated and removed lines, the lines
purchasing had already worked on (kept as they are in the app) and a link to the
proposal (`<web>/orcamentos/propostas/<takeoffId>`) or to the obra's Orçamento page
(`<web>/engenharia/obras/<slug>/orcamento`). Refusals show the backend's reason
(`ConvexError` codes `INVALID_BUDGET`, `UNSUPPORTED_CURRENCY`, `PROJECT_NOT_FOUND`; a missing
engineering permission comes back as `canPublish: false`). Code: `src/lib/account/publish.ts`
(flow, error messages), `src/lib/appLink.ts` (identity rules, links) and
`components/SendBudgetDialog.tsx`.

A send can be undone: once the takeoff is linked, the same dialog offers **Remover do app…**,
which (after a native confirmation) calls `takeoffs.removeFromDesktop` to delete the budget and
its lines from the app and takes `sentToApp` out of the file (the `id` stays; the next send
creates a new budget). The app refuses with `BUDGET_IN_USE` once purchasing has worked on the
budget (a quoted or purchased line, a quote on the takeoff, a line added in the app) or the client
approved it in the app: that removal
is settled with purchasing in the app. Engineering can also remove a desktop budget from the
dashboard (`takeoffs.remove`, same rule); the file keeps its `sentToApp` until the dialog here
finds the budget gone (`BUDGET_NOT_FOUND`) and drops the stale link, and a new send creates a new
budget.

The project file carries the link: `id` (random, the budget's `externalId` in the app, written on
the first save; files from older versions get one then) and `sentToApp` (obra, when, by whom),
saved right after a successful send to an obra; a proposal is found again by its `id`. Sending again updates the same budget, in the same obra by
default. Undo never undoes the link. **Salvar como…** of a takeoff already sent asks whether the
copy is the same approved budget (keeps the link) or another one (new id, unlinked); an unsent
copy and the conflict copy ("Salvar como cópia") always get a new id, so two files never
overwrite each other's budget in the app.

## Agente de IA

RLP Takeoff includes a **built-in AI agent** (Claude, paid by the company's Anthropic API account
through Convex) that can do the first pass of a takeoff directly from the side panel: read the
drawings, calibrate scales, mark locations, counts and runs. The user then reviews. Everything
the agent creates is a **suggestion**: tagged "IA" on the drawing (outlines and runs are dashed
too; a count keeps its symbol), counted in the quantities, and waiting in the review bar over the
drawing to be accepted, corrected (moving or reshaping a suggestion accepts it as corrected) or
discarded. The agent cannot change what a person drew, set prices, save the file or send the
budget.

**Using the built-in agent.** Sign in with the company account (**Entrar** in the top bar) with
the `takeoff.agente` permission, then open the **Agente de IA** panel from the sparkles button on
the tool rail. The agent loop runs inside the app (`src/lib/agent/llm/` on Vercel AI SDK v7) over
the same local tools (`AGENT_TOOLS`), encodes page crops as WebP (with PNG fallback), keeps a
rolling image window that trims old page images a batch at a time and puts prompt-cache points
on the conversation (`llm/promptCache.ts`), so each turn reads the history from Anthropic's cache
instead of paying for it again, saves the text transcript
locally per takeoff (outside `.takeoff.json`, never embedding images), and routes model calls
through the company's Convex streaming proxy (`POST /takeoff/agent/messages`). Model, reasoning
effort, global kill switch, company/user monthly USD budgets, prompt version and extra company
instructions are configured in the dashboard under **App Takeoff → IA** (`/takeoff/ia`), which
also tracks monthly spend, per-user usage and human review acceptance rates. Under **Por fase da
passada** each phase of the pass (below) can have its own model, effort and turn limit; what a
phase does not set is the company's value, and the chat outside a pass always uses the company's.
The editor has no logic for this: `takeoffAgent.startRun` receives the phase, answers with the
values to use, and the proxy sends every turn of that run to the model the run started with, which
is also the one the ledger prices (`resolveTakeoffAgentRunSettings` in
`@rlpapp/shared/takeoff/agentPhaseSettings`).

**Advanced: local MCP server.** Menu "⋯" → **Agente de IA…** → **MCP externo** → *Ligar o agente*
keeps the local MCP endpoint (`http://127.0.0.1:47800/mcp`) available for external clients
(Claude Code, Claude Desktop, eval tooling) on the same computer. The listener
(`src-tauri/src/agent.rs`) binds the loopback interface only, requires a bearer token kept in the
OS credential store, and refuses requests carrying an `Origin` header or a non-loopback `Host`.
Turning the agent off or renewing the token retires the listener immediately. Rust only guards the
door and moves bytes: the protocol and the tools are in the frontend (`src/lib/agent/`).

**How the agent sees and points.** Drawings arrive exploded, mis-layered, with text as outlines
or scanned, so nothing depends on PDF structure: the tools work on the rendered page.
`view_page` returns a picture of a page or region with a coordinate grid labelled in page
points, so a position read off the picture is already the coordinate the other tools take;
`create_location` with a point traces the room from the drawn walls (the magic-area fill) and
refuses a space that does not close, asking for a polygon instead; `find_similar` finds every
instance of a boxed symbol by image comparison. `read_text` is offered as a hint only. The scale
in a title block is treated as a claim: `measure` checks it against a written dimension.

| Tool | What it does |
| --- | --- |
| `get_memory`, `propose_memory` | Read the company's conventions; propose a new one (waits for approval) |
| `get_workflow`, `update_inventory`, `write_handoff`, `request_plan_approval`, `finish_check` | The pass as a workflow (below): its phase and saved inventory; write down what the sheets ask for and where each entry was read; close a phase with a note for the next; put the plan to the user before marking quantities; close the check, and the pass, with the report and a reason for each gap left open |
| `get_takeoff`, `list_markings` | The takeoff as it stands: drawings, page sizes and scales, items, locations, markings |
| `view_page`, `read_text` | Picture of a page or region with the grid; selectable text with positions |
| `detect_room`, `find_similar`, `measure` | Room outline at a point (`ignore_hatch`: hairlines such as ceiling hatch, text and axes are not walls); symbol matches; a length or area in real units |
| `search_catalog`, `list_kits` | Company catalog (exact matches, then materials sharing some words) and kit presets, each with the company's "quando usar" (`when_to_use`) |
| `review_takeoff` | What a first pass usually misses: the agent's inventory of schedules and callouts (`expected`) against its marks, parts of a page never seen at a readable zoom, equipment with no run of its own system near it, markings outside every location, off-catalog lines with similar catalog materials, lines on no discipline, lengths on unscaled pages. Each gap has a `key` that stays the same while it stands |
| `set_scale` | 1:N or calibration on two points |
| `create_item`, `create_location`, `add_markings`, `add_kit_run` | Budget lines, locations, counts / runs / areas, kit runs: all as suggestions |
| `remove_suggestions` | Take back its own pending suggestions |

`create_item` refuses a line with no discipline tab when the takeoff has no system of its own
(each system on the drawing is its own tab), and an off-catalog line while the catalog has
similar materials until the agent says why none of them fits (`why_not_catalog`, kept on the
line): for materials the brand on a drawing is usually a reference, while equipment follows its
schedule. A catalog material that prices a whole system ("conjunto", "sistema") needs
`package_ok`, so a schedule's units are not swapped for another maker's package. The
working method handed to the agent on connect is `src/lib/agent/instructions.ts`. Not in this
version: duct and VRF runs (the specialty tools), tracing a line along the drawing's vectors, OCR.

**The pass as a workflow.** A full pass is tracked by the app, not only described to the model
(`src/lib/agent/workflow.ts`, state in `Project.aiWorkflow`, saved with the takeoff). The phase is
derived from what exists, never set by the model: *Leitura* until an inventory entry is tied to
a budget line, *Plano* until the plan is approved, *Marcação* while the inventory has gaps,
then *Conferência*. The agent writes the inventory down as it reads (`update_inventory`: one entry
per schedule row and callout), so it survives a compacted conversation, a new chat and a reopened
file, and `review_takeoff` checks that saved inventory. One gate is enforced in code: once a pass
has started, `add_markings`, `add_kit_run`, `add_duct_runs` and `add_vrf_runs` are refused until
the plan is approved. `request_plan_approval` only takes a plan the earlier phases prepared (an
inventory, a scaled page, locations, lines or kits, every entry tied to a line that exists
(`item_id`), to a kit (`kit_id`: a kit's lines are only created when its run is marked) or
carrying a note). By default the app approves it at once (`checkpoint.auto`) and the pass goes
on to the marking without stopping: the user follows it in the panel and can stop it. Whoever
starts the pass can tick **Aprovar o plano antes da marcação** (`aiWorkflow.reviewPlan`): then
the plan is shown in the panel and waits. The card (`components/AgentPlanCard.tsx`) shows
what the plan settled, read from the takeoff and not from the model's text (`planOverview.ts`):
the scale of each page, the locations, the disciplines and every inventory entry with what it
is tied to and the written quantity, the entries nothing accounts for first and marked; the
agent's summary stays above it. The user clicks **Aprovar plano** or **Pedir ajustes**, which
takes a short text, reopens the plan with nothing recorded as approved (`requestPlanRevision`,
the text kept in `aiWorkflow.planRevision`) and runs the planning phase again with that text
quoted in its opening message and returned by `get_workflow` (`plan_revision`), until a new
plan is put up. **Pedir ajustes** is for the built-in agent's plan; an external agent's plan is
corrected by answering that agent. The plan is the
inventory the user saw: changing it while the answer is awaited, or adding an entry or tying one
to another line after the approval, reopens the plan; a quantity or note corrected while marking
does not. A plan the app approved by itself is never reopened: a new entry found while marking
is the agent's to tie to a line and mark. Approving continues the built-in agent only when the plan is its own: an external
agent (MCP) reads the approval in `get_workflow`, so the two never mark side by side. A line the
inventory counts on with nothing drawn on it (a run has no written count to compare) keeps the
pass in *Marcação* until it is measured or the entry gets a note. A small request
(move a marking, add three grilles) starts no pass and meets no gate. What the user types in
**Orientações para a IA** when starting the pass (`aiWorkflow.brief`) is quoted in the opening
message of every phase and returned by `get_workflow` (`user_brief`). The takeoff is a folder:
the **Arquivos** panel on the left (`components/FilesPanel.tsx`, `Ctrl+Shift+B` folds it) lists
the Planilha, the **Plantas** (click to show, drag to reorder, filter when there are many), the
**Documentos** and the **Notas**, and the new-takeoff dialog builds the same folder (a PDF goes to
Plantas unless its name says memorial, especificação, escopo...; it can be moved; files can be
dropped there or on the window). Documents (`Project.documents`, `lib/projectDocuments.ts`) are
the memorial descritivo, specification, equipment list or scope, as PDF, XLSX, CSV or TXT,
uploaded with the takeoff on the web, with a kind and an optional note; notes are text the user
writes in the app (`kind: "nota"`, the text on the document). Every phase is told the documents
exist and is quoted the notes, `get_takeoff` lists them, and `read_document` searches them or
reads their pages (`lib/documentRead.ts` gets the text out); the reading phase reads them before
the sheets, for scope and specification, while quantities still come from the drawings. A
scanned document has no text for it. A budget line the agent
created (`Item.byAgent`: `create_item`, a duct network, a VRF system) is its own to correct:
`update_item` changes it at once, and so does `update_system` on a tab holding only its lines
and markings; a person's line still gets a proposal for the review. The panel shows the phases
and the inventory count while a pass is under way, and **Encerrar passada** closes it: the
phases and the inventory leave the takeoff, the markings stay. While a plan waits for approval
the review of suggestions does not open over it.

**The check is an audit with a closing.** *Conferência* is not the same model looking again at
its own work. Its prompt frames a second engineer auditing a first pass someone else made: the
handoff notes and the marks are claims, the drawing settles them; it samples what was marked
against the sheet and fixes what is wrong with the marking tools plus `update_item`,
`update_location`, `update_system`, `set_scale`, `set_duct_settings` and `set_vrf_settings`.
The phase, and the pass, end with `finish_check` (`src/lib/agent/finishCheck.ts`), which runs
the same review as `review_takeoff` and takes the closing only when every gap is gone or
justified: `justifications` is a list of `{ gap, reason }`, the gap by its key in the review, the
reason in Portuguese for the estimator. It is refused, listing what is still open, when a gap
is neither fixed nor justified, when a justification names a gap the review does not list, and
when it justifies what has to be fixed. Which is which is in `closing.ts`: a reason can settle
equipment with no run near it, an off-catalog line, lines on no discipline and markings outside
the locations (whether each is a defect depends on the drawing or on a choice the estimator can
check); a part of a page never read, anything about the inventory and a length on an unscaled
page have to be fixed (the reading or the numbers are incomplete whatever the reason, and an
inventory entry already has its own recorded way out, its note). The closing is saved on the
takeoff (`aiWorkflow.finishedAt` and `aiWorkflow.closing`: the report and the justified gaps),
a change of scope afterwards drops it and reopens the pass, and the review of suggestions shows
**Pendências justificadas pelo agente** with each reason, for as long as the gap stands. An
agent walking the pass by itself, in the chat or over MCP, ends it the same way.

**The pass as a workflow that code runs.** **Fazer o levantamento completo** in the panel starts
a pass that code runs, not the model (`src/lib/agent/pass/`). The workflow as plain data, the
four phases in order, the tools each is offered and how many runs it gets, is
`@rlpapp/shared/takeoff/agentPass` (`phases.ts` gives it the editor's names). `runner.ts` is the
editor's side: it works out which phase the takeoff calls for and what it still lacks
(`passStep` in `workflow.ts`), asks the driver what to do, runs the phase it is told to as one
bounded conversation and reports how it ended.

On the web the driver is the backend (`serverDriver.ts`): the pass is a durable Convex workflow
(`takeoffAgentPass` in the backend, on the `@convex-dev/workflow` component) that owns the
sequence. The editor is the only one that can see the drawing and the takeoff, so it sends
where the takeoff stands; the workflow decides the next step, counts the runs of each phase and
leaves the instruction on the pass (`takeoffAgentPasses`); the editor runs the phase and sends
how it ended; the answer to the plan is an event the workflow waits for. An approval is
recorded with who approved and what the plan held (its summary and the counts of locations,
disciplines and inventory entries, sent by the editor); a request for adjustments records no
approval, keeps the same pass, counts the plans sent back and gives the planning phase its
runs again (each of the first three requests also adds the planning's runs to the pass's total,
`takeoffPassMaxRuns`, so they do not come out of the marking and the check; past those, the
total is what stops a plan sent back for ever). A plan reopened some
other way (the inventory changed in the chat) still ends that pass and starts another. Each run of a phase is a `takeoffAgentRuns` filed under the pass with its phase, so
App Takeoff → IA shows cost and turns per phase, and a reloaded page goes on with the pass
under way. The editor does not ask for the instruction again and again: the dashboard hands it
a subscription to the pass from its reactive Convex client (`watchAgentPass` in `WebHostConfig`,
implemented in `apps/web/src/components/takeoff/agent-pass-watch.ts`), and the driver waits on
it (`pass/watch.ts`), so the instruction comes the moment the workflow writes it. Stop, the
45 s limit and a pass that ended elsewhere end the wait as before; if the subscription stays
silent for 5 s, or fails, the pass is read over HTTP, and a host that gives no subscription
(standalone dev mode, the tests) keeps the driver reading the pass at short intervals.

A second tab knows about the pass (`pass/elsewhere.ts`, `components/AgentPassElsewhere.tsx`).
The panel follows the pass under way for the open takeoff (`watchActiveAgentPass`) and, when it
is not this tab's, says so in one line. While that pass is `running` and showed a sign of life
in the last 5 minutes (`lastActivityAt` on the pass: an event of the pass or a model call of
its phase run), **Fazer o levantamento completo** and **Continuar passada** are not offered and
the store refuses to start a driver on top of it. After 5 minutes with nothing the pass counts
as abandoned (a tab that was closed) and this tab may take it over. Two cases are never held: a
pass that waits for the plan's approval, and a pass this same tab drove before a reload (kept
in the tab's `sessionStorage`), so reloading goes on at once. Known limits: the passes are per
user, so a colleague's pass on the same takeoff is not seen; a duplicated tab inherits the
session storage and is taken for the tab that drove the pass; and the 5 minutes are measured
with the computer's clock against the backend's. With no backend pass (the desktop app, the
tests) the same rule, `decideTakeoffPassStep`, runs in the editor (`localPassDriver`). A
phase gets its own system prompt (the principles and only its steps of the method,
`buildPhaseSystemPrompt`), only its tools (reading cannot draw; nothing before the approval can
mark a quantity) and a fresh context: what crosses from one phase to the next is the takeoff,
the saved inventory and the handoff notes (`write_handoff`), never the chat. What ends a phase is
checked in code: reading, by a handoff that is only accepted once every page of every drawing
was seen at a readable zoom (a page outside the takeoff is left out with a reason); planning, by
the plan put to the user; marking, by an inventory with no gap; checking, by `finish_check`
accepted (the runner infers nothing from the tools a run called). When the user chose to approve the plan, the pass stops at it and goes on when it is given; it stops as
stuck when a phase used its runs without getting done, with what is missing and **Continuar
passada** to try again. The chat stays for corrections and small requests, which run as before
with the whole method and every tool.

**The marking runs one discipline per conversation.** One conversation marking every discipline
and every room of a real job fills its context, and when it did not get done the whole marking
ran again. So after the plan is approved the marking is a queue of **units**
(`src/lib/agent/markingUnits.ts`), each its own conversation with a clean context:

- one unit per discipline of the budget, with the inventory entries tied to a line of that
  discipline (the line's own, else the takeoff's), in the order the budget orders its tabs;
- **Kits**, with the entries quantified by a kit: a kit's lines, and so its disciplines, only
  exist once a run of it is marked, so before the marking a kit has no discipline to go under;
- **Sem disciplina**, with what is tied to nothing that has one (a line on no discipline, a line
  that was deleted, an entry with neither line, kit nor note).

An entry that is only a note is in no unit, and a discipline whose entries ask for no marking
(every one explained by a note, or typed by hand) has no unit. The units are derived from the
takeoff on every step, as the phase is, and nothing about them is stored: a unit is done when
`inventoryGaps` (`scope.ts`, the one rule) finds no gap in its entries, and an inventory that
changes during the marking changes the units with it. A takeoff of one discipline has one unit,
and marks in one conversation as before.

`passStep` names the first unit not done and lists only what that unit lacks; the decision
(`decideTakeoffPassStep`) carries the unit, and the runs of the marking are counted **per unit**:
each unit has the phase's `maxAttempts` (4) of its own, so a discipline that does not get done is
run again by itself, the units already done are not run again, and a unit that uses its runs up
stops the pass as stuck naming it ("A marcação de Infra AC não terminou..."). A unit the check
sends back to the marking goes on from the runs it already used. The total of runs of a pass
grows with the units, `takeoffPassMaxRuns(units) = 10 + (units − 1) × 4` for the units the
marking ran (the one about to run included), up to `TAKEOFF_PASS_MAX_UNITS` (12) units, so each
unit brings to the total exactly the runs it may use itself. The kickoff of a marking run names
the unit and lists its entries still open, each with its line or kit (`unitKickoff`), and
nothing of the other units; the phase's system prompt, the same for every unit, says to mark
that unit only and leave the others alone, and `get_workflow` returns `marking_units` (each unit
with how many entries are covered and the ids of the open ones). The backend's workflow counts
the same way and records the unit's name on each run (`passUnit`), so App Takeoff → IA shows
"Fase: Marcação · Exaustão". Under the phases, the panel shows the units in a line
(`components/AgentMarkingUnits.tsx`): done with a tick, under way with entries covered over
entries, not started by name alone, as in "Exaustão ✓ · Infra AC 2/4 · Kits".

After a reload between two units the same pass goes on, with the runs of each unit kept. A
reload in the middle of a unit's run closes that run as interrupted and starts a new pass, as in
any phase: the units already done are done on the takeoff and are not run again, and the unit
that was under way runs as the first run of it in the new pass. A pass started before the units
existed has only its per-phase count: its units start from their first run, and the total it
already used still bounds it.

**The reading can run on the server (web only, off by default).** With **Leitura das plantas no
servidor** turned on in App Takeoff → IA, a pass that starts on the web hands its reading to the
backend instead of opening the reading conversation (`pass/serverReading.ts`,
`takeoffAgentReading` in the backend). The editor renders every page of every drawing as
pictures that cover it whole at the zoom the agent reads at (the same render as `view_page`, in
regions of at most 710 points drawn 1072 pixels wide, so at least 1.5 pixels per point: an A1
sheet is 12 pictures; `pass/readingPages.ts`), sends them once with the page's text
(`pass/pageUpload.ts`; the panel shows "Enviando as plantas para leitura: 3 de 12"), and the
pass's workflow reads the pages in parallel, one model call per page. What comes back is merged
with no model in it and applied in one undo step (`pass/serverReadingApply.ts`): the inventory
entries with where each was read, the pages read marked in the view log, and the reading's
note. When every page was read the note closes the reading and the pass goes straight to the
plan; when something is left (a page the model failed on, more entries than the inventory
holds, nothing found) the reading conversation runs in the browser for the rest, told what the
server already read and what it noted. The reading in the browser is what every failure falls
back to, with one line in the panel and the status bar saying why: more than 40 pages, a page
over 24 pictures, a PDF that does not open, an upload that failed, the agent turned off or a
budget reached. Stop interrupts the upload and the wait. The server is tried once per pass on a
takeoff (`aiWorkflow.serverReading`), and only for a reading that has not begun, so **Continuar
passada** never sends the sheets a second time. Each page call is a `takeoffAgentCalls` of a
reading run, so it shows and counts in App Takeoff → IA like any other. The pictures are deleted
from the backend when the reading ends and when the pass ends, whatever way it ends. The desktop
app, standalone dev mode and the eval never ask for it.

**What the agent read is saved with the pass.** `view_page` records each picture sharp enough to
read (`src/lib/agent/viewLog.ts`), and the pass keeps, per drawing page, the cells of the page
seen that way (`Project.aiWorkflow.viewed`, one bit per 150-point cell in base64, tens of bytes
per sheet; `viewedCells.ts`). The log reads them from the takeoff open now, so a reloaded page or
a takeoff reopened the next day goes on with the reading where it stopped (while the reading is
open `get_workflow` lists what is left in `unread`, so the conversation that resumes reads only
that), `review_takeoff` still knows which pages were read, an undo goes back to what was read by then, and another
takeoff opened in its place shows its own. Pictures are not written one by one: they ride on the
undo step of the next pass tool (`update_inventory`, `write_handoff`, `request_plan_approval`),
and whatever is left at the end of a turn is written then with no undo step, before the web
workspace is saved. With no pass under way they stay in memory and join the pass that starts.
The saved cells carry what they depend on: the PDF behind the drawing (its path and, after a
revision, when it was replaced) and the page's grid. A drawing removed, pointed at another file
or replaced by a revision loses its pages in that same edit, and a page of another size counts
as not read. The reading belongs to the pass: **Encerrar passada** and `restart` drop it with the
inventory, since a new pass has to read the sheets again to rebuild it. An external agent (MCP)
only saves through the pass tools: what it saw after its last one is lost on a reload.

**Where each inventory entry was read.** `update_inventory` takes an `origin` per entry (the
drawing, the page and optionally the region in page points, as `view_page` reports them),
checked against the takeoff's drawings and the PDF's pages, and `get_workflow` hands it back.
It is not part of what the user approves: changing it never reopens the plan.
`showInventoryOrigin` (`src/components/AiInventoryFocus.ts`) opens that drawing and page and
frames the region with the review's navigation, and `AiInventoryOriginButton` is the "Ver na
planta" button for a list of entries.

**Memory.** The model learns nothing between takeoffs; "memory" is data kept and handed back
(`src/lib/agent/memory.ts`). It is **the company's**: the backend stores it (table
`takeoffAgentMemory`, functions `takeoffAgentMemory.list / add / approve / remove`, for whoever
has the App Takeoff access) and every user of the app reads and teaches the same memory, as the
signed-in account. Three kinds, each for every takeoff or for one client or designer: *anotação*
(a convention in free text), *termo* (a text found on drawings and the item it stands for) and
*símbolo* (a crop of a drawing as a visual example: select a count mark and use **Lembrar
símbolo**). They are edited in **Agente de IA… → Memória**, which shows who taught each one; what
an agent proposes stays a proposal until a person approves it there, for everyone. The agent
fetches the memory when it starts a takeoff; the last copy received is cached on the machine
(`agent-memory.json` in the app data folder), so offline or signed out the agent still reads it,
but changing it needs the account. The kinds, the size limits (400 entries, 100 symbols) and the
validation are shared by the app and the backend in `@rlpapp/shared/takeoff/agentMemory`. Takeoff
Web uses the company's memory the same way, with the browser's storage as the cached copy. Only
in standalone browser dev mode, where there is no account, the memory is local to the browser.

**Learning from the review.** A review used to leave three counters behind: an accepted
suggestion becomes a normal marking and a discarded one is deleted. What the person decides is
now kept on the takeoff as it happens (`Project.aiReviewLog`, `src/lib/agent/reviewLog.ts`):
accepted, corrected or discarded, about which line, kit, duct or VRF run, location outline or
proposal, in which discipline, location and page, and for a correction what changed (the line
swapped and for which, the quantity, the geometry, the location or the discipline). The store's
`commit` writes it by comparing the takeoff before and after each edit, so the review panel, the
canvas and the Delete key are all seen and the record shares the undo step of the edit that made
it; the agent's own edits (`commit` with `byAgent`) and markings that leave with a removed
drawing are not decisions. It holds names, not ids or geometry; identical decisions are one
entry with a count, and the log is capped at 120 entries (what was learned from leaves first).

When nothing is left pending and the person corrected or discarded at least two suggestions not
learned from yet, the spot where the review bar was offers **Aprender com esta revisão**
(`components/AiReviewLessons.tsx`, `store/agentLessons.ts`). It starts a short run that is not a
phase of the pass but a task of its own (`src/lib/agent/task.ts`, `reviewLessons.ts`), through
the same `sendAgentMessage` the chat and the phases use: its own system prompt
(`buildReviewLessonsSystemPrompt`), a fresh context, the digest of the decisions as the user
message (`reviewDigest`: grouped, counted, the most frequent first) and four tools only,
`get_memory`, `propose_memory`, `get_takeoff` and `list_kits`. It cannot look at the drawing: a
discarded marking is gone and a lesson read off one sheet is a note about one job. It is asked
for at most five lessons general enough for the next job, none when the review shows no
pattern, and never one that contradicts the memory without saying which rule it revises; the
cap is also enforced where the proposals are stored. The run is filed on the backend's ledger
with `purpose: "review_lessons"` (App Takeoff → IA shows it as **Lições da revisão**) and takes
the company's model and limits, not a phase's.

Each lesson is a proposal in the company's memory and shows up right there with **Aprovar** and
discard, which call `takeoffAgentMemory.approve / remove` as the signed-in user; an account the
backend refuses for lack of access sees the lesson as **Enviada para aprovação**, and whatever
is not decided stays under **Agente de IA… → Memória** as any proposal. When the run ends the
decisions it read are marked as learned from (`learned` on each entry, written with no undo
step and kept across undo), so the offer does not come back for them; **Dispensar** marks them
without a run. The run is never chained to the pass: a review often ends days later. A company
that wants it by itself turns on **Aprender com a revisão automaticamente** in App Takeoff → IA
(`autoReviewLessons`, off by default, read from the agent status the editor already fetches):
the editor then starts the run when a person's edit completes a review, never on opening a
takeoff reviewed earlier.

**Browser dev mode.** `pnpm -F takeoff dev` exposes the same endpoint at
`http://localhost:1420/mcp` through the Vite dev server (`scripts/vite-agent-bridge.ts`), so the
tools can be driven without building the native window. There is no token there: it answers
only a client on the same machine, never a browser, and only while exactly one tab has the app
open (with two it refuses, rather than run a call in both).

### Agente de fora

An agent that is not in the app (Grok or another, with a company token) works on a Takeoff Web
project through the backend: `submit_takeoff_quantities`, `get_takeoff_budget` and
`export_takeoff_xlsx` on the MCP server, or the same functions over `/api/v1` (see the repository's
README and docs/API.md). It sends points on the page and the app measures them; its marks are the
same `ai: "suggested"` ones the built-in agent makes and go through the same review. What it could
not settle comes as **Perguntas do agente** in the review panel, and the answers go back to it with
the budget. The math is in `packages/takeoff-core` (`agentSubmission.ts`, `budgetReport.ts`),
together with the project types, the quantities and the workbook writer this app re-exports from
`src/lib`. Not covered yet: rectangular duct networks and VRF systems, which need their runs' specs.

### Avaliação (quanto o agente acerta e quanto custa)

`src/lib/eval/` scores a takeoff made by the agent (the candidate) against the one a person closed
for the same PDFs (the reference), and can also run the agent itself in browser dev mode
(`pnpm -F takeoff dev`) to measure accuracy **and USD cost per takeoff, phase by phase**:

```bash
pnpm -F takeoff eval <referencia.takeoff.json> <candidato.takeoff.json> [--metrics custo.json] [--diff diferencas.takeoff.json]
pnpm -F takeoff eval --set <casos.json>      # a set of cases, accuracy & cost totals overall, per tag and per phase
ANTHROPIC_API_KEY=... pnpm -F takeoff eval --run <referencia.takeoff.json> \
  --model claude-opus-5-5 --effort high \
  --save candidato.takeoff.json --save-metrics custo.json --diff diferencas.takeoff.json \
  --save-transcript transcricao.md --json resultado.json
```

With `--run`, open the case's PDF in a single browser-dev tab, with the company catalog and
`plan=auto` (dev only: it approves the plan checkpoint of the pass by itself, since no one is
there to click):

```
http://localhost:1420/?pdf=<absolute path of the PDF>&plan=auto&catalog=<absolute path of catalog.json>
```

The runner then **runs the pass as the app runs it** (`lib/agent/pass/runner.ts` `runPass` with
the local driver, as `store/agentPass.ts` `runAgentPass` does): reading, planning, marking and checking, each
run of a phase a fresh conversation with that phase's system prompt, only its tools and the
kickoff the app sends; a phase that does not get done runs again, up to its limit; the marking
runs one unit (one discipline) per conversation, as in the app, and a unit that does not get done
runs again by itself; the plan is approved by the tab. The tools run in the tab over `/mcp`, and the takeoff is read back from
`/__eval/project` after every run of a phase. A pass started with the plan to approve (`aiWorkflow.reviewPlan`)
stops at the approval without `&plan=auto`, and the report says so. Reload the tab before each run: a pass goes on from where the takeoff
stands (editing the app's code also reloads the tab and empties the takeoff in it; the file
`--save` wrote is how to get it back).

The report then has, besides the comparison and the totals, a table **per phase**:

- **cost**: for every run of a phase, the turns, the tokens by kind (input, output, cache read,
  cache written), the estimated USD cost, the wall time, the tool calls and how many came back as
  an error, and whether the run ended by itself or was cut (turn limit, output-token limit, no
  final text, a failed model call); summed per phase over its runs, and for the pass. A run of
  the marking is listed with its unit ("Marcação · Exaustão") and the run number of that unit;
  the marking's total is the sum over its units;
- **quality**, each phase on its own job, from the takeoff as that phase left it
  (`lib/eval/phaseQuality.ts`): for the reading, the share of the pages read in full at a
  readable zoom, the number of inventory entries, and how many of the reference's lines with a
  quantity an entry of it ended up tied to (by its line or its kit, once the plan ties them); for
  the plan, the pages with the right scale, the locations matched by overlap, the reference's
  lines (or the kits that make them) that exist before anything is marked, and the lines created
  off the catalog; for the marking, counts and lengths, precision and recall; for the checking,
  the gaps `review_takeoff` still lists at the end and how the accuracy moved while it ran. A
  number with nothing to judge in the reference (no location, no length, nothing priced) prints
  as "—", not as zero.

`--json` and `--save-metrics` carry all of it under `metrics.pass` (every run, the totals per
phase, the quality), and a set whose cases' `metrics` files have that block gets a "Por fase da
passada" table: each phase summed over the cases, with the cost and the runs per case. That is
the baseline to judge a change by: a cheaper model in one phase, a new step in the method.
`--phase-model reading=claude-haiku-5-5,marking=claude-sonnet-5-5` and
`--phase-effort reading=low` run some phases on another model or effort (the rest use `--model`
and `--effort`), so the same sheets can be compared phase by phase. `--save-transcript` writes
what the agent said and called on each turn, the phases one after another, each run under its
heading, to read why a run went the way it did; `--save-phases <dir>` keeps the takeoff as each
run of a phase left it, to open in the app. `--max-turns` (default 60) is per run of a phase: a
run that reaches it is counted as unfinished and the phase runs again, and a phase that uses up
its runs ends the pass as stuck, an unfinished takeoff rather than a bad one.

`--single` runs the agent the old way instead, one long conversation with the whole method and
every tool (`--prompt` replaces its opening message), with the totals only: kept to compare the
two. There a large sheet needs more than the default turns: a full first pass of one
1300 x 900 mm floor plan took 100 turns and 76 looks at the page, region by region, so pass
`--max-turns 150` for sheets that size.

To look at a result in the browser, where there is no file dialog, open
`http://localhost:1420/?takeoff=<absolute path>` with the file `--save`, `--diff` or
`--save-phases` wrote: a drawing whose own path is outside the repository (as in a reference
saved by the installed app) is looked for by name beside that file.

It reports, separately: locations found, missed and extra (outlines matched by overlap) and
whether their names are right; count marks in the right place on the right item, per item, with
"right place, wrong item" told apart; quantities per budget line and the error weighed by price;
and each page's scale. `--diff` writes a takeoff to open in the app that shows right / missed /
extra on the drawings. Only what can be read on the drawing is compared: typed quantities,
vertical lengths and the derived duct and VRF lines are left out, and equivalent ways of drawing
(one region with repeat 20, twenty regions) score the same. Run from `apps/takeoff`, the file
header of `scripts/eval.ts` has the options and the set file's format. Tag each case with what is
hard about its PDF (`escaneado`, `texto-explodido`, `escala-errada`…) so the totals show the
real cases, not only the clean files.

Rules that keep the number honest: the agent gets only the PDFs (the reference file usually sits
in the same folder: keep it out of reach, and mind that the company's memory may already hold
lessons learned on that very project); a few cases are held out and never used to tune the instructions or
the memory; a new comparison is trusted only after the reference scores 100 % against itself and
an empty takeoff scores zero (both are in `compare.test.ts`).

A run today is manual: open the PDFs in a new takeoff, let the agent work, save the result as the
candidate and compare. `pnpm -F takeoff sample-plan` writes a made-up plan and its reference
takeoff to `samples/` to try the whole loop on. In everyday use the review itself is the second
measure: the file keeps how many suggestions were accepted, corrected and discarded
(`lib/aiReview.ts`), and the report prints it.

### Avaliação contra a planilha da empresa

A reference takeoff has to be made by hand in the app. What the company already has, for
hundreds of past jobs, is what the estimator sent: the **Planilha Orçamentária** workbook and the
**Levantamento Dutos Conforme Norma NBR 16401** workbooks, next to the PDFs they were made from.
`pnpm eval:budget` scores a takeoff against those, with no reference takeoff:

```bash
pnpm -F takeoff eval:budget candidato.takeoff.json \
  --budget "Planilha Orçamentária - Obra X.xlsx" --ducts Levantamentos/
```

- **The budget workbook** (`src/lib/eval/budgetWorkbook.ts`): each tab is a discipline, with
  sections and lines (description, unit, quantity, unit prices). Only the tabs the workbook's
  "Resumo" adds up are scored; a tab it does not point at is an alternative the estimator kept
  beside the proposal (listed; `--all-tabs` scores them too), and hidden tabs are left over from
  the template. Sub-totals, Diversos, Transportes, Supervisão, mão de obra and BDI are no takeoff
  and are skipped.
- **The lines** (`budgetCompare.ts`): the reference's lines are added up by description over the
  whole workbook, the takeoff's per item (as its own workbook would list them, `systemSheets`),
  and the two are paired by what they are (`budgetLines.ts`): family, sizes (510x510, Ø125,
  3/8", 9.000 BTU) and words, never by the whole text, since "Colarinho Ø100mm S/ Reg." and the
  catalog's "Colarinho sem Registro — Ø100mm" are the same line. Lines of another size or another
  kind of unit never pair, and a line the agent split in two (VE-01, VE-02) joins the estimator's
  one line. It is a matcher of words: the same thing under another name ("Ventilador CLD-630"
  and "Exaustor — Sicflux TITAN LD 630") shows as one line missing and one extra, and two
  lines that share their words and size can pair by mistake (a detection cable 2x1,5 with the
  VRF's shielded 2x1,5), so read the lists. The names known to be one kind of thing (an
  estimator's "Ventilador" is the catalog's "Exaustor") are in `SAME_THING`.
- **VRF sets**: the app budgets a VRF system as one set ("VRF … | cj | 1") and keeps its bill in
  a workbook of its own; an estimator lists the copper, insulation, cables, elbows, boxes and
  supports line by line. So the bill of every set of the takeoff (`vrfBill`, factory tables
  of the brand, times the number of sets) joins its lines beside the set, without a value.
- **The scores**: lines found, missed and extra; **coverage**, the mean of smaller over larger
  quantity per reference line with a missed line counting 0, also weighed by what each line is
  worth in the workbook; how many matched lines are within ±10 % (`--tolerance`); the same by
  kind of quantity (count, length, weight) and by tab; and the share of what was found that sits
  under the right discipline. "vb" lines and equipment budgeted as one set are listed and not
  scored, and so are the "Rede de dutos | cj | 1" lines, which the duct workbooks cover.
- **The duct workbooks** (`ductReference.ts`): they are the workbook the app itself fills
  (`ductSheet.ts`), read back the same way, so each run of the estimator (larger side, smaller
  side, length, insulation) becomes a duct run and both sides' kilos come from the app's own
  bill, with the sheet weights per gauge the workbook has on "Calculos" (the estimators' table
  is not the app's default one). Reported: kilos and metres per discipline, and how many of the
  estimator's metres the takeoff has in the same section size. A workbook changed by hand (one
  gauge forced for the whole network, black sheet) no longer weighs what its runs do: the report
  lists those. A folder that keeps alternatives of one network (the same runs in another gauge)
  counts them all, so name the workbooks that went into the proposal instead of the folder.

Read the numbers as "how close to what the company would have sent", not as right and wrong to
the unit: an estimator rounds a length up, adds a spare, budgets an option the drawings do not
show. There are no marks to compare here, so a count that is right for the wrong reason scores
as right; the comparison against a reference takeoff above is what checks the marks. The client's
PDFs and workbooks stay out of the repository (`samples/` is ignored): copy the PDFs there to run
the agent on them, and point `--budget` and `--ducts` at the workbooks wherever they are.

## How it stays fast

- **Rendering**: one low-resolution base render per page (shown instantly, CSS-scaled while
  zooming and panning) plus a crisp render of just the visible region, debounced and cancelled
  when the view moves on. Nothing re-renders during interaction.
- **Snapping**: every path on the page is copied out of the pdf.js operator list once (before
  the first render, since pdf.js mutates it) and a Web Worker flattens curves and builds a
  uniform-grid index in CSR layout. Snap queries are a few binary searches. A 900k-segment A0
  sheet indexes in ~250 ms.
- **Magic area**: rasterises a window around the click, flood-fills the non-ink region, traces
  the boundary and simplifies it (Douglas-Peucker). Widens the window automatically when the
  region touches the border.
- **Overlay**: all measurements are drawn on a single 2D canvas with viewport culling; React
  never re-renders on pointer moves.
- **Cutout report**: each source sheet is embedded once, its content stream copied still
  encoded, so writing does not grow with the drawing's complexity (40 pages over two A0 sheets
  of 300k segments: ~0.5 s). The preview parses the PDFs once per dialog session and renders
  thumbnails only as they scroll into view.

## Layout

```
src/
  components/   Viewer (canvas layers + tools), side panels, dialogs, ui.tsx (Button, Backdrop…)
  store/        zustand store in slices: project (model, drawings, undo), items (items,
                measurements, locations), ducts, vrf, catalog, similar, revisions (replace dialog,
                compare overlay), report (report dialog settings, omitted pages), view (tool,
                filters, dialogs)
  lib/types.ts  project model and file-version migrations
  lib/align.ts  drawing revisions: two-point similarity, page map, moving markings to a new PDF
  lib/          geom, units, quantities (quote math), budgetOrder, overlay (canvas painting),
                files (open/save/export), session (open PDFs), platform, text
  lib/catalog*  material catalog: local store, company API, proposals
  lib/duct*     duct take-off: network items, reference workbook export (the NBR 16401 bill
                itself is @rlpapp/shared/engenharia/ducts)
  lib/vrf*      VRF take-off: brand tables, system items, workbook export
  lib/kits.ts   kit presets · lib/weights.ts  weight-based prices · lib/symbols.ts  count marks
  lib/markingShapes.ts  a marking's geometry and label, shared by the canvas and the report
  lib/report/   cutout report: filter, coords, plan, pages (pure), write (pdf-lib);
                reportExport.ts (shared with the preview), reportPreview.ts (pdf.js preview)
  lib/pdf/      render.ts (page renderer), vectors*.ts (snap index + worker), magic.ts,
                text.ts (positioned text), visual*.ts (image symbol search), similar.ts
  lib/agent/    AI agent over MCP: protocol.ts, the tools (read / write / memory), edits.ts (pure
                project edits), memory.ts, bridge.ts (transport), appContext.ts (the running app)
  lib/aiReview.ts  review state of AI suggestions · lib/eval/  takeoff comparison (the eval)
  viewport.ts   zoom/pan state
src-tauri/      Rust: file IO, autosave path, HTTP to the company app, Excel export
                (rust_xlsxwriter), the local agent endpoint (agent.rs)
scripts/        inspect-pdf, bench-vectors, release, eval, sample-plan, vite-agent-bridge
samples/        client drawings and budget sheets (confidential, git-ignored)
```

A project holds several drawings (PDFs): markings, locations and scales belong to the drawing
they were made on, items and quantities are shared by the whole project. The top-bar switcher
changes the drawing in view or adds another PDF.

When the client sends a new revision, the upload icon on the drawing's tab (**Substituir por nova
revisão…**) points the drawing at the new PDF and keeps its markings: a dialog maps old pages to
new ones (1:1 by default; "—" drops a page's markings after a confirmation) and, for a sheet
re-plotted at another size or position, aligns it by clicking the same two reference points on
the old and new page (shift, uniform scale and rotation; the page scale follows, so quantities
stay the same). It is one undo step. The drawing remembers its earlier PDFs, and **comparar** in
the status bar lays the previous revision under the current one: red only in the old, blue only
in the new, black where they match.

Project files are JSON (`*.takeoff.json`) referencing each PDF by path; an autosave is written
to the app data folder every 15 s while there are unsaved changes.

**Takeoffs in OneDrive or SharePoint.** Keep the takeoff file in the obra's synced folder, next to
its PDFs, and it opens on any machine that syncs that folder, Windows or Mac. Each PDF is also
saved relative to the takeoff file (`relPath`, e.g. `../Projetos/ARQ-101.pdf`), and a PDF missing
at its saved path is looked up there (`src/lib/projectFile.ts`). Saving warns about a PDF kept
outside such a folder (Downloads, another drive). If another machine saved the same file after it
was opened here, `Ctrl+S` does not overwrite it: it offers to save a copy beside it or to reload
the newer version, and the status bar mentions the change when the window gets focus. For work
without internet, mark the obra folder "Sempre manter neste dispositivo", and let OneDrive finish
syncing before switching machines.
