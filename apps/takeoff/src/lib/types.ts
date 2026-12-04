import type { DuctSettings, DuctSpec } from "@rlpapp/shared/engenharia/ducts";
import type { Region } from "./agent/context";
import type { PageMap, Similarity } from "./align";
import type { Pt } from "./geom";
import type { Kind, PageScale, Unit } from "./units";
import type { VrfSettings, VrfSpec } from "./vrf";

export interface Item {
  id: string;
  name: string;
  kind: Kind;
  color: string;
  /** Section of the budget sheet (e.g. "Equipamentos", "Rede de Dutos", "Bocas de Ar"). */
  group: string;
  /** Unit price of material, project currency. */
  materialPrice: number;
  /** Unit price of labour (mão de obra), project currency. */
  laborPrice: number;
  /** Extra quantity percentage added to the measured quantity. */
  wastePct: number;
  /** Budget system (worksheet) the item belongs to; empty = the project system. */
  system?: string;
  /** Count-mark symbol id (see lib/symbols); undefined = plain dot. */
  symbol?: string;
  /** Multiplier on the measured quantity (2 for a cable that runs both ways); undefined = 1. */
  factor?: number;
  /** Quantity entered directly (not measured), added to the item's total. */
  manualQty?: number;
  /** Linear items: extra length (project units) added to the total for vertical runs. */
  vertical?: number;
  /** Unit label overriding the kind's (kg, gl, bd, l). */
  unit?: string;
  /** Id of the material in the company catalog this line was created from (or linked to). */
  catalogId?: string;
  /**
   * Why a line made by the AI agent is not a catalog material although the catalog has similar
   * ones (its `why_not_catalog`), so the review does not ask again and the user sees the reason.
   */
  offCatalogReason?: string;
  /**
   * The AI agent created this line (create_item, a duct network, a VRF system). Its own lines are
   * the agent's to correct: update_item and update_system change them at once, where a line a
   * person made gets a proposal for the review. Undefined on lines made by a person, and on lines
   * the agent made before this field.
   */
  byAgent?: boolean;
  /**
   * When the material price is from: the catalog quote's date, or the moment the user typed it.
   * The budget keeps this with the price so a proposal can be re-priced later and compared.
   */
  priceDate?: number;
  /**
   * Where the material price came from: the company catalog (cloud), the user's saved catalog,
   * the bundled sheets (seed), typed by hand, or derived by weight. Undefined on lines older
   * than this field.
   */
  priceSource?: "catalog" | "saved" | "seed" | "manual" | "weight";
  /**
   * Priced by weight: key of the base material (see lib/weights) and kg per budget unit.
   * The material price is then derived from the project's price per kg and kept in sync.
   */
  baseMaterial?: string;
  kgPerUnit?: number;
  /**
   * Manual position inside its group in the budget (see lib/budgetOrder); undefined = by name.
   * Cleared when the item changes group, so it takes its place by name in the new one.
   */
  order?: number;
  /**
   * Item kept by the app: "duct" is a duct network ("Rede de dutos"), 1 cj whose material and
   * labour are recomputed from the duct runs drawn on it; "vrf" is a VRF system (condenser +
   * evaporators), N cj priced from the refrigerant runs drawn on it.
   */
  derived?: "duct" | "vrf";
  /** VRF systems: the maker whose rules size the tubes and the condenser capacity, HP. */
  vrf?: { brand: string; hp: number };
}

export interface PageMeta {
  scale: PageScale | null;
}

/** A PDF a drawing pointed at before it was replaced by a newer revision. */
export interface DrawingRevision {
  path: string;
  /** `path` relative to the takeoff file's folder, written on save (see `Drawing.relPath`). */
  relPath?: string;
  name: string;
  /** When it was replaced (ms since epoch). */
  replacedAt: number;
  /** Where each of its pages went in the next revision (see lib/align); undefined = 1:1. */
  pageMap?: PageMap;
  /** Per old page, the alignment applied to its markings; missing or null = none. */
  transforms?: (Similarity | null)[];
}

/** One PDF of the project. Markings and locations belong to a drawing; items are shared. */
export interface Drawing {
  id: string;
  /** Absolute path of the PDF on this machine. */
  path: string | null;
  /**
   * The PDF relative to the folder of the takeoff file (`../Projetos/ARQ-101.pdf`), written on
   * save and only in the file: a folder synced by OneDrive or SharePoint sits under a different
   * root on each machine, and this finds the PDF there when `path` does not exist. Resolved
   * into `path` and dropped when the file is opened (lib/projectFile.ts).
   */
  relPath?: string;
  name: string;
  pages: PageMeta[];
  /** Earlier PDFs of this drawing, oldest first (for the compare overlay); undefined = none. */
  revisions?: DrawingRevision[];
}

/**
 * What a project document is, as the user filed it: it tells the AI agent what to look for in it.
 * "nota" is a note the user wrote in the app (its text is on the document, there is no file).
 */
export type ProjectDocumentKind =
  | "memorial"
  | "especificacao"
  | "equipamentos"
  | "escopo"
  | "outro"
  | "nota";

/**
 * A file of the job that is not a drawing (a PDF, a spreadsheet or a text file), or a note the
 * user wrote: the AI agent reads them (read_document) for scope, specification and equipment.
 * Nothing is marked on them. They are listed in the takeoff's files beside the drawings.
 */
export interface ProjectDocument {
  id: string;
  /** File name as uploaded; a note's title. */
  name: string;
  /** Where its bytes are: `cloud://<storageId>` on the web, a path in browser dev mode; null for a note. */
  path: string | null;
  kind: ProjectDocumentKind;
  /** A note's text (kind "nota"). */
  text?: string;
  /** What the user says about it ("vale só para o bloco B"); shown to the agent with the document. */
  note?: string;
  /** Media type as uploaded, when the browser knew it. */
  contentType?: string;
  addedAt: number;
}

/**
 * Review state of a marking an AI agent created (see lib/agent and lib/aiReview): "suggested"
 * waits for the user, "accepted" was approved as drawn, "edited" was approved after the user
 * changed its geometry. Undefined = drawn by a person.
 */
export type AiReview = "suggested" | "accepted" | "edited";

/** Patch proposed by the AI for existing measurements (`null` clears an optional field). */
export interface AiMarkingPatch {
  /** Location id, `""` for explicit "Sem local", `null` to return to automatic (by position). */
  locationId?: string | null;
  /** Discipline tab override, `null` to return to each item's discipline. */
  system?: string | null;
  /** Reassign non-derived measurements to another compatible item id. */
  itemId?: string;
  /** Drawing label, `null` to clear. */
  label?: string | null;
  /** Extra vertical length in project units, `null` to clear. */
  vertical?: number | null;
  /** Multiplier, `null` to clear (1). */
  repeat?: number | null;
}

/** Patch proposed by the AI for an existing location and/or region (`null` clears optional fields). */
export interface AiLocationPatch {
  name?: string;
  repeat?: number | null;
  hidden?: boolean;
  points?: Pt[];
}

/** Patch proposed by the AI for an existing budget item (`null` clears optional fields). */
export interface AiItemPatch {
  name?: string;
  group?: string;
  system?: string | null;
  unit?: string | null;
  factor?: number | null;
  vertical?: number | null;
  manualQty?: number | null;
  wastePct?: number;
}

/**
 * Pending edit or deletion proposed by the AI agent on existing takeoff entries (human-drawn,
 * accepted, or project-level items/systems). Held on `Project.aiProposals` until the user
 * approves (executes) or discards (keeps untouched) it in the review panel.
 */
export type AiProposal =
  | {
      id: string;
      kind: "delete_markings";
      reason?: string;
      /** Measurement and/or region ids targeted for deletion (kit groups already expanded). */
      ids: string[];
    }
  | {
      id: string;
      kind: "delete_locations";
      reason?: string;
      /** Whole location ids targeted for deletion (removes all their regions). */
      locationIds: string[];
      /** Individual region (zone) ids targeted for deletion. */
      regionIds: string[];
    }
  | {
      id: string;
      kind: "delete_items";
      reason?: string;
      /** Budget item ids (regular, duct network, or VRF system) targeted for deletion. */
      itemIds: string[];
    }
  | {
      id: string;
      kind: "delete_system";
      reason?: string;
      /** Discipline/system tab name targeted for deletion (all its items, markings and settings). */
      system: string;
      /** Item ids reviewed when the deletion was proposed (guards against scope expansion). */
      itemIds?: string[];
      /** Measurement ids reviewed when the deletion was proposed (guards against scope expansion). */
      measurementIds?: string[];
    }
  | {
      id: string;
      kind: "update_markings";
      reason?: string;
      /** Measurement ids (kit groups expanded) targeted for update. */
      ids: string[];
      patch: AiMarkingPatch;
    }
  | {
      id: string;
      kind: "update_location";
      reason?: string;
      locationId?: string;
      regionId?: string;
      patch: AiLocationPatch;
    }
  | {
      id: string;
      kind: "update_item";
      reason?: string;
      itemId: string;
      patch: AiItemPatch;
    }
  | {
      id: string;
      kind: "update_system";
      reason?: string;
      /** Current discipline tab name. */
      system: string;
      /** New discipline tab name (renames / merges into it). */
      newName: string;
    };

export interface Measurement {
  id: string;
  itemId: string;
  drawingId: string;
  page: number;
  /** Page-space points (PDF points, origin top-left of the displayed page). */
  points: Pt[];
  /** Measurements created together by a kit share a link and are selected, moved and deleted as one. */
  linkId?: string;
  /** The kit preset that created it (with the other members of its link group). */
  kitId?: string;
  /**
   * The kit's drawing label when the run was drawn (or the kit last edited with this project
   * open): shown when the catalog no longer has the kit (deleted, or another machine's catalog).
   */
  kitLabel?: string;
  /**
   * The run's own label, prefixed to its quantity on the drawing and in the report; it takes
   * over from the kit's label. Same value on every member of a link group; undefined = none.
   */
  label?: string;
  /** Linear runs: extra length in project units for the vertical part the plan does not show. */
  vertical?: number;
  /** Times this measurement counts (10 identical floors measured once); undefined = 1. */
  repeat?: number;
  /**
   * Discipline (budget tab) this marking is budgeted under, when it differs by where it was
   * drawn: the same copper goes to "AC Pesado" in the garage and to "AC Leve" in the party
   * room. Undefined = its item's discipline. Ignored on duct / VRF runs (their item is the line).
   */
  system?: string;
  /**
   * Location (ambiente) this marking is attributed to when it differs from where its geometry
   * sits (e.g. an apartment's piping running through a corridor to the technical area).
   * Undefined = automatic (smallest zone containing its anchor); "" = explicitly unassigned
   * ("Sem local").
   */
  locationId?: string;
  /** Rectangular duct run: section and finishes, feeding the duct take-off. */
  duct?: DuctSpec;
  /** VRF refrigerant run: role, capacity and elbows, feeding the VRF take-off. */
  vrf?: VrfSpec;
  /** Set on markings an AI agent created: where the user's review of it stands. */
  ai?: AiReview;
}

/**
 * A named location (ambiente, pavimento, zona). Measurements are grouped by it in the budget.
 * It is drawn as one or more regions (Zone), possibly on different drawings: a condenser on the
 * roof sheet and its evaporator on the floor sheet are one location.
 */
export interface Location {
  id: string;
  name: string;
  color: string;
}

/** One region of a location drawn on a page; measurements inside it belong to the location. */
export interface Zone {
  id: string;
  locationId: string;
  drawingId: string;
  page: number;
  points: Pt[];
  /** Hidden on the drawing (still groups measurements). */
  hidden?: boolean;
  /** Times this region repeats (20 identical apartments): multiplies the quantities inside it. */
  repeat?: number;
  /** Set on regions an AI agent created: where the user's review of it stands. */
  ai?: AiReview;
}

/**
 * A line of the stats block printed under TOTAL GERAL of a discipline tab: entered numbers
 * (points, average length), a value per point, or an amount times a factor. The sheet writes
 * them as live formulas over the tab's totals; each discipline gets its usual lines (see
 * `defaultFooter`) and the estimator finishes them in Excel.
 */
export type FooterLine =
  /** An entered number shown as is ("Metragem média"). */
  | { kind: "stat"; label: string; value: number }
  /** The number of points; enables "valor por ponto" and the VENDA column of the BDI ladder. */
  | { kind: "points"; label: string; value: number }
  /** TOTAL GERAL divided by the points. */
  | { kind: "perPoint"; label: string }
  /** An amount times a factor: the tab's material, labour or total, or an entered value. */
  | { kind: "factor"; label: string; base: FactorBase; value?: number; factor: number };

export type FactorBase = "material" | "labor" | "total" | "manual";

/** Per-discipline (sheet tab) overrides; a missing field falls back to the project's value. */
export interface DisciplineSettings {
  bdi?: number;
  extrasPct?: number;
}

/**
 * The approved budget of this takeoff as sent to the company app (dashboard): which obra and
 * when. Only budgets the client approved are sent; sending again updates the same budget there.
 */
export interface SentToApp {
  /** The obra (`projects` id in the company app). */
  obraId: string;
  obraName: string;
  /** The obra's URL segment in the app (its slug, or its id for older obras). */
  obraSlug?: string;
  /** Last time it was sent (ms since epoch). */
  sentAt: number;
  /** Who sent it (the signed-in account's name). */
  sentBy?: string;
}

export interface Project {
  version: 4;
  /**
   * Stable identity of this takeoff, the `externalId` of its budget in the company app: sending
   * the budget again updates the same one there. Generated on the first save (files saved by
   * older versions get one then); a copy saved as another budget gets a new one.
   */
  id?: string;
  /** Where and when the approved budget was sent to the company app (see `SentToApp`). */
  sentToApp?: SentToApp;
  name: string;
  unit: Unit;
  currency: string;
  /** Budget sheet header fields. */
  client: string;
  site: string;
  proposalNumber: string;
  estimator: string;
  /** System title printed on the sheet, e.g. "SISTEMA DE PRESSURIZAÇÃO DE ESCADAS". */
  system: string;
  /** Default multiplier applied to a tab's TOTAL GERAL to reach its price (1.42 = 42 %). */
  bdi: number;
  /** Default percentage of the items total split evenly into Diversos / Transportes / Supervisão. */
  extrasPct: number;
  /** Overrides per discipline tab, keyed by the tab's name as `systemSheets` produces it. */
  disciplines: Record<string, DisciplineSettings>;
  /** How the exported sheet is sectioned: by location (ambiente) or by item group. */
  sectionsBy: "local" | "grupo";
  drawings: Drawing[];
  /**
   * The job's other documents (memorial descritivo, specification, equipment list, scope): not
   * drawn on, but read by the AI agent before the drawings (lib/projectDocuments.ts). Omitted or
   * empty when there are none.
   */
  documents?: ProjectDocument[];
  /** Drawing shown in the viewer; persisted so a project reopens where it was. */
  activeDrawingId: string | null;
  items: Item[];
  measurements: Measurement[];
  locations: Location[];
  /** Regions of the locations, each on one page of one drawing. */
  zones: Zone[];
  /** Duct take-off parameters (norma, allowances, labour); undefined = defaults. */
  duct?: DuctSettings;
  /** Unit prices of duct materials edited in this takeoff, by bill row name. */
  ductPrices?: Record<string, number>;
  /** VRF take-off parameters (allowance, elbows, labour per evaporator); undefined = defaults. */
  vrfSettings?: VrfSettings;
  /** Unit prices of VRF materials edited in this takeoff, by bill row name. */
  vrfPrices?: Record<string, number>;
  /**
   * AI suggestions the user discarded before accepting them (they leave no marking behind).
   * With the `ai` states of the markings it gives the review rates (see lib/aiReview).
   */
  aiRejected?: number;
  /**
   * AI proposals (deletions or edits on existing entries) the user accepted. Counted in
   * `aiStats` alongside accepted markings/regions.
   */
  aiAccepted?: number;
  /**
   * Pending AI deletion/edit proposals awaiting user approval in the review panel (see
   * lib/aiReview). Omitted or empty when none are pending.
   */
  aiProposals?: AiProposal[];
  /**
   * State of the AI agent's pass over this takeoff (see lib/agent/workflow.ts): what it read on
   * the sheets and whether a person approved its plan. Undefined until an agent starts a pass.
   */
  aiWorkflow?: AiWorkflow;
  /**
   * What the person decided about the AI's suggestions, as it happened (see
   * lib/agent/reviewLog.ts): what the agent learns from when the review ends. Beside the pass,
   * not in it: a review often happens after the pass is closed. Undefined until a suggestion is
   * decided.
   */
  aiReviewLog?: AiReviewLog;
}

/** What a person did with a suggestion of the AI agent. */
export type AiReviewDecisionKind = "accepted" | "edited" | "discarded";

/**
 * What a decision was about: a marking of a budget line, a kit run, a duct or VRF run, a
 * location's outline, or a proposal to change or delete something that was already there.
 */
export type AiReviewSubject = "item" | "kit" | "duct" | "vrf" | "location" | "proposal";

/** What a person changed in a suggestion before keeping it. */
export type AiReviewChange = "line" | "quantity" | "geometry" | "location" | "discipline";

/**
 * Decisions of one kind about the same thing in the same place, counted. Names, not ids: a
 * discarded marking is gone, and what the agent learns from is what the line was called.
 */
export interface AiReviewDecision {
  kind: AiReviewDecisionKind;
  subject: AiReviewSubject;
  /** The budget line, kit, duct network, VRF system or location, by name; a proposal, in words. */
  name: string;
  /** The budget tab it was under. */
  discipline?: string;
  /** The location (ambiente) it was in. */
  location?: string;
  /** The drawing it was on, by name, and its page (from 1). */
  drawing?: string;
  page?: number;
  /** edited: what was changed. */
  change?: AiReviewChange;
  /** edited: what it became, when that has a name (the line it was swapped for, the location). */
  to?: string;
  /** How many suggestions were decided this way. */
  count: number;
  /** How many of them a lessons run already covered (or the person dismissed); undefined = 0. */
  learned?: number;
}

export interface AiReviewLog {
  decisions: AiReviewDecision[];
  /**
   * Suggestions still waiting that the person already changed (ids): accepting one afterwards
   * is not an approval of what the agent drew, so it is not counted again.
   */
  touched?: string[];
  /** Decisions that left the log when it was full. */
  dropped?: number;
}

/** One thing a sheet asks for, as the AI agent read it: a schedule row or a callout. */
export interface AiInventoryEntry {
  id: string;
  /** Where it was read and what it says: "Quadro: SS-05 (x3)", "Chamada: grelha 50x30". */
  source: string;
  /** The budget line that quantifies it. */
  itemId?: string;
  /**
   * The kit that quantifies it instead of a line: a kit's lines are only created when a run of
   * it is marked, so a plan made of kits has no line to point at yet.
   */
  kitId?: string;
  /** Pieces written on the sheet or counted on the plan (count lines; runs, for a kit). */
  quantity?: number;
  /** Why it is not marked: another sheet, by others, a doubt for the user. */
  note?: string;
  /** Where on the sheets it was read, so a person can jump to it; undefined when not recorded. */
  origin?: AiInventoryOrigin;
}

/** The place on a sheet an inventory entry was read from. */
export interface AiInventoryOrigin {
  drawingId: string;
  /** 0-based page of the drawing's PDF. */
  page: number;
  /** The part of the page it is written on, in page points; undefined = the page as a whole. */
  region?: Region;
}

/**
 * What the AI agent saw of one page at a readable zoom, as the grid of cells the page is checked
 * in (see lib/agent/viewLog.ts). The grid is saved with the cells: an entry whose grid is not the
 * page's today (another page size, another cell size) counts as not seen.
 */
export interface AiViewedPage {
  /** Side of a cell, in page points. */
  cell: number;
  cols: number;
  rows: number;
  /** One bit per cell, row by row from the top-left corner, in base64. */
  seen: string;
}

/** The pages of one drawing the AI agent read, and the PDF it read them on. */
export interface AiViewedDrawing {
  /**
   * The PDF behind the drawing when it was read (`viewedPdfKey` in lib/agent/viewedCells.ts): a
   * drawing that points at another file since, or at a newer revision, was not read.
   */
  pdf: string;
  /** By 0-based page number. */
  pages: Record<string, AiViewedPage>;
}

/** The plan the AI agent put to the user before marking quantities, and the answer. */
export interface AiPlanCheckpoint {
  status: "requested" | "approved";
  /** The agent's summary of the plan, in Portuguese, as shown to the user. */
  summary: string;
  requestedAt: number;
  /**
   * Which agent asked: the one built into the app, or an external client of the local MCP
   * server. The approval continues the built-in agent only when the plan is its own.
   */
  requestedBy?: "builtin" | "external";
  approvedAt?: number;
  /**
   * Approved by the app with no person asked: a pass whose plan the user did not choose to
   * approve (`AiWorkflow.reviewPlan`), or an evaluation run.
   */
  auto?: boolean;
}

/** The adjustments a person asked for instead of approving the plan put to them. */
export interface AiPlanRevision {
  /** What to change, in the user's words. */
  feedback: string;
  requestedAt: number;
  /** The summary of the plan that was sent back: what the feedback is about. */
  summary?: string;
}

/**
 * A pass of the AI agent as a workflow: the inventory it read, kept here so it outlives the
 * conversation, and the checkpoint a person approves before quantities are marked. The phase is
 * derived from this and the takeoff, never stored (see `workflowPhase`).
 */
export interface AiWorkflow {
  inventory: AiInventoryEntry[];
  /**
   * What the user told the agent when starting the pass (scope, sheets to skip, how to split the
   * locations): every phase is told it. Absent when nothing was said.
   */
  brief?: string;
  /**
   * The user chose to approve the plan before the marking. Absent, the app approves the plan as
   * soon as it is ready and the pass goes on without stopping: the user follows it and can stop it.
   */
  reviewPlan?: boolean;
  checkpoint?: AiPlanCheckpoint;
  /**
   * The user sent the plan back asking for adjustments (see `requestPlanRevision`): what the
   * planning phase reads before it plans again. Gone once a new plan is put up for approval.
   */
  planRevision?: AiPlanRevision;
  /**
   * What a phase left for the next one, in the agent's words. When the app drives the pass
   * (lib/agent/pass) each phase is its own conversation: only the takeoff, the inventory and
   * these notes cross from one to the next. The reading note also closes the reading phase.
   */
  handoffs?: Partial<Record<AiHandoffPhase, string>>;
  /**
   * What the agent saw of each drawing at a readable zoom, by drawing id. The reading closes only
   * when every page was seen, and this is what lets a reloaded page or a reopened takeoff go on
   * from what was read. It belongs to the pass: it leaves with it, and with the drawing.
   */
  viewed?: Record<string, AiViewedDrawing>;
  /**
   * The reading of this pass was handed to the server (lib/agent/pass/serverReading.ts): set
   * once its result was applied or given up on, so a pass that goes on does not send the sheets
   * and pay for them again. Undefined when the reading was only ever done in the browser.
   */
  serverReading?: AiServerReading;
  /** When the pass went through its last phase; undefined while it is under way. */
  finishedAt?: number;
  /**
   * How the check closed the pass (finish_check): the report and the gaps left open with a
   * reason. Absent while the pass is under way, and on passes finished before the check had a
   * closing of its own.
   */
  closing?: AiPassClosing;
}

/** What the reading run on the server left on the takeoff. */
export interface AiServerReading {
  /** When its result was applied, or the reading was given up on. */
  at: number;
  /** Pages the server read (the ones it found out of scope included). */
  read: number;
  /** Pages it was sent and did not read (0-based): the reading in the browser reads them. */
  unread: { drawingId: string; page: number }[];
  /**
   * What the server noted of the sheets it read (title blocks, legends), in Portuguese, kept
   * while the reading is still open: the conversation that closes it is told them. When the
   * server's reading closed the phase by itself, they are the reading's handoff instead.
   */
  notes?: string;
}

/** A gap of the final review the agent left open on purpose, with its reason for the estimator. */
export interface AiJustifiedGap {
  /** The gap's key in the review (`gapKey` in lib/agent/coverage.ts), the same while it stands. */
  gap: string;
  /** The kind of gap, as the review names it ("equipment_without_run", "off_catalog"...). */
  kind: string;
  /** The budget line it is about, by name, when it is about one. */
  item?: string;
  /** The page it is on (from 1), when it is on one. */
  page?: number;
  /** Why it was left, in Portuguese. */
  reason: string;
}

/** What the check left when it closed the pass. */
export interface AiPassClosing {
  /** The final report, in Portuguese. */
  report: string;
  justified: AiJustifiedGap[];
}

/** The phases that leave a note for the next (the last one leaves the report instead). */
export type AiHandoffPhase = "reading" | "planning" | "marking";

export const ZONE_COLORS = ["#38bdf8", "#fb923c", "#a78bfa", "#4ade80", "#f472b6", "#fde047"];

/** Disciplines RLP budgets usually have; each becomes a worksheet. Custom names are allowed. */
export const DISCIPLINE_SUGGESTIONS = [
  "Exaustão",
  "TAE (Tomada de Ar Externo)",
  "Pressurização de Escadas",
  "Detecção de Incêndio",
  "Infra AC",
  "AC Áreas Comuns",
];

export const DEFAULT_GROUP = "Geral";
export const GROUP_SUGGESTIONS = [
  "Equipamentos",
  "Rede de Dutos",
  "Sistema VRF",
  "Bocas de Ar",
  "Elétrica",
  "Tubulações",
  "Isolamento",
  "Geral",
];

export const ITEM_COLORS = [
  "#f97316",
  "#22d3ee",
  "#a3e635",
  "#e879f9",
  "#facc15",
  "#60a5fa",
  "#f87171",
  "#34d399",
  "#c084fc",
  "#fb7185",
];

export const newId = (): string =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID().slice(0, 8)
    : Math.random().toString(36).slice(2, 10);

export const UNTITLED = "Takeoff sem nome";

export function emptyProject(): Project {
  return {
    version: 4,
    name: UNTITLED,
    unit: "m",
    currency: "BRL",
    client: "",
    site: "",
    proposalNumber: "",
    estimator: "",
    system: "",
    bdi: 1.42,
    extrasPct: 5,
    disciplines: {},
    sectionsBy: "local",
    drawings: [],
    activeDrawingId: null,
    items: [],
    measurements: [],
    locations: [],
    zones: [],
  };
}

export const drawingOf = (project: Project, id: string | null | undefined): Drawing | undefined =>
  id ? project.drawings.find((d) => d.id === id) : undefined;

export const activeDrawing = (project: Project): Drawing | undefined =>
  drawingOf(project, project.activeDrawingId);

export const locationOf = (
  project: Project,
  id: string | null | undefined,
): Location | undefined => (id ? project.locations.find((l) => l.id === id) : undefined);

/** Key two location names share when they mean the same place ("Térreo " = "térreo"). */
export const locationKey = (name: string): string => name.trim().toLocaleLowerCase("pt-BR");

/** The location whose name matches, ignoring case and surrounding spaces. */
export const locationByName = (project: Project, name: string): Location | undefined => {
  const key = locationKey(name);
  return key ? project.locations.find((l) => locationKey(l.name) === key) : undefined;
};

/** Regions of a location, in drawing order. */
export const regionsOf = (project: Project, locationId: string): Zone[] =>
  project.zones.filter((z) => z.locationId === locationId);

/**
 * Drops locations left without any region (a location only exists through what is drawn) and
 * clears any explicit `locationId` override pointing to a dropped location.
 */
export function pruneLocations<
  P extends Pick<Project, "locations" | "zones"> & { measurements?: Measurement[] },
>(p: P): P {
  const used = new Set(p.zones.map((z) => z.locationId));
  const locations = p.locations.filter((l) => used.has(l.id));
  const kept = new Set(locations.map((l) => l.id));
  const hasStaleOverride = Boolean(
    p.measurements?.some((m) => m.locationId && !kept.has(m.locationId)),
  );
  if (locations.length === p.locations.length && !hasStaleOverride) return p;
  const measurements = hasStaleOverride
    ? p.measurements!.map((m) => {
        if (!m.locationId || kept.has(m.locationId)) return m;
        const { locationId: _dropped, ...rest } = m;
        return rest;
      })
    : p.measurements;
  const nextLocations = locations.length === p.locations.length ? p.locations : locations;
  return measurements === p.measurements
    ? { ...p, locations: nextLocations }
    : { ...p, locations: nextLocations, measurements };
}

/** Zone of project files up to version 3: name and colour lived on each polygon. */
interface ZoneV3 {
  id: string;
  name: string;
  drawingId: string;
  page: number;
  points: Pt[];
  color: string;
  hidden?: boolean;
  repeat?: number;
}

/**
 * v3 → v4: polygons become regions of named locations. Polygons that share a name (the same
 * room drawn on two sheets) merge into one location, keeping the first one's colour.
 */
function locationsFromZonesV3(zones: ZoneV3[]): { locations: Location[]; zones: Zone[] } {
  const locations: Location[] = [];
  const byKey = new Map<string, Location>();
  const out: Zone[] = [];
  for (const z of zones) {
    const key = locationKey(z.name) || z.id;
    let loc = byKey.get(key);
    if (!loc) {
      loc = { id: newId(), name: z.name, color: z.color };
      byKey.set(key, loc);
      locations.push(loc);
    }
    const { name: _n, color: _c, ...rest } = z;
    out.push({ ...rest, locationId: loc.id });
  }
  return { locations, zones: out };
}

/** The `disciplines` map of a saved file; files before it (or junk) give an empty map. */
function disciplinesOf(raw: unknown): Record<string, DisciplineSettings> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, DisciplineSettings> = {};
  for (const [name, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== "object") continue;
    const d = v as Record<string, unknown>;
    const s: DisciplineSettings = {};
    if (typeof d.bdi === "number") s.bdi = d.bdi;
    if (typeof d.extrasPct === "number") s.extrasPct = d.extrasPct;
    out[name] = s;
  }
  return out;
}

/** The identity fields of a saved project, kept only when well formed. */
function identityOf(r: Record<string, unknown>): Pick<Project, "id" | "sentToApp"> {
  const out: Pick<Project, "id" | "sentToApp"> = {};
  if (typeof r.id === "string" && r.id.trim()) out.id = r.id.trim();
  const sent = r.sentToApp as Partial<SentToApp> | undefined;
  if (
    out.id &&
    sent &&
    typeof sent.obraId === "string" &&
    sent.obraId &&
    typeof sent.obraName === "string" &&
    typeof sent.sentAt === "number" &&
    Number.isFinite(sent.sentAt)
  ) {
    out.sentToApp = {
      obraId: sent.obraId,
      obraName: sent.obraName,
      sentAt: sent.sentAt,
      ...(typeof sent.obraSlug === "string" && sent.obraSlug ? { obraSlug: sent.obraSlug } : {}),
      ...(typeof sent.sentBy === "string" && sent.sentBy ? { sentBy: sent.sentBy } : {}),
    };
  }
  return out;
}

/** Load a project file of any supported version into the current shape. */
export function migrateProject(raw: unknown): Project {
  if (!raw || typeof raw !== "object") throw new Error("Not a takeoff project");
  const r = raw as Record<string, unknown>;
  const base = emptyProject();
  if (r.version === 4) {
    const { id: _id, sentToApp: _sent, ...rest } = r as Partial<Project>;
    return {
      ...base,
      ...rest,
      ...identityOf(r),
      disciplines: disciplinesOf(r.disciplines),
      version: 4,
    };
  }
  if (r.version === 3) {
    const { zones: _z, ...rest } = r as Partial<Project> & { zones?: ZoneV3[] };
    return {
      ...base,
      ...rest,
      ...locationsFromZonesV3((r.zones as ZoneV3[]) ?? []),
      version: 4,
    };
  }
  if (r.version !== 1 && r.version !== 2) {
    throw new Error(`Unsupported project version ${String(r.version)}`);
  }
  // v1/v2: a single PDF (pdfPath / pdfName / pages) with page-keyed measurements and zones
  const drawingId = newId();
  const pdfPath = (r.pdfPath as string | null) ?? null;
  const drawing: Drawing = {
    id: drawingId,
    path: pdfPath,
    name: String(r.pdfName ?? (pdfPath ? pdfPath.split(/[\\/]/).pop() : "Planta")),
    pages: (r.pages as PageMeta[]) ?? [],
  };
  const items = ((r.items as Record<string, unknown>[]) ?? []).map((i) => ({
    id: String(i.id),
    name: String(i.name ?? ""),
    kind: i.kind as Kind,
    color: String(i.color ?? ITEM_COLORS[0]),
    group: String(i.group ?? DEFAULT_GROUP),
    materialPrice: Number(i.materialPrice ?? i.unitPrice ?? 0),
    laborPrice: Number(i.laborPrice ?? 0),
    wastePct: Number(i.wastePct ?? 0),
    system: typeof i.system === "string" ? i.system : undefined,
    symbol: typeof i.symbol === "string" ? i.symbol : undefined,
  }));
  const measurements = ((r.measurements as Omit<Measurement, "drawingId">[]) ?? []).map((m) => ({
    ...m,
    drawingId,
  }));
  const { locations, zones } = locationsFromZonesV3(
    ((r.zones as Omit<ZoneV3, "drawingId">[]) ?? []).map((z) => ({ ...z, drawingId })),
  );
  const markup = Number(r.markupPct ?? 0);
  return {
    ...base,
    name: String(r.name ?? base.name),
    unit: (r.unit as Unit) ?? "m",
    currency: String(r.currency ?? "BRL"),
    client: String(r.client ?? ""),
    site: String(r.site ?? ""),
    proposalNumber: String(r.proposalNumber ?? ""),
    estimator: String(r.estimator ?? ""),
    system: String(r.system ?? ""),
    bdi: typeof r.bdi === "number" ? r.bdi : markup ? 1 + markup / 100 : base.bdi,
    extrasPct: typeof r.extrasPct === "number" ? r.extrasPct : base.extrasPct,
    sectionsBy: r.sectionsBy === "grupo" ? "grupo" : "local",
    drawings: pdfPath || measurements.length || zones.length ? [drawing] : [],
    activeDrawingId: pdfPath || measurements.length || zones.length ? drawingId : null,
    items,
    measurements,
    locations,
    zones,
  };
}
