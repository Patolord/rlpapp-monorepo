import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { lazy, Suspense, useEffect } from "react";
import { AboutDialog } from "./components/AboutDialog";
import { AgentDialog } from "./components/AgentDialog";
import { AgentPanel } from "./components/AgentPanel";
import { AgentQuestionsCard } from "./components/AgentQuestions";
import { AiReviewBar } from "./components/AiReviewBar";
import { AiReviewLessons } from "./components/AiReviewLessons";
import { AiReviewPanel } from "./components/AiReviewPanel";
import { CalibrateDialog } from "./components/CalibrateDialog";
import { CatalogPalette } from "./components/CatalogPalette";
import { CatalogSettingsDialog } from "./components/CatalogSettingsDialog";
import { DuctDialog } from "./components/DuctDialog";
import { EstimateDialog } from "./components/EstimateDialog";
import { FilesPanel } from "./components/FilesPanel";
import { KitPicker } from "./components/KitPicker";
import { KitsDialog } from "./components/KitsDialog";
import { LegendDialog } from "./components/LegendDialog";
import { NewProjectDialog } from "./components/NewProjectDialog";
import { PageStrip } from "./components/PageStrip";
import { PanelDivider } from "./components/PanelDivider";
import { RevisionDialog } from "./components/RevisionDialog";
import { SelectionBar } from "./components/SelectionBar";
import { SendBudgetDialog } from "./components/SendBudgetDialog";
import { SheetPage } from "./components/SheetPage";
import { Sidebar } from "./components/Sidebar";
import { SimilarPreviewBar } from "./components/SimilarPreviewBar";
import { SpecialtyDrawer } from "./components/SpecialtyDrawer";
import { StatusBar } from "./components/StatusBar";
import { ToolRail } from "./components/ToolRail";
import { TopBar } from "./components/TopBar";
import { Viewer } from "./components/Viewer";
import { VrfBrandsDialog } from "./components/VrfBrandsDialog";
import { VrfDialog } from "./components/VrfDialog";
import { WeightsDialog } from "./components/WeightsDialog";
import { Welcome } from "./components/Welcome";
import { ZoneDialog } from "./components/ZoneDialog";
import { useHotkeys } from "./hotkeys";
import {
  autosave,
  confirmDiscard,
  noticeExternalChange,
  openDroppedWebFiles,
  openPdfFiles,
  openProjectFile,
  syncViewerWithDrawing,
} from "./lib/files";
import { isTauri } from "./lib/platform";
import { useDoc } from "./lib/session";
import { checkForUpdate } from "./lib/updater";
import { isWebMode } from "./lib/webHost";
import { selectProjectOpen, useStore } from "./store";

/** The cutout report dialog and its planner load in a chunk of their own. */
const ReportDialog = lazy(() =>
  import("./components/ReportDialog").then((m) => ({ default: m.ReportDialog })),
);

export default function App() {
  useHotkeys();
  const numPages = useDoc((s) => s.numPages);

  // keep the page metadata array in sync with the opened document
  useEffect(() => {
    if (numPages) useStore.getState().ensurePages(numPages);
  }, [numPages]);

  // undo/redo of a revision replacement changes the active drawing's PDF: follow it
  useEffect(() => syncViewerWithDrawing(), []);

  // the takeoff file may live in a synced folder: say so when another machine changed it
  useEffect(() => {
    const onFocus = () => void noticeExternalChange();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  // native file drop (Tauri delivers real paths) or HTML5 drag-and-drop in web mode
  useEffect(() => {
    if (isTauri()) {
      let unlisten: (() => void) | undefined;
      getCurrentWebview()
        .onDragDropEvent((event) => {
          if (event.payload.type !== "drop") return;
          const paths = event.payload.paths;
          const pdfs = paths.filter((p) => /\.pdf$/i.test(p));
          const proj = paths.find((p) => /\.takeoff\.json$/i.test(p));
          if (proj) void openProjectFile(proj);
          else if (pdfs.length > 0) void openPdfFiles(pdfs);
        })
        .then((u) => {
          unlisten = u;
        })
        .catch(() => {});
      return () => unlisten?.();
    }
    if (!isWebMode()) return;
    const onDragOver = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes("Files")) {
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      }
    };
    const onDrop = (e: DragEvent) => {
      const files = e.dataTransfer?.files;
      if (!files || files.length === 0) return;
      e.preventDefault();
      void openDroppedWebFiles(Array.from(files));
    };
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("drop", onDrop);
    };
  }, []);

  // material catalog: local cache, then the company app as the signed-in account (offline or
  // signed out, the cache stays in use)
  useEffect(() => {
    const { loadCatalog, restoreAccount } = useStore.getState();
    void Promise.all([loadCatalog(), restoreAccount()])
      .then(() => {
        // signed out: wait for the user to sign in (signing in refreshes the catalog)
        const { account, refreshCatalog, refreshAgentMemory, refreshAgentStatus } =
          useStore.getState();
        if (account.status !== "signedIn") return 0;
        // the AI agent's memory and built-in status follow the account
        void refreshAgentMemory();
        void refreshAgentStatus();
        return refreshCatalog();
      })
      .catch((e) => console.warn("catalog refresh failed", e));
  }, []);

  // AI agent: the cached copy of its memory, and the local MCP server when it was left on
  // (see lib/agent); the company's memory arrives with the account, below
  useEffect(() => {
    void useStore
      .getState()
      .restoreAgent()
      .catch((e) => console.warn("agent restore failed", e));
  }, []);

  // look for a new version once, shortly after launch (no-op outside Tauri)
  useEffect(() => {
    const id = window.setTimeout(() => void checkForUpdate(), 4000);
    return () => window.clearTimeout(id);
  }, []);

  // ask before closing the window/tab with unsaved changes
  useEffect(() => {
    if (isTauri()) {
      let unlisten: (() => void) | undefined;
      getCurrentWindow()
        .onCloseRequested(async (event) => {
          if (!(await confirmDiscard())) event.preventDefault();
        })
        .then((u) => {
          unlisten = u;
        })
        .catch(() => {});
      return () => unlisten?.();
    }
    if (!isWebMode()) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!useStore.getState().dirty) return;
      e.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  // crash-safe autosave
  useEffect(() => {
    const id = window.setInterval(() => void autosave().catch(() => {}), 15_000);
    return () => window.clearInterval(id);
  }, []);

  // clear transient status messages
  const status = useStore((s) => s.status);
  const sidebarOpen = useStore((s) => s.sidebarOpen);
  // the start screen has nothing to list or price: no side panel until a takeoff is open
  const projectOpen = useStore(selectProjectOpen);
  // the Planilha page takes the drawing's place; the drawing stays mounted under it
  const sheetOpen = useStore((s) => s.workspace === "sheet") && projectOpen;
  useEffect(() => {
    if (!status) return;
    const id = window.setTimeout(() => useStore.getState().setStatus(null), 6000);
    return () => window.clearTimeout(id);
  }, [status]);

  return (
    <div className="relative flex h-full flex-col">
      <TopBar />
      <div className="flex min-h-0 flex-1">
        {projectOpen && <FilesPanel />}
        {!sheetOpen && <ToolRail />}
        {!sheetOpen && <PageStrip />}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="relative min-h-0 flex-1">
            <Viewer />
            {sheetOpen && <SheetPage />}
            {!numPages && <Welcome />}
            <SimilarPreviewBar />
            <AiReviewBar />
            <AiReviewLessons />
            <AiReviewPanel />
            <AgentQuestionsCard />
            <KitPicker />
            <SelectionBar />
            <CalibrateDialog />
            <ZoneDialog />
            <LegendDialog />
            <RevisionDialog />
          </div>
          {!sheetOpen && <SpecialtyDrawer />}
        </div>
        {projectOpen && <PanelDivider />}
        {projectOpen && sidebarOpen && <Sidebar />}
        <AgentPanel />
      </div>
      <StatusBar />
      <CatalogPalette />
      <AboutDialog />
      <AgentDialog />
      <NewProjectDialog />
      <EstimateDialog />
      <KitsDialog />
      <WeightsDialog />
      <CatalogSettingsDialog />
      <SendBudgetDialog />
      <DuctDialog />
      <VrfDialog />
      <VrfBrandsDialog />
      <Suspense fallback={null}>
        <ReportDialog />
      </Suspense>
    </div>
  );
}
