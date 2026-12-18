import { api } from "@rlpapp/backend/convex/_generated/api";
import { MISSED_MONTHLY_ALERT } from "@rlpapp/shared/rh/missedRequests";
import { useQuery } from "convex/react";
import { AlertTriangle } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { MONTH_LABELS } from "@rlpapp/shared/rh/payrollLabels";

/**
 * Alerta ao lado de um horário informado: quantos esquecimentos a pessoa já
 * tem no mês. Só aparece a partir do segundo; destaca a partir do alerta.
 */
export function MonthMissedBadge({ count }: { count: number }) {
  if (count < 2) return null;
  return (
    <Badge variant={count >= MISSED_MONTHLY_ALERT ? "warning" : "muted"} className="ml-2 align-middle">
      {count}º esquecimento no mês
    </Badge>
  );
}

/**
 * Esquecimentos de cada pessoa no mês: horários que ela informou (pendentes,
 * aprovados ou recusados) e os que o RH incluiu. Quem chega a
 * `MISSED_MONTHLY_ALERT` aparece em destaque.
 */
export function MonthMissedCard({ year, month }: { year: number; month: number }) {
  const data = useQuery(api.timeClock.getMonthMissedCounts, { year, month });
  const alerted = data?.people.filter((person) => person.total >= MISSED_MONTHLY_ALERT) ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">
          Esquecimentos em {MONTH_LABELS[month - 1]?.toLowerCase()} de {year}
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          Horários que a pessoa não marcou: informados por ela no app (com justificativa) ou
          incluídos pelo RH. Alerta a partir de {MISSED_MONTHLY_ALERT} no mês.
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        {data === undefined ? (
          <p className="text-muted-foreground">Carregando...</p>
        ) : data.people.length === 0 ? (
          <p className="text-sm text-muted-foreground">Ninguém esqueceu de marcar neste mês.</p>
        ) : (
          <>
            {alerted.length > 0 ? (
              <p className="flex items-center gap-2 text-sm text-amber-700 dark:text-amber-400">
                <AlertTriangle className="size-4 shrink-0" />
                {alerted.length === 1
                  ? `${alerted[0]!.personName} chegou a ${alerted[0]!.total} esquecimentos no mês.`
                  : `${alerted.length} pessoas com ${MISSED_MONTHLY_ALERT} ou mais esquecimentos no mês.`}
              </p>
            ) : null}
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Pessoa</TableHead>
                  <TableHead className="text-right">Esquecimentos</TableHead>
                  <TableHead className="text-right">Dias</TableHead>
                  <TableHead className="text-right">Informados</TableHead>
                  <TableHead className="text-right">Recusados</TableHead>
                  <TableHead className="text-right">Incluídos pelo RH</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.people.map((person) => (
                  <TableRow key={person.userId}>
                    <TableCell className="font-medium">{person.personName}</TableCell>
                    <TableCell className="text-right">
                      {person.total >= MISSED_MONTHLY_ALERT ? (
                        <Badge variant="warning" className="tabular-nums">
                          {person.total}
                        </Badge>
                      ) : (
                        <span className="tabular-nums">{person.total}</span>
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{person.days}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {person.informed}
                      {person.pending > 0 ? (
                        <span className="text-xs text-muted-foreground">
                          {" "}
                          ({person.pending} aguardando)
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{person.rejected}</TableCell>
                    <TableCell className="text-right tabular-nums">{person.includedByRh}</TableCell>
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
