import type { api } from "@rlpapp/backend/convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { ClipboardCheck } from "lucide-react";

type RunDetail = NonNullable<FunctionReturnType<typeof api.takeoffAgent.getRunDetail>>;
export type RunPassPlan = NonNullable<RunDetail["passPlan"]>;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function formatDateTimeBrt(ts: number): string {
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "America/Sao_Paulo",
  }).format(new Date(ts));
}

/** What the approved plan held, in one line. */
export function approvedPlanCounts(plan: NonNullable<RunPassPlan["approvedPlan"]>): string {
  const parts = [
    plural(plan.locations, "local", "locais"),
    plural(plan.disciplines, "disciplina", "disciplinas"),
    plural(plan.inventory, "linha de inventário", "linhas de inventário"),
  ];
  if (plan.notes > 0) {
    parts.push(plural(plan.notes, "deixada de fora com nota", "deixadas de fora com nota"));
  }
  return parts.join(" · ");
}

/** Whether the pass has anything to say about its plan: an approval or a plan sent back. */
export function hasPassPlanHistory(plan: RunPassPlan | null): plan is RunPassPlan {
  return plan !== null && (plan.approvedAt !== null || plan.revisions > 0);
}

/** The plan of the pass a run belongs to: what the user approved, and what they sent back. */
export function AiRunPassPlan({ plan }: { plan: RunPassPlan }) {
  return (
    <div className="space-y-2 rounded-lg border bg-card p-3.5 text-xs">
      <h3 className="flex items-center gap-1.5 font-semibold text-foreground">
        <ClipboardCheck className="size-3.5" /> Plano da passada
      </h3>

      {plan.approvedAt === null ? (
        <p className="text-muted-foreground">O plano ainda não foi aprovado.</p>
      ) : (
        <div className="space-y-1.5">
          <p className="text-muted-foreground">
            Aprovado em {formatDateTimeBrt(plan.approvedAt)} (BRT)
            {plan.approvedPlan && ` · ${approvedPlanCounts(plan.approvedPlan)}`}
          </p>
          {plan.approvedPlan?.summary ? (
            <p className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words rounded bg-muted/50 px-2.5 py-2 text-foreground">
              {plan.approvedPlan.summary}
            </p>
          ) : (
            <p className="text-muted-foreground">
              O conteúdo do plano não foi guardado nesta aprovação.
            </p>
          )}
        </div>
      )}

      {plan.revisions > 0 && (
        <div className="space-y-1 border-t pt-2">
          <p className="text-muted-foreground">
            {plural(plan.revisions, "pedido de ajuste", "pedidos de ajuste")} no plano
            {plan.lastRevisionAt !== null &&
              ` · último em ${formatDateTimeBrt(plan.lastRevisionAt)} (BRT)`}
          </p>
          {plan.lastRevisionFeedback && (
            <p className="whitespace-pre-wrap break-words border-l-2 border-amber-500/60 pl-2.5 text-foreground">
              {plan.lastRevisionFeedback}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
