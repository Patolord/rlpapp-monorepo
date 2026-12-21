import { api } from "@rlpapp/backend/convex/_generated/api";
import { formatDateTime } from "@rlpapp/shared/formatters";
import type { FunctionReturnType } from "convex/server";
import { useQuery } from "convex/react";
import { Clock, ShieldAlert } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatServerOffset, serverClockAlert } from "@/lib/rh/server-clock";

type ServerClockStatus = FunctionReturnType<typeof api.timeClockHoraLegal.status>;
type CheckRow = ServerClockStatus["recent"][number];

const SOURCE_LABEL: Record<NonNullable<CheckRow["source"]>, string> = {
  on_disho: "Observatório Nacional",
  ntp_br: "NTP.br (reserva)",
};

const STATUS_BADGE: Record<CheckRow["status"], { label: string; variant: "success" | "warning" | "destructive" }> = {
  ok: { label: "Dentro do limite", variant: "success" },
  over_tolerance: { label: "Acima de 30 s", variant: "destructive" },
  failed: { label: "Sem leitura", variant: "warning" },
};

function offsetText(row: CheckRow): string {
  if (row.serverOffsetMs === null) return "—";
  const uncertainty =
    row.uncertaintyMs === null ? "" : ` (±${formatServerOffset(row.uncertaintyMs).slice(1)})`;
  return `${formatServerOffset(row.serverOffsetMs)}${uncertainty}`;
}

/** Aviso no topo do painel do ponto quando o relógio do REP-P precisa de atenção. */
export function ServerClockAlert() {
  const status = useQuery(api.timeClockHoraLegal.status, {});
  const message = status ? serverClockAlert(status) : null;
  if (!message) return null;
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm dark:border-amber-900 dark:bg-amber-950/30"
    >
      <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-600" />
      <span>{message}</span>
    </div>
  );
}

/**
 * Relógio do REP-P (Portaria 671, Anexo IX, item 2): a diferença do relógio do
 * servidor para a Hora Legal Brasileira, conferida de hora em hora.
 */
export function ServerClockCard() {
  const status = useQuery(api.timeClockHoraLegal.status, {});
  return (
    <Card>
      <CardHeader className="gap-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <Clock className="size-4" />
          Relógio do REP-P (Hora Legal Brasileira)
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          A hora das marcações é a do servidor. De hora em hora o sistema confere a diferença dele
          para a Hora Legal Brasileira do Observatório Nacional; a Portaria 671 admite no máximo 30
          segundos. O sistema só confere, não ajusta o relógio (por isso o AFD não tem registro de
          ajuste do relógio). O app mostra essa mesma hora, corrigindo o relógio do celular.
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        {status === undefined ? (
          <p className="text-sm text-muted-foreground">Carregando...</p>
        ) : status.last === null ? (
          <p className="text-sm text-muted-foreground">
            Nenhuma conferência ainda. A primeira acontece até uma hora depois da atualização do
            sistema.
          </p>
        ) : (
          <>
            <dl className="grid gap-3 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-muted-foreground">Última leitura</dt>
                <dd className="font-medium tabular-nums">
                  {status.lastMeasured
                    ? `${offsetText(status.lastMeasured)} em ${formatDateTime(status.lastMeasured.checkedAt)}`
                    : "nenhuma"}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Maior diferença (últimas {status.windowCount})</dt>
                <dd className="font-medium tabular-nums">
                  {status.worst ? offsetText(status.worst) : "—"}
                  {status.overToleranceCount > 0 ? ` · ${status.overToleranceCount} acima de 30 s` : ""}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Falhas seguidas</dt>
                <dd className="font-medium tabular-nums">{status.consecutiveFailures}</dd>
              </div>
            </dl>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Quando</TableHead>
                  <TableHead>Fonte</TableHead>
                  <TableHead>Servidor − Hora Legal</TableHead>
                  <TableHead>Situação</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {status.recent.map((row) => (
                  <TableRow key={row.checkedAt}>
                    <TableCell className="tabular-nums">{formatDateTime(row.checkedAt)}</TableCell>
                    <TableCell>{row.source ? SOURCE_LABEL[row.source] : "—"}</TableCell>
                    <TableCell className="tabular-nums">{offsetText(row)}</TableCell>
                    <TableCell>
                      <Badge variant={STATUS_BADGE[row.status].variant} title={row.error ?? undefined}>
                        {STATUS_BADGE[row.status].label}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </>
        )}
      </CardContent>
    </Card>
  );
}
