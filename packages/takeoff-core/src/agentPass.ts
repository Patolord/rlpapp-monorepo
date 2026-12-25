/** What the AI agent's pass over a takeoff leaves in the project: its reading, plan and reviews. */
import type { Region } from "./geom";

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
