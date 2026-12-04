# apps/takeoff: guide for agents and contributors

RLP Takeoff, the desktop app (Windows and macOS) for PDF takeoff and budgeting: Tauri 2 (Rust in
`src-tauri`) + React 19 + TypeScript + Tailwind 4 + pdf.js, state in zustand. What it does, the
keyboard map, distribution and layout: [`README.md`](README.md). Monorepo rules (Doppler, Convex,
CI, commit language): root [`AGENTS.md`](../../AGENTS.md). Domain terms: root
[`CONTEXT.md`](../../CONTEXT.md).

## Run

From the repository root (or the same scripts from `apps/takeoff`):

```bash
pnpm install --filter takeoff...   # only this app and its workspace deps
pnpm dev:takeoff                   # native window (needs Rust; Windows also MSVC + WebView2)
pnpm -F takeoff dev                # browser only, http://localhost:1420 (file dialogs disabled)
```

Browser mode accepts `?pdf=<absolute path>` to load a drawing, or `?takeoff=<absolute path>` to
open a saved `.takeoff.json` with its drawings (the browser has no file dialog). `.claude/launch.json`
here starts that Vite server on 1420 (or 1425). The app needs no Doppler secrets.

To drive the AI agent yourself (no native window, no one turning it on): open browser mode with
`?pdf=` and call the tools with `POST http://localhost:1420/mcp` (no token; one tab only; add
`&plan=auto` when no one will be there to approve the plan checkpoint of a pass). Vite
serves files only from inside the repo, so copy client PDFs into `samples/` (gitignored: client
drawings are confidential). The browser cannot sign in, so it has no company catalog: add
`&catalog=<absolute path>` with a copy of the installed app's
`~/Library/Application Support/com.rlp.takeoff/catalog.json`, also kept in `samples/`.

## Checks

Run all of these before a PR that touches the app:

```bash
pnpm -F takeoff lint               # biome check src scripts (pnpm -F takeoff format to fix)
pnpm -F takeoff check-types        # tsc --noEmit
pnpm -F takeoff test               # vitest, tests next to the code (src/**/*.test.ts)
```

When `src-tauri` changes (CI `takeoff-rust.yml` runs the same):

```bash
cd apps/takeoff/src-tauri
mkdir -p ../dist                   # generate_context! needs frontendDist to exist
cargo fmt --check
cargo clippy --locked -- -D warnings
```

This app uses Biome, not ESLint, unlike the rest of the monorepo. `pnpm -F takeoff inspect <pdf>`
and `pnpm -F takeoff bench <pdf>` help with PDF performance work; `pnpm -F takeoff eval` scores
an agent's takeoff against a reference (`pnpm -F takeoff eval:budget` against the estimator's
workbooks of a real job) and `pnpm -F takeoff sample-plan` writes a made-up plan to try it on.

## Release

From `apps/takeoff`, on a clean tree:

```bash
pnpm release X.Y.Z                 # bumps package.json, tauri.conf.json, Cargo.toml/.lock; commits; tags takeoff-vX.Y.Z
git push && git push origin takeoff-vX.Y.Z
```

The `takeoff-v*` tag runs `.github/workflows/takeoff-release.yml`, which builds the Windows
installer and the universal macOS `.dmg`, signs the updater artifacts and publishes release
`vX.Y.Z` in the public repository `Patolord/takeoff-releases`; installed apps update themselves
from its `latest.json`. If the tag cannot be pushed (for example from a cloud session that may
only push its own branch), run the workflow by hand (`workflow_dispatch`, input `version`) on a
commit that already carries the bumped version: it checks `tauri.conf.json`, creates the tag and
continues as usual. Repository secrets: `TAURI_SIGNING_PRIVATE_KEY`,
`TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, `RELEASE_TOKEN`. The updater key lives outside the
repository (`~/.tauri/takeoff.key`); never commit it. Do not release unless asked.

## Architecture pointers

Full tree in the README's "Layout" section. Where to start:

- `src/store/`: zustand store in slices (`project`, `items`, `ducts`, `vrf`, `catalog`,
  `similar`, `revisions`, `report`, `view`), assembled in `store/index.ts`.
- `src/lib/types.ts`: the project model and file-version migrations.
- `src/lib/`: geometry, units, quote math (`quantities.ts`), canvas overlay, files and session;
  `catalog*` (company catalog and proposals), `ducts*` (NBR 16401 duct take-off), `vrf*`
  (VRF take-off), `overrides.ts` (company defaults from the catalog + local overrides, the
  model of every catalog setting), `kits.ts`, `weights.ts` (types and factory tables of kits,
  weights and VRF brands in `packages/shared/src/takeoff/`), `markingShapes.ts` (shared by
  canvas and report).
- `src/lib/report/`: cutout report PDF (pure planning in `plan.ts`/`pages.ts`, writing in
  `write.ts` with pdf-lib); preview in `src/lib/reportPreview.ts`.
- `src/lib/xlsxPreview/`: the Planilha page (`components/SheetPage.tsx`), the budget workbook as
  a main view beside the drawings (`workspace` in `store/view.ts`; the "Planilha" entry of the
  takeoff's files, `components/FilesPanel.tsx`, Ctrl+E), where it is checked, edited and exported. The workbook is built by the
  export's own writer (`createBudgetWorkbook` in `xlsxBudgetWriter.ts`) and drawn as Excel shows
  it by `components/Spreadsheet.tsx`: `formula.ts` evaluates its formulas (and writes them as a
  pt-BR Excel does), `numberFormat.ts` applies the number formats, `sheetView.ts` turns a
  worksheet into the grid. Its cells edit the takeoff, never the sheet: the writer notes where
  each item line and each tab's BDI landed (`BudgetLinks`), and `sheetEdit.ts` says which cells
  are editable (description, unit prices, the tab's BDI) and what typing into them changes.
  A formula or function the evaluator does not know shows `#NOME?`: extend `FUNCTIONS` when the
  writer starts using one.
- `src/lib/pdf/`: page rendering, vector snap index (Web Worker), magic area, text, symbol search.
- `src/lib/agent/`: the AI agent's side of the app (README "Agente de IA"). `protocol.ts` is the
  MCP server (JSON-RPC over one HTTP POST per message), `readTools.ts` / `writeTools.ts` /
  `memoryTools.ts` the tools, `edits.ts` the pure project edits they make, `context.ts` what
  they need from the app (`appContext.ts` in the running app, `testContext.ts` in tests),
  `bridge.ts` the transport. A full pass is a workflow the app tracks: `workflow.ts` derives its
  phase from the takeoff (`Project.aiWorkflow`: the saved inventory and the plan checkpoint) and
  gates the quantity tools until the plan is approved (by the app itself, unless the user who
  started the pass chose to approve it: `aiWorkflow.reviewPlan`); `workflowTools.ts` has its tools.
  The job's documents besides the drawings (memorial, specification, equipment list: `Project.documents`,
  `lib/projectDocuments.ts`, text by `lib/documentRead.ts`) are read with `documentTools.ts`.
  What the agent saw at a readable zoom is part of that state (`aiWorkflow.viewed`, cells per
  page in `viewedCells.ts`): `viewLog.ts` reads it from the takeoff open now and only holds the
  pictures not saved yet, which a pass tool commits with its own edit (`commitWithViews`).
  The last phase is an audit that only `finish_check` ends (`finishCheck.ts`): it runs the review
  of `reviewTool.ts` and closes the pass when every gap is fixed or justified; `closing.ts` says
  which gaps a reason can settle and what the review of suggestions shows of them.
  `planOverview.ts` derives what the plan card shows (`components/AgentPlanCard.tsx`) and the
  small snapshot sent with the approval; a plan sent back with adjustments is
  `requestPlanRevision` in `workflow.ts` and `store/agentPlanRevision.ts`.
  `pass/` is the pass run by code: the phases as data live in
  `@rlpapp/shared/takeoff/agentPass` (shared with the backend), `runner.ts` is the editor's loop
  (one phase per conversation, its exit checked in code), and `serverDriver.ts` hands the
  decisions to the backend's workflow on the web (`takeoffAgentPass`, a durable Convex workflow
  that owns the sequence, the run counts and the approval), waiting for each instruction on the
  subscription the dashboard hands it (`watch.ts`, `watchAgentPass` in `lib/webHost.ts`) and
  reading the pass at intervals only where there is none; `elsewhere.ts` is the rule for a pass
  another tab or session is driving (told in the panel, and not started on top of);
  `localPassDriver` decides the steps with the shared rule where there is no backend pass.
  The marking runs one unit per conversation: `markingUnits.ts` derives the units from the
  takeoff (one per discipline of the budget, plus "Kits" and "Sem disciplina"), their progress
  and what the conversation of one is told, with `inventoryGaps` as the only rule for what is
  missing; `passStep` names the next unit, the shared rule counts the runs per unit, and
  `components/AgentMarkingUnits.tsx` shows the units under the phases in the panel.
  The reading phase can run on the server instead of as a conversation (web only, behind the
  company's `serverReading` setting, off by default): `serverReading.ts` is the sequence (ask,
  send, wait, apply, and every fallback to the reading in the browser), `readingPages.ts` the
  pictures and text of a page and the bounds, `pageUpload.ts` the upload, `serverReadingApply.ts`
  the one edit that puts the result on the takeoff and what the reading conversation is told,
  and `store/agentServerReading.ts` binds it to the app between starting the backend's pass and
  running its phases. The method in `instructions.ts` is kept in pieces so each
  phase gets only its own steps. The web is where this is developed: the desktop app stays on
  its released version.
  Its memory is the company's: stored by the backend
  (`takeoffAgentMemory.*`, called as the signed-in user from `store/agentMemory.ts`, in the
  installed app and on Takeoff Web alike) and only cached on the machine. Everything the agent
  draws is `ai: "suggested"` and reviewed through
  `lib/aiReview.ts`; a new tool is a definition in one of the tool files plus a test in
  `tools.test.ts`, and its description is what the model reads, so write it for the model.
  What a person decides in that review is recorded on the takeoff as it happens
  (`Project.aiReviewLog`, `reviewLog.ts`: the store's `commit` compares before and after, and
  the agent's own edits go through `commit(mutate, { byAgent: true })` so they are not taken for
  a review). `reviewLessons.ts` is the run that learns from it: a task outside the pass
  (`task.ts`: its own prompt, tools and turn limit, run by `sendAgentMessage` like a phase and
  filed on the ledger under its `purpose`), started from `components/AiReviewLessons.tsx` or by
  itself where the company turned that on (`store/agentLessons.ts`). A new run of that kind is
  a new `AgentTask` and a new purpose in `@rlpapp/shared/takeoff/agentRunPurpose`, not a fork
  of the loop.
- `src/lib/eval/`: the takeoff comparison behind `pnpm eval` (reference vs the agent's candidate),
  and the runner that runs the pass as the app does against a browser-dev tab opened with
  `&plan=auto`, measuring each phase's cost and quality (`runner.ts`, `phaseQuality.ts`; README,
  "Avaliação"). `pnpm eval:budget` needs no reference takeoff: it scores a takeoff against what
  the estimator sent for a real job, the Planilha Orçamentária workbook (`budgetWorkbook.ts`,
  `budgetLines.ts`, `budgetCompare.ts`) and the duct workbooks (`ductReference.ts`); those files
  are the client's and stay out of the repository.
- `src-tauri/src/lib.rs`: Rust commands for file IO, autosave and catalog paths, HTTP to the
  company app (no CORS) and the Excel export (rust_xlsxwriter). `agent.rs` is the loopback HTTP
  listener AI agents connect to: it checks the token and the request's origin and hands the body
  to the frontend; keep the protocol out of it.
- The company catalog comes from the backend only as the signed-in user (`src/lib/account/`:
  `takeoffCatalog.current`, proposals through `takeoffMaterials.proposeAsUser`), cached locally for
  offline use; there is no shared catalog token any more. Signed in, the app also sends the
  client-approved budget to the dashboard (`account/publish.ts`, `appLink.ts`, `components/SendBudgetDialog.tsx`; README "Orçamento
  aprovado → app da empresa"). Check the current code before relying on details.

## Project file format

Projects are saved as JSON `*.takeoff.json` (PDFs referenced by path plus `relPath` relative to
the file; see `src/lib/projectFile.ts`). The shape is `Project` in `src/lib/types.ts`, with a
`version` field, and `migrateProject` loads every older version into the current one. Adding an
optional field with a safe default needs no bump (as `id` and `sentToApp`, the link to the budget
in the company app, were added). For any change that old files cannot read as
is (renamed, moved or restructured data), bump `version`, add a migration step from the previous
version in `migrateProject`, and cover it in `src/lib/types.test.ts`. Never break opening files
saved by released versions.

## Language

- UI strings: Portuguese (pt-BR).
- Code comments, this file and the README: English, as in the app's own history (its commits
  before the move into the monorepo are in English).
- New commits follow the monorepo rule: Portuguese messages.
