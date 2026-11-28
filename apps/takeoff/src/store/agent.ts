import {
  connectDevBridge,
  DEFAULT_AGENT_PORT,
  resetAgentToken,
  startAgentServer,
  stopAgentServer,
} from "../lib/agent/bridge";
import { acceptAi, aiStats, rejectAi } from "../lib/aiReview";
import { isTauri } from "../lib/platform";
import { locationOf } from "../lib/types";
import { errorMessage, readPref, type Slice, writePref } from "./shared";

export interface AgentServerState {
  status: "off" | "starting" | "on" | "error";
  /** MCP endpoint a client connects to, while on. */
  url: string | null;
  /** Bearer token the client sends; null in browser dev mode. */
  token: string | null;
  error: string | null;
}

/**
 * The AI agent: the local MCP server it connects through and the review of what it marked
 * (lib/agent, lib/aiReview). Its memory is in store/agentMemory.ts.
 */
export interface AgentSlice {
  agentServer: AgentServerState;
  /** Loopback port of the MCP server (remembered per machine). */
  agentPort: number;
  /** "Agente de IA" dialog: connection and memory. */
  agentDialogOpen: boolean;
  /** Structured AI review panel ("Revisar por local"). */
  aiReviewOpen: boolean;
  /** Dim markings outside the active review local on the canvas while reviewing. */
  aiReviewIsolate: boolean;
  /** Active location key in the AI review panel (locationId or "" for "Sem local"). */
  aiReviewSectionKey: string | null;

  setAgentDialogOpen(open: boolean): void;
  setAiReviewOpen(open: boolean): void;
  setAiReviewIsolate(isolate: boolean): void;
  setAiReviewSectionKey(key: string | null): void;
  setAgentPort(port: number): void;
  /** At launch: the cached memory, and the server brought back when it was left on. */
  restoreAgent(): Promise<void>;
  startAgent(): Promise<void>;
  stopAgent(): Promise<void>;
  /** A new token; clients configured with the old one stop working. */
  renewAgentToken(): Promise<void>;

  /** Accept pending AI suggestions: the given ones (with their kit groups), or all of them. */
  acceptAiSuggestions(ids?: string[]): void;
  /** Discard pending AI suggestions: the given ones (with their kit groups), or all of them. */
  rejectAiSuggestions(ids?: string[]): void;
}

const OFF: AgentServerState = { status: "off", url: null, token: null, error: null };

export const createAgentSlice: Slice<AgentSlice> = (set, get) => {
  return {
    agentServer: OFF,
    agentPort: readPref("agentPort", DEFAULT_AGENT_PORT),
    agentDialogOpen: false,
    aiReviewOpen: false,
    aiReviewIsolate: true,
    aiReviewSectionKey: null,

    setAgentDialogOpen: (agentDialogOpen) => set({ agentDialogOpen }),

    setAiReviewOpen: (aiReviewOpen) => {
      const { aiReviewIsolate, aiReviewSectionKey, zoneFilter } = get();
      if (aiReviewOpen) {
        set({
          aiReviewOpen: true,
          ...(aiReviewIsolate && aiReviewSectionKey !== null
            ? { zoneFilter: aiReviewSectionKey }
            : {}),
        });
      } else {
        set({
          aiReviewOpen: false,
          ...(aiReviewIsolate && aiReviewSectionKey !== null && zoneFilter === aiReviewSectionKey
            ? { zoneFilter: null }
            : {}),
        });
      }
    },

    setAiReviewIsolate: (aiReviewIsolate) => {
      const { aiReviewOpen, aiReviewSectionKey, zoneFilter } = get();
      if (aiReviewIsolate) {
        set({
          aiReviewIsolate: true,
          ...(aiReviewOpen && aiReviewSectionKey !== null
            ? { zoneFilter: aiReviewSectionKey }
            : {}),
        });
      } else {
        set({
          aiReviewIsolate: false,
          ...(aiReviewSectionKey !== null && zoneFilter === aiReviewSectionKey
            ? { zoneFilter: null }
            : {}),
        });
      }
    },

    setAiReviewSectionKey: (aiReviewSectionKey) => {
      const { aiReviewOpen, aiReviewIsolate, zoneFilter } = get();
      set({
        aiReviewSectionKey,
        ...(aiReviewOpen && aiReviewIsolate
          ? { zoneFilter: aiReviewSectionKey }
          : aiReviewSectionKey === null && aiReviewIsolate && zoneFilter !== null
            ? { zoneFilter: null }
            : {}),
      });
    },

    setAgentPort: (port) => {
      const agentPort = Math.min(65535, Math.max(1024, Math.round(port) || DEFAULT_AGENT_PORT));
      writePref("agentPort", agentPort);
      set({ agentPort });
    },

    restoreAgent: async () => {
      await get().loadAgentMemoryCache();
      if (!isTauri()) {
        const dev = connectDevBridge();
        if (dev) set({ agentServer: { status: "on", url: dev.url, token: null, error: null } });
        return;
      }
      if (readPref("agentEnabled", false)) await get().startAgent();
    },

    startAgent: async () => {
      if (get().agentServer.status === "starting") return;
      set({ agentServer: { ...OFF, status: "starting" } });
      try {
        const { url, token } = await startAgentServer(get().agentPort);
        writePref("agentEnabled", true);
        set({ agentServer: { status: "on", url, token, error: null } });
      } catch (e) {
        set({ agentServer: { ...OFF, status: "error", error: errorMessage(e) } });
      }
    },

    stopAgent: async () => {
      writePref("agentEnabled", false);
      try {
        await stopAgentServer();
        set({ agentServer: OFF });
      } catch (e) {
        // the listener may still be bound: say so instead of showing it off (starting it
        // again stops the old one first, so the state can be recovered from the dialog)
        set({
          agentServer: {
            ...OFF,
            status: "error",
            error: `não foi possível desligar (${errorMessage(e)}); o agente pode continuar ligado até o app fechar`,
          },
        });
      }
    },

    renewAgentToken: async () => {
      const wasOn = get().agentServer.status === "on";
      try {
        // the listener checks the token it was started with. It is stopped before the token
        // changes, so whatever fails afterwards the old token no longer opens anything
        if (wasOn) {
          await stopAgentServer();
          set({ agentServer: OFF });
        }
        const token = await resetAgentToken();
        if (wasOn) {
          await get().startAgent();
          if (get().agentServer.status !== "on") {
            set({ status: "Novo token gerado, mas o agente não voltou a ligar: veja o motivo" });
            return;
          }
        } else {
          set({ agentServer: { ...get().agentServer, token } });
        }
        set({ status: "Novo token gerado: atualize a configuração do agente" });
      } catch (e) {
        set({
          status: `Token não foi trocado: ${errorMessage(e)}${wasOn ? " (o agente ficou desligado)" : ""}`,
        });
      }
    },

    acceptAiSuggestions: (ids) => {
      const before = get().project;
      get().commit((p) => acceptAi(p, ids));
      if (get().project !== before) {
        const remaining = aiStats(get().project).pending;
        const { aiReviewIsolate, aiReviewSectionKey, zoneFilter } = get();
        const done = remaining === 0;
        set({
          status: done ? "Revisão da IA concluída — sugestões aceitas" : "Sugestões da IA aceitas",
          ...(done
            ? {
                aiReviewOpen: false,
                aiReviewSectionKey: null,
                ...(aiReviewIsolate &&
                aiReviewSectionKey !== null &&
                zoneFilter === aiReviewSectionKey
                  ? { zoneFilter: null }
                  : {}),
              }
            : {}),
        });
        get().syncAgentReviewStats();
      }
    },

    rejectAiSuggestions: (ids) => {
      const before = get().project;
      get().commit((p) => rejectAi(p, ids));
      if (get().project === before) return;
      const gone = new Set(
        [...before.measurements, ...before.zones]
          .map((x) => x.id)
          .filter(
            (id) =>
              !get().project.measurements.some((m) => m.id === id) &&
              !get().project.zones.some((z) => z.id === id),
          ),
      );
      // the location filter goes with its location, as when markings are deleted by hand
      const { zoneFilter, project, aiReviewIsolate, aiReviewSectionKey } = get();
      const remaining = aiStats(project).pending;
      const done = remaining === 0;
      const nextZoneFilter =
        done && aiReviewIsolate && aiReviewSectionKey !== null && zoneFilter === aiReviewSectionKey
          ? null
          : zoneFilter && !locationOf(project, zoneFilter)
            ? null
            : zoneFilter;
      set({
        selection: get().selection.filter((id) => !gone.has(id)),
        zoneFilter: nextZoneFilter,
        ...(done ? { aiReviewOpen: false, aiReviewSectionKey: null } : {}),
        status: `${gone.size} ${gone.size === 1 ? "sugestão da IA descartada" : "sugestões da IA descartadas"}`,
      });
      get().syncAgentReviewStats();
    },
  };
};
