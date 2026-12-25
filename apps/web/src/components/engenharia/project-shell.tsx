import { useMemo, useState, type ReactNode } from "react";
import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { Link, useRouterState } from "@tanstack/react-router";
import { useQuery } from "convex/react";
import {
  ArrowLeft,
  BarChart3,
  Building2,
  ChevronDown,
  Home,
  Loader2,
  MapPinned,
  Pencil,
  Printer,
  QrCode,
  Sparkles,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useCan } from "@/hooks/use-can";
import { canOpenScreen, getScreen } from "@rlpapp/shared/auth/screens";
import { getUnitState, type GridFloor, type GridUnit } from "@/components/engenharia/building";
import { AiChatPanel } from "@/components/engenharia/ai/ai-chat-panel";
import { AssignTechniciansDialog } from "@/components/engenharia/assign-technicians-dialog";
import { HandOverDialog } from "@/components/locais/hand-over-dialog";
import { ProjectFormDialog } from "@/components/engenharia/project-form-dialog";
import {
  OBRAS_LIST_PATH,
  obraLinkSlug,
} from "@/lib/engenharia/obra-paths";

export type ProjectStatus =
  | "planning"
  | "in_progress"
  | "completed"
  | "paused"
  | "archived";

export type ProjectOverview = {
  _id: Id<"projects">;
  name: string;
  slug: string;
  legacyNumber?: number | null;
  floors: GridFloor[];
  client?: string | null;
  customerId?: Id<"customers"> | null;
  customerName?: string | null;
  /** Local que a obra entregou para a manutenção. */
  maintenanceSiteId?: Id<"maintenanceSites"> | null;
  address?: string | null;
  status?: ProjectStatus | null;
  responsibleId?: Id<"users"> | null;
  responsibleName?: string | null;
  startDate?: number | null;
  endDate?: number | null;
  notes?: string | null;
  createdAt: number;
  totalItems: number;
  installedItems: number;
  hierarchyFloors: number;
  hierarchyEnvironments: number;
  units: GridUnit[];
};

export function ProjectShell({
  projectId,
  children,
}: {
  projectId: string;
  children: (project: ProjectOverview, now: number) => ReactNode;
}) {
  const project = useQuery(api.projects.getOverview, {
    projectId: projectId as Id<"projects">,
  });
  const now = Date.now();

  // Só para o contexto do assistente de IA.
  const canUseAssistant = useCan("assistente.use");
  const outline = useQuery(
    api.projects.getOutline,
    canUseAssistant ? { projectId: projectId as Id<"projects"> } : "skip"
  );

  const aiContext = useMemo(() => {
    if (!project) return "";

    const parts: string[] = [
      `Obra: ${project.legacyNumber ? `#${project.legacyNumber} · ` : ""}${project.name}`,
      project.customerName ? `Cliente: ${project.customerName}` : "",
      `Equipamentos previstos: ${project.totalItems}, instalados: ${project.installedItems}`,
    ];

    if (outline && outline.towers.length > 0) {
      if (outline.systems.length > 0) {
        parts.push(
          `Sistemas existentes: ${outline.systems
            .map((s) => `"${s.name}"${s.type ? ` (${s.type})` : ""}`)
            .join(", ")}`
        );
      }
      parts.push("--- Hierarquia atual ---");
      for (const tower of outline.towers) {
        parts.push(`Torre: "${tower.name}"`);
        for (const floor of tower.floors) {
          const envNames = floor.environments
            .map((e) => {
              const size: string[] = [];
              if (e.colSpan && e.colSpan > 1)
                size.push(`${e.colSpan} colunas`);
              if (e.rowSpan && e.rowSpan > 1) size.push(`${e.rowSpan} andares`);
              return `"${e.name}" (${e.equipmentCount} equip.${
                size.length ? `, ${size.join(", ")}` : ""
              })`;
            })
            .join(", ");
          parts.push(
            `  ${floor.label} (nº ${floor.number}): ${envNames || "sem ambientes"}`
          );
        }
      }
    } else if (project.floors.length > 0) {
      parts.push(
        `Andares (legado): ${project.floors
          .map((f) => `${f.number} (${f.label})`)
          .join(", ")}`
      );
    }

    return parts.filter(Boolean).join("\n");
  }, [project, outline]);

  if (project === undefined) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <Loader2 className="size-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (project === null) {
    return (
      <div className="mx-auto max-w-lg py-12 text-center">
        <Building2 className="mx-auto mb-4 size-12 text-muted-foreground" />
        <h1 className="text-2xl font-bold">Obra não encontrada</h1>
        <p className="mt-2 text-muted-foreground">
          Esta obra pode ter sido removida.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
          <Button render={<Link to="/app" />}>
            <Home />
            Voltar à tela inicial
          </Button>
          <Button variant="outline" render={<Link to={OBRAS_LIST_PATH} />}>
            <ArrowLeft />
            Voltar para obras
          </Button>
        </div>
      </div>
    );
  }

  return (
    <ProjectShellLayout
      project={project}
      now={now}
      aiContext={aiContext}
    >
      {children}
    </ProjectShellLayout>
  );
}

const AI_PANEL_STORAGE_KEY = "engenharia.aiPanel.open";

function ProjectShellLayout({
  project,
  now,
  aiContext,
  children,
}: {
  project: ProjectOverview;
  now: number;
  aiContext: string;
  children: (project: ProjectOverview, now: number) => ReactNode;
}) {
  const [aiOpen, setAiOpen] = useState<boolean>(() => {
    if (typeof window === "undefined") return true;
    return window.localStorage.getItem(AI_PANEL_STORAGE_KEY) !== "false";
  });

  function setAiOpenPersist(next: boolean) {
    setAiOpen(next);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(AI_PANEL_STORAGE_KEY, String(next));
    }
  }

  const [metricsOpen, setMetricsOpen] = useState(false);
  const canEdit = useCan("obras.write");
  const canManage = useCan("obras.gestao");
  const canUseAssistant = useCan("assistente.use");
  const canSeeSites = useCan("ordens.read");
  const canWriteSites = useCan("ordens.write");
  const [handingOver, setHandingOver] = useState(false);

  const pending = project.totalItems - project.installedItems;
  const pct =
    project.totalItems === 0
      ? 0
      : Math.round((project.installedItems / project.totalItems) * 100);
  const overdue = project.units.filter(
    (u) => getUnitState(u, now).overdue
  ).length;
  const slug = obraLinkSlug(project);

  return (
    <div
      className={cn(
        "mx-auto max-w-7xl space-y-6",
        canUseAssistant && aiOpen && "lg:pr-116"
      )}
    >
      <div>
        <Button
          variant="ghost"
          size="sm"
          className="mb-2 -ml-2"
          render={<Link to={OBRAS_LIST_PATH} />}
        >
          <ArrowLeft />
          Obras
        </Button>

        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-64 flex-1 space-y-1">
            <div className="flex items-center gap-3">
              <h1 className="text-2xl font-bold">{project.name}</h1>
              {project.legacyNumber && (
                <span className="rounded-full border px-2.5 py-0.5 text-xs font-semibold tabular-nums">
                  #{project.legacyNumber}
                </span>
              )}
              <span className="hidden items-center gap-1.5 rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium tabular-nums sm:flex">
                <span className="text-primary">{pct}%</span>
                <span className="text-muted-foreground">·</span>
                <span className="text-green-700">{project.installedItems}</span>
                <span className="text-muted-foreground">/</span>
                <span>{project.totalItems}</span>
              </span>
            </div>
            <p className="text-sm text-muted-foreground">
              {project.customerName && (
                <>
                  {project.customerName}
                  {" · "}
                </>
              )}
              {project.hierarchyFloors > 0
                ? `${project.hierarchyFloors} andar${project.hierarchyFloors === 1 ? "" : "es"}`
                : `${project.floors.length} andar${project.floors.length === 1 ? "" : "es"}`}
              {" · "}
              {project.units.length > 0
                ? `${project.units.length} apartamentos`
                : project.hierarchyEnvironments > 0
                  ? `${project.hierarchyEnvironments} ambientes`
                  : "0 apartamentos"}
              {" · "}
              {project.totalItems} equipamentos previstos
            </p>
            {project.notes && (
              <p className="max-w-prose whitespace-pre-line text-sm text-muted-foreground">
                {project.notes}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {canEdit && project.status !== "archived" && (
              <ProjectFormDialog
                project={{
                  _id: project._id,
                  name: project.name,
                  legacyNumber: project.legacyNumber,
                  customerId: project.customerId,
                  customerName: project.customerName,
                  notes: project.notes,
                }}
                trigger={
                  <Button variant="outline" size="sm">
                    <Pencil />
                    Editar
                  </Button>
                }
              />
            )}
            {project.maintenanceSiteId ? (
              canSeeSites && (
                <Button
                  variant="outline"
                  size="sm"
                  render={
                    <Link
                      to="/engenharia/locais/$siteId"
                      params={{ siteId: project.maintenanceSiteId }}
                    />
                  }
                >
                  <MapPinned />
                  Ver na manutenção
                </Button>
              )
            ) : canEdit && canWriteSites && project.status !== "archived" ? (
              <Button variant="outline" size="sm" onClick={() => setHandingOver(true)}>
                <MapPinned />
                Entregar para manutenção
              </Button>
            ) : null}
            <Button
              variant="outline"
              size="icon"
              onClick={() => setMetricsOpen((v) => !v)}
              title="Visualizar métricas"
            >
              <BarChart3 />
            </Button>
            {canManage && <AssignTechniciansDialog projectId={project._id} />}
            <Button
              variant="outline"
              size="sm"
              render={
                <Link
                  to="/engenharia/obras/$obraSlug/qr-codes"
                  params={{ obraSlug: slug }}
                />
              }
            >
              <QrCode />
              QR Codes
            </Button>
            <Button
              variant="outline"
              size="sm"
              render={
                <Link
                  to="/engenharia/obras/$obraSlug/imprimir"
                  params={{ obraSlug: slug }}
                />
              }
            >
              <Printer />
              Imprimir
            </Button>
          </div>
        </div>

        <ObraModuleNav obraSlug={slug} />
      </div>

      {handingOver && (
        <HandOverDialog
          project={{
            _id: project._id,
            name: project.name,
            address: project.address ?? null,
            customer:
              project.customerId && project.customerName
                ? { _id: project.customerId, name: project.customerName }
                : null,
          }}
          onClose={() => setHandingOver(false)}
        />
      )}

      {metricsOpen && (
        <ProgressSummary
          installed={project.installedItems}
          pending={pending}
          overdue={overdue}
          pct={pct}
          onCollapse={() => setMetricsOpen(false)}
        />
      )}

      {children(project, now)}

      {canUseAssistant && !aiOpen && (
        <Button
          size="lg"
          className="fixed bottom-6 right-6 z-40 rounded-full shadow-lg"
          onClick={() => setAiOpenPersist(true)}
        >
          <Sparkles />
          Assistente IA
        </Button>
      )}
      {canUseAssistant && (
        <AiChatPanel
          projectId={project._id}
          context={aiContext}
          open={aiOpen}
          onOpenChange={setAiOpenPersist}
        />
      )}
    </div>
  );
}

// Cada aba aparece para quem tem a permissão da funcionalidade (a página
// usaria queries que o backend negaria).
const OBRA_MODULES: {
  /** Aba e tela `obra.<key>` do mapa de telas, que diz o nome e quem abre. */
  key: "hub" | "predio" | "orcamento" | "contratos" | "medicoes" | "resultado" | "compras" | "estoque" | "documentos" | "servicos";
  to:
    | "/engenharia/obras/$obraSlug"
    | "/engenharia/obras/$obraSlug/predio"
    | "/engenharia/obras/$obraSlug/orcamento"
    | "/engenharia/obras/$obraSlug/contratos"
    | "/engenharia/obras/$obraSlug/medicoes"
    | "/engenharia/obras/$obraSlug/resultado"
    | "/engenharia/obras/$obraSlug/compras"
    | "/engenharia/obras/$obraSlug/estoque"
    | "/engenharia/obras/$obraSlug/documentos"
    | "/engenharia/obras/$obraSlug/servicos";
  match: "exact" | "prefix";
}[] = [
  {
    key: "hub",
    to: "/engenharia/obras/$obraSlug" as const,
    match: "exact" as const,
  },
  {
    key: "predio",
    to: "/engenharia/obras/$obraSlug/predio" as const,
    match: "prefix" as const,
  },
  {
    key: "orcamento",
    to: "/engenharia/obras/$obraSlug/orcamento" as const,
    match: "prefix" as const,
  },
  {
    key: "contratos",
    to: "/engenharia/obras/$obraSlug/contratos" as const,
    match: "prefix" as const,
  },
  {
    key: "medicoes",
    to: "/engenharia/obras/$obraSlug/medicoes" as const,
    match: "prefix" as const,
  },
  {
    key: "resultado",
    to: "/engenharia/obras/$obraSlug/resultado" as const,
    match: "prefix" as const,
  },
  {
    key: "compras",
    to: "/engenharia/obras/$obraSlug/compras" as const,
    match: "prefix" as const,
  },
  {
    key: "estoque",
    to: "/engenharia/obras/$obraSlug/estoque" as const,
    match: "prefix" as const,
  },
  {
    key: "documentos",
    to: "/engenharia/obras/$obraSlug/documentos" as const,
    match: "prefix" as const,
  },
  {
    key: "servicos",
    to: "/engenharia/obras/$obraSlug/servicos" as const,
    match: "prefix" as const,
  },
];

function ObraModuleNav({ obraSlug }: { obraSlug: string }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const currentUser = useQuery(api.users.getCurrentUser);
  const base = `/engenharia/obras/${obraSlug}`;
  const modules = OBRA_MODULES.filter((mod) =>
    canOpenScreen(currentUser, `obra.${mod.key}`, "web")
  );

  function isActive(mod: (typeof modules)[number]) {
    if (mod.match === "exact") {
      return pathname === base || pathname === `${base}/`;
    }
    return pathname.startsWith(`${base}/${mod.key}`);
  }

  return (
    <nav
      aria-label="Módulos da obra"
      className="mt-4 flex flex-wrap gap-x-1 gap-y-1 border-b"
    >
      {modules.map((mod) => {
        const active = isActive(mod);
        return (
          <Link
            key={mod.key}
            to={mod.to}
            params={{ obraSlug }}
            className={cn(
              "-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors",
              active
                ? "border-foreground text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground"
            )}
            aria-current={active ? "page" : undefined}
          >
            {getScreen(`obra.${mod.key}`).label}
          </Link>
        );
      })}
    </nav>
  );
}

/**
 * Resumo compacto de progresso da obra: uma barra com a porcentagem instalada e
 * contadores inline, em vez de quatro cartões grandes de métricas.
 */
function ProgressSummary({
  installed,
  pending,
  overdue,
  pct,
  onCollapse,
}: {
  installed: number;
  pending: number;
  overdue: number;
  pct: number;
  onCollapse: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-lg border bg-card px-4 py-3 shadow-sm">
      <div className="flex min-w-40 flex-1 items-center gap-3">
        <span className="text-2xl font-bold tabular-nums text-primary">
          {pct}%
        </span>
        <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
          <div
            className="h-full w-full rounded-full bg-primary transition-transform duration-300 ease-snappy motion-reduce:transition-none"
            style={{ transform: `translateX(${pct - 100}%)` }}
          />
        </div>
      </div>
      <div className="flex items-center gap-x-4 text-sm">
        <SummaryStat label="Instalados" value={installed} className="text-green-700" />
        <SummaryStat label="Pendentes" value={pending} />
        <SummaryStat
          label="Em atraso"
          value={overdue}
          className={overdue > 0 ? "text-red-600" : undefined}
        />
      </div>
      <button
        type="button"
        onClick={onCollapse}
        className="ml-auto rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
        title="Minimizar métricas"
      >
        <ChevronDown className="size-4 rotate-180" />
      </button>
    </div>
  );
}

function SummaryStat({
  label,
  value,
  className,
}: {
  label: string;
  value: number;
  className?: string;
}) {
  return (
    <span className="flex items-baseline gap-1.5">
      <span className={cn("font-bold tabular-nums", className)}>{value}</span>
      <span className="text-muted-foreground">{label}</span>
    </span>
  );
}
