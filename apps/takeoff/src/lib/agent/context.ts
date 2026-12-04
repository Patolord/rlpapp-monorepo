/**
 * What the agent tools need from the app, as an interface: the takeoff, the catalog, the
 * drawings' pages (text, pictures, the pixel-based detectors) and the memory. The real one
 * (appContext.ts) binds the store and the open PDFs; tests pass a fake.
 */
import type { CatalogStore } from "../catalog";
import type { Pt } from "../geom";
import type { MagicResult } from "../pdf/magic";
import type { TextBox } from "../pdf/text";
import type { VectorIndex } from "../pdf/vectorsCore";
import type { DocumentText } from "../projectDocuments";
import type { Drawing, Project, ProjectDocument } from "../types";
import type { AgentMemory, AgentMemoryInput, MemoryAdded } from "./memory";
import type { ViewLog } from "./viewLog";

export interface PageSize {
  w: number;
  h: number;
}

export interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PageView {
  /** Encoded image of the region (WebP when supported, else PNG), base64 without `data:` prefix. */
  png: string;
  /** Media type of `png` (defaults to `"image/png"` when omitted). */
  mimeType?: string;
  /** The page-space region the picture covers (the request clamped to the page). */
  region: Region;
  /** Picture pixels per page point. */
  pxPerPt: number;
  /** Spacing of the coordinate grid in page points; 0 when the grid is off. */
  gridStep: number;
}

export interface SimilarHit {
  /** Centre of the match in page points. */
  x: number;
  y: number;
  /** 0..1 similarity to the boxed symbol (1 = the same picture). */
  score: number;
}

/**
 * One drawing's PDF, by 0-based page. Everything here but `lines` reads the rendered page, not
 * its layers.
 */
export interface DrawingDoc {
  sizes: PageSize[];
  /** Positioned text runs; empty when the PDF carries its text as outlines or is a scan. */
  text(page: number): Promise<TextBox[]>;
  /** A picture of a region, with the takeoff's markings and a coordinate grid when asked. */
  view(
    page: number,
    region: Region,
    opts: { maxPx: number; grid: boolean; markings: boolean },
  ): Promise<PageView>;
  /**
   * Outline of the enclosed space around a point (flood fill on the rendered page). With
   * ignoreThin, hairlines (ceiling hatch, text, grid axes) are not walls.
   */
  detectRoom(page: number, seed: Pt, opts?: { ignoreThin?: boolean }): Promise<MagicResult | null>;
  /** Every place on the page that looks like the boxed symbol (image correlation). */
  findSimilar(page: number, box: Region, minScore: number): Promise<SimilarHit[]>;
  /**
   * The page's vector lines, indexed: the same index the canvas snaps a person's clicks to.
   * Null when the PDF carries none for the page (a scan) or they could not be read.
   */
  lines(page: number): Promise<VectorIndex | null>;
}

export interface AgentContext {
  project(): Project;
  /** Apply an edit as one undo step (the store's commit); returning the same project is a no-op. */
  commit(mutate: (p: Project) => Project): void;
  catalog(): CatalogStore;
  /** The drawing's PDF, opened if needed; throws a ToolError when its file cannot be read. */
  doc(drawing: Drawing): Promise<DrawingDoc>;
  /**
   * The text of one of the takeoff's documents (memorial, specification...), page by page.
   * Throws a ToolError when its file cannot be read.
   */
  documentText(document: ProjectDocument): Promise<DocumentText>;
  /** 0-based page shown in the app, the default of tools called without a page. */
  activePage(): number;
  /** The company's memory, fetched now when possible, else the copy cached on this machine. */
  memory(): Promise<AgentMemory>;
  /**
   * Store an entry proposed by the agent for the whole company (it waits as a proposal).
   * Rejects with a message for the user when it cannot be stored (signed out, refused).
   */
  proposeMemory(input: AgentMemoryInput): Promise<MemoryAdded>;
  /** A short line for the app's status bar, so the user sees what the agent is doing. */
  notify(message: string): void;
  /**
   * True when no person is there to approve the plan of a pass (an evaluation run): the
   * checkpoint of request_plan_approval then approves itself. False in everyday use.
   */
  autoApprovePlan(): boolean;
  /**
   * Who is calling the tools: the agent built into the app (its chat panel) or an external
   * client of the local MCP server. Recorded on a plan so its approval continues that agent only.
   */
  readonly origin: "builtin" | "external";
  /** What the agent has looked at closely enough to read, for review_takeoff. */
  readonly seen: ViewLog;
}
