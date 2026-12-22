import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { formatDate } from "@rlpapp/shared";
import { Link } from "@tanstack/react-router";
import { useQuery } from "convex/react";
import { ArrowRight } from "lucide-react";

import { TakeoffSourceBadge } from "@/components/compras/takeoff-source-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

const STATUS_LABELS: Record<string, string> = {
  draft: "Rascunho",
  pricing: "Em precificação",
  quoted: "Cotado",
  approved: "Aprovado",
  archived: "Arquivado",
};

/** Takeoffs da obra, na aba Compras (para quem vê suprimentos). */
export function ProjectTakeoffsCard({
  projectId,
  obraSlug,
}: {
  projectId: Id<"projects">;
  obraSlug: string;
}) {
  const takeoffs = useQuery(api.takeoffs.list, { projectId });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Takeoffs do projeto</CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        {takeoffs === undefined ? (
          <p className="px-6 py-8 text-sm text-muted-foreground">
            Carregando...
          </p>
        ) : takeoffs.length === 0 ? (
          <div className="space-y-3 px-6 py-10 text-center">
            <p className="text-sm text-muted-foreground">
              Nenhum takeoff nesta obra ainda. Crie um no orçamento para
              começar a acompanhar compras.
            </p>
            <Button
              render={
                <Link
                  to="/engenharia/obras/$obraSlug/orcamento"
                  params={{ obraSlug }}
                />
              }
            >
              Ir para orçamento
              <ArrowRight />
            </Button>
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Nome</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Itens</TableHead>
                <TableHead>Atualizado</TableHead>
                <TableHead className="w-28" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {takeoffs.map((t) => (
                <TableRow key={t._id}>
                  <TableCell className="font-medium">
                    <div className="flex flex-wrap items-center gap-2">
                      {t.name}
                      <TakeoffSourceBadge takeoff={t} />
                    </div>
                  </TableCell>
                  <TableCell>
                    {t.status ? (
                      <Badge variant="secondary">
                        {STATUS_LABELS[t.status] ?? t.status}
                      </Badge>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {t.itemCount}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {formatDate(t.updatedAt ?? t.createdAt)}
                  </TableCell>
                  <TableCell>
                    <Button
                      variant="ghost"
                      size="sm"
                      render={
                        <Link
                          to="/engenharia/obras/$obraSlug/orcamento"
                          params={{ obraSlug }}
                        />
                      }
                    >
                      Abrir
                      <ArrowRight />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
