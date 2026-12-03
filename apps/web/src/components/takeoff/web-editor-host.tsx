import { api } from "@rlpapp/backend/convex/_generated/api";
import { useAuth } from "@clerk/tanstack-react-start";
import { env } from "@rlpapp/env/web";
import { useNavigate } from "@tanstack/react-router";
import { useConvex, useQuery } from "convex/react";
import { Loader2 } from "lucide-react";
import { type ComponentType, useEffect, useMemo, useRef, useState } from "react";
import type { TakeoffWebAppProps, WebHostConfig } from "takeoff/web";
import { getErrorMessage } from "@/lib/errors";
import { watchActiveAgentPass, watchAgentPass } from "./agent-pass-watch";

/**
 * Client-only bridge that lazy-loads `takeoff/web` (pdfjs-dist, Canvas, ExcelJS,
 * AI SDK) exclusively in the browser and binds it to the active Clerk session,
 * Convex deployment URL, and TanStack Router.
 */
export function TakeoffWebEditorHost({ workspaceId }: { workspaceId: string | null }) {
  const { getToken } = useAuth();
  const currentUser = useQuery(api.users.getCurrentUser);
  const navigate = useNavigate();
  // the dashboard's reactive client: the editor follows the agent's pass through it
  const convex = useConvex();

  const [Editor, setEditor] = useState<ComponentType<TakeoffWebAppProps> | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const userRef = useRef(currentUser);
  userRef.current = currentUser;
  const getTokenRef = useRef(getToken);
  getTokenRef.current = getToken;

  useEffect(() => {
    if (import.meta.env.SSR) return;
    let active = true;
    void import("takeoff/web")
      .then((mod) => {
        if (active) setEditor(() => mod.TakeoffWebApp);
      })
      .catch((err) => {
        if (active) {
          setLoadError(getErrorMessage(err, String(err)));
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const host = useMemo<WebHostConfig>(
    () => ({
      convexUrl: env.VITE_CONVEX_URL,
      webUrl: typeof window !== "undefined" ? window.location.origin : "https://app.rlpeng.com.br",
      assetBaseUrl: "/takeoff-assets",
      getJwt: async (forceRefresh) => {
        const token = await getTokenRef.current({
          template: "convex",
          skipCache: forceRefresh,
        });
        if (!token) {
          throw new Error("Sessão expirada: recarregue a página para entrar novamente.");
        }
        return token;
      },
      getUser: () => {
        const u = userRef.current;
        if (!u) return null;
        return {
          name: u.name || u.email || "Conta da empresa",
          email: u.email ?? null,
        };
      },
      onWorkspaceChange: (nextId) => {
        if (!nextId) {
          void navigate({ to: "/takeoff/app" });
          return;
        }
        void navigate({
          to: "/takeoff/app/$workspaceId",
          params: { workspaceId: nextId },
          replace: true,
        });
      },
      onBackToProjects: () => {
        void navigate({ to: "/takeoff/app" });
      },
      watchAgentPass: (...args) => watchAgentPass(convex, ...args),
      watchActiveAgentPass: (...args) => watchActiveAgentPass(convex, ...args),
    }),
    [navigate, convex]
  );

  if (loadError) {
    return (
      <div className="flex h-screen w-screen flex-col items-center justify-center gap-3 bg-slate-50 px-6 text-center">
        <h1 className="text-lg font-semibold text-slate-900">
          Não foi possível carregar o RLP Takeoff Web
        </h1>
        <p className="max-w-md text-sm text-slate-600">{loadError}</p>
        <button
          type="button"
          onClick={() => void navigate({ to: "/takeoff/app" })}
          className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
        >
          Voltar aos projetos
        </button>
      </div>
    );
  }

  if (!Editor || currentUser === undefined) {
    return (
      <div className="flex h-screen w-screen flex-col items-center justify-center gap-3 bg-[#eef3f9] text-[#101a30]">
        <Loader2 className="size-6 animate-spin text-[#2855ad]" />
        <p className="text-sm font-medium">Carregando RLP Takeoff Web…</p>
      </div>
    );
  }

  return <Editor host={host} workspaceId={workspaceId} />;
}
