import type { WatchActivePass, WatchPass } from "./agent/pass/watch";
import { isTauri } from "./platform";

export interface WebHostUser {
  name: string;
  email: string | null;
}

/**
 * Runtime host hooks supplied when RLP Takeoff runs embedded inside the
 * company web app (`apps/web`). Outside that host (Tauri desktop or standalone
 * Vite dev), `getWebHost()` returns null and desktop behavior is unchanged.
 */
export interface WebHostConfig {
  /** Active Convex deployment URL (`https://<name>.convex.cloud`). */
  convexUrl: string;
  /** Origin of the hosting web dashboard (`https://app.rlpeng.com.br`, `http://localhost:3001`, ...). */
  webUrl: string;
  /** Optional prefix for static Takeoff assets (`/logo-rlp.png`, `/fonts/...`, `/templates/...`). */
  assetBaseUrl?: string;
  /** Returns a Clerk JWT for the Convex template (`getToken({ template: "convex" })`). */
  getJwt: (forceRefresh?: boolean) => Promise<string>;
  /** Currently signed-in company user from Clerk/Convex. */
  getUser: () => WebHostUser | null;
  /** Notify the web router when the active cloud workspace changes. */
  onWorkspaceChange?: (workspaceId: string | null) => void;
  /** Return to the cloud takeoff projects list (`/takeoff/app`). */
  onBackToProjects?: () => void;
  /**
   * Follow one pass of the AI agent through the host's reactive Convex client
   * (`takeoffAgentPass.get`). Without it the editor reads the pass again and again.
   */
  watchAgentPass?: WatchPass;
  /**
   * Follow the pass under way for a takeoff (`takeoffAgentPass.active`), for the editor to tell
   * that another tab or session is driving one.
   */
  watchActiveAgentPass?: WatchActivePass;
}

let currentHost: WebHostConfig | null = null;

export function configureWebHost(config: WebHostConfig | null): void {
  currentHost = config;
}

export function getWebHost(): WebHostConfig | null {
  return currentHost;
}

/** Running inside the company web app (Clerk auth + Convex cloud workspaces). */
export function isWebMode(): boolean {
  return !isTauri() && currentHost !== null;
}

/** Resolve a static asset path (logo, report fonts, duct Excel template) for desktop or web host. */
export function assetUrl(path: string): string {
  const base = currentHost?.assetBaseUrl?.replace(/\/+$/, "");
  if (!base) return path;
  const clean = path.startsWith("/") ? path : `/${path}`;
  return `${base}${clean}`;
}
