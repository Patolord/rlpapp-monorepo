import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "convex/react";
import { Pencil, TriangleAlert } from "lucide-react";

import { AuthShell } from "@/components/auth-shell";
import { ProjectShell } from "@/components/engenharia/project-shell";
import { BudgetDialog } from "@/components/engenharia/resultado/budget-dialog";
import { CostTable } from "@/components/engenharia/resultado/cost-table";
import { DisciplineTable } from "@/components/engenharia/resultado/discipline-table";
import { ExpensesCard } from "@/components/engenharia/resultado/expenses-card";
import { GAP_DESCRIPTIONS } from "@/components/engenharia/resultado/labels";
import { ResultSummary } from "@/components/engenharia/resultado/result-summary";
import { PermissionGate } from "@/components/role-area-gate";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useCan } from "@/hooks/use-can";
import { useObraProjectId } from "@/lib/engenharia/obra-context";
import { obraLinkSlug } from "@/lib/engenharia/obra-paths";

export const Route = createFileRoute("/engenharia/obras/$obraSlug/resultado")({
  component: () => (
    <PermissionGate permissions={["resultado.read"]}>
      <ResultadoPage />
    </PermissionGate>
  ),
});

function ResultadoPage() {
  const projectId = useObraProjectId();
  return (
    <AuthShell>
      <ProjectShell projectId={projectId}>
        {(project) => (
          <ResultadoContent
            projectId={projectId as Id<"projects">}
            obraSlug={obraLinkSlug(project)}
          />
        )}
      </ProjectShell>
    </AuthShell>
  );
}

function ResultadoContent({
  projectId,
  obraSlug,
}: {
  projectId: Id<"projects">;
  obraSlug: string;
}) {
  const result = useQuery(api.projectResults.getProject, { projectId });
  const canWrite = useCan("resultado.write");

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-bold">Resultado</h2>
          <p className="text-sm text-muted-foreground">
            O lucro previsto da obra, atualizado a cada compra, contratação ou despesa.
          </p>
        </div>
        {canWrite && result ? (
          <BudgetDialog
            projectId={projectId}
            result={result}
            trigger={
              <Button>
                <Pencil />
                Custo orçado e imposto
              </Button>
            }
          />
        ) : null}
      </div>

      {result === undefined ? (
        <Card className="h-64 animate-pulse" />
      ) : (
        <>
          <ResultSummary result={result} />
          {result.gaps.length > 0 ? (
            <div className="flex gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" />
              <ul className="space-y-1">
                {result.gaps.map((gap) => (
                  <li key={gap}>{GAP_DESCRIPTIONS[gap]}</li>
                ))}
              </ul>
            </div>
          ) : null}
          <CostTable result={result} obraSlug={obraSlug} />
          <DisciplineTable projectId={projectId} />
        </>
      )}
      <ExpensesCard projectId={projectId} />
    </div>
  );
}
