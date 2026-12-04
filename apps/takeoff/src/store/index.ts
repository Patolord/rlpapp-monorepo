/**
 * Application state (zustand), split into slices by concern. Every slice sees the whole state:
 * `commit` in the project slice re-derives duct/VRF/weight items, the view slice resets the
 * selection when the page changes, and so on. Components import `useStore` from here.
 */
import { create } from "zustand";
import { activeDrawing, UNTITLED } from "../lib/types";
import { type AccountSlice, createAccountSlice } from "./account";
import { type AgentSlice, createAgentSlice } from "./agent";
import { type AgentChatSlice, createAgentChatSlice } from "./agentChat";
import {
  type AgentLessonsSlice,
  createAgentLessonsSlice,
  watchReviewCompletion,
} from "./agentLessons";
import { type AgentMemorySlice, createAgentMemorySlice } from "./agentMemory";
import { transcriptKeyOf } from "./agentRunState";
import { type CatalogSlice, createCatalogSlice } from "./catalog";
import { createDuctSlice, type DuctSlice } from "./ducts";
import { createEstimateSlice, type EstimateSlice } from "./estimate";
import { createItemsSlice, type ItemsSlice } from "./items";
import { createProjectSlice, type ProjectSlice } from "./project";
import { createReportSlice, type ReportSlice } from "./report";
import { createRevisionSlice, type RevisionSlice } from "./revisions";
import { createSimilarSlice, type SimilarSlice } from "./similar";
import { createViewSlice, type ViewSlice } from "./view";
import { createVrfSlice, type VrfSlice } from "./vrf";

export type State = AccountSlice &
  AgentSlice &
  AgentChatSlice &
  AgentLessonsSlice &
  AgentMemorySlice &
  ProjectSlice &
  ItemsSlice &
  DuctSlice &
  VrfSlice &
  EstimateSlice &
  CatalogSlice &
  SimilarSlice &
  RevisionSlice &
  ReportSlice &
  ViewSlice;

export const useStore = create<State>()((...a) => ({
  ...createAccountSlice(...a),
  ...createAgentSlice(...a),
  ...createAgentChatSlice(...a),
  ...createAgentLessonsSlice(...a),
  ...createAgentMemorySlice(...a),
  ...createProjectSlice(...a),
  ...createItemsSlice(...a),
  ...createDuctSlice(...a),
  ...createVrfSlice(...a),
  ...createEstimateSlice(...a),
  ...createCatalogSlice(...a),
  ...createSimilarSlice(...a),
  ...createRevisionSlice(...a),
  ...createReportSlice(...a),
  ...createViewSlice(...a),
}));

// compare needs a previous revision: once the drawing in view has none (a replacement undone,
// another drawing shown) the toggle is hidden, so turn it off rather than let it come back alone
let lastTranscriptSessionKey: string | null = null;
useStore.subscribe((s) => {
  if (s.compareRevision && !activeDrawing(s.project)?.revisions?.length) {
    s.setCompareRevision(false);
  }
  const projectKey = transcriptKeyOf(s.project.id);
  const sessionKey = `${s.projectSession}:${projectKey}`;
  if (s.agentPanelOpen && sessionKey !== lastTranscriptSessionKey && !s.agentRunning) {
    lastTranscriptSessionKey = sessionKey;
    void s.loadAgentTranscriptForProject(projectKey);
  }
});

// a review a person completes starts its lessons run, where the company turned that on
watchReviewCompletion(useStore);

/**
 * Whether a takeoff is open, as opposed to the blank start screen: it has a name, a file, a
 * drawing or an item (a takeoff made only with the estimate calculators has no drawing).
 */
export const selectProjectOpen = (s: State): boolean =>
  s.project.name !== UNTITLED ||
  s.project.drawings.length > 0 ||
  s.project.items.length > 0 ||
  s.filePath !== null;

export type { ProjectMeta } from "./project";
export type { RevisionChoice, RevisionRequest } from "./revisions";
export {
  type Calibration,
  KIND_OF_TOOL,
  type PendingZone,
  TOOL_OF_KIND,
  type Tool,
} from "./shared";
export type { SimilarMatch, SimilarPreview } from "./similar";
export type { PanelTab, SystemPanel } from "./view";
export { DRAWER_MIN, SIDEBAR_MIN, useLabelStats } from "./view";
