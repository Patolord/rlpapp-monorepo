import { useEffect, useRef } from "react";
import App from "./App";
import { openWebWorkspaceById } from "./lib/files";
import { closePdf } from "./lib/session";
import { emptyProject } from "./lib/types";
import { configureWebHost, type WebHostConfig } from "./lib/webHost";
import { getActiveWebWorkspace, resetWebWorkspaceSession } from "./lib/webWorkspace";
import { useStore } from "./store";
import "./web.css";

export type { WebHostConfig, WebHostUser } from "./lib/webHost";

export interface TakeoffWebAppProps {
  /** Host bindings (Clerk JWT, active Convex URL, router callbacks). */
  host: WebHostConfig;
  /** Cloud workspace ID to open, or null to start an unsaved takeoff. */
  workspaceId: string | null;
}

/**
 * Full-viewport web clone of the RLP Takeoff desktop application, designed to
 * mount cleanly inside `apps/web` without modifying global ERP styles.
 */
export function TakeoffWebApp({ host, workspaceId }: TakeoffWebAppProps) {
  const hostRef = useRef(host);
  hostRef.current = host;

  // Register a stable proxy synchronously before child effects run so
  // `App`'s startup restoreAccount/refreshCatalog/refreshAgentStatus immediately see web mode.
  configureWebHost({
    get convexUrl() {
      return hostRef.current.convexUrl;
    },
    get webUrl() {
      return hostRef.current.webUrl;
    },
    get assetBaseUrl() {
      return hostRef.current.assetBaseUrl;
    },
    getJwt: (force) => hostRef.current.getJwt(force),
    getUser: () => hostRef.current.getUser(),
    onWorkspaceChange: (id) => hostRef.current.onWorkspaceChange?.(id),
    onBackToProjects: () => hostRef.current.onBackToProjects?.(),
    // read from the host each time: undefined when it gives none, and the editor then polls
    get watchAgentPass() {
      return hostRef.current.watchAgentPass;
    },
    get watchActiveAgentPass() {
      return hostRef.current.watchActiveAgentPass;
    },
  });

  useEffect(() => {
    return () => {
      closePdf();
      resetWebWorkspaceSession();
      useStore.getState().resetProject(emptyProject(), null);
      configureWebHost(null);
    };
  }, []);

  useEffect(() => {
    if (!workspaceId) {
      if (getActiveWebWorkspace() !== null) {
        closePdf();
        resetWebWorkspaceSession();
        useStore.getState().resetProject(emptyProject(), null);
      }
      return;
    }
    if (getActiveWebWorkspace()?.id === workspaceId) return;
    void openWebWorkspaceById(workspaceId);
  }, [workspaceId]);

  return (
    <div className="takeoff-workspace h-screen w-screen overflow-hidden">
      <App />
    </div>
  );
}
