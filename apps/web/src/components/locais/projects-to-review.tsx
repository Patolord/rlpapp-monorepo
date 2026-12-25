import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useCan } from "@/hooks/use-can";
import type { ProjectToReview } from "@/lib/engenharia/sites";

import { HandOverDialog } from "./hand-over-dialog";

/** Obras concluídas ou de clientes já em manutenção. Nada muda sem alguém entregar. */
export function ProjectsToReview({ projects }: { projects: ProjectToReview[] }) {
  const canEditProjects = useCan("obras.write");
  const canWriteOrders = useCan("ordens.write");
  const canHandOver = canEditProjects && canWriteOrders;
  const [handing, setHanding] = useState<ProjectToReview | null>(null);
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Obras concluídas e obras de clientes que já recebem visitas. Entregue as que são prédios
        prontos; as que ainda estão em construção podem ficar como estão.
      </p>
      <div className="overflow-x-auto rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Obra</TableHead>
              <TableHead>Cliente</TableHead>
              <TableHead>Por que está aqui</TableHead>
              {canHandOver ? <TableHead /> : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {projects.map((project) => (
              <TableRow key={project.projectId}>
                <TableCell className="max-w-72">
                  <Link
                    to="/engenharia/obras/$obraSlug"
                    params={{ obraSlug: project.slug ?? project.projectId }}
                    className="block truncate font-medium text-primary hover:underline"
                  >
                    {project.name}
                  </Link>
                  {project.address ? (
                    <span className="block truncate text-xs text-muted-foreground">
                      {project.address}
                    </span>
                  ) : null}
                </TableCell>
                <TableCell className="max-w-56 truncate">
                  {project.customerName ?? "Sem cliente"}
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    {project.status === "completed" ? <Badge variant="muted">Concluída</Badge> : null}
                    {project.customerHasSite ? (
                      <Badge variant="muted">Cliente já em manutenção</Badge>
                    ) : null}
                  </div>
                </TableCell>
                {canHandOver ? (
                  <TableCell className="text-right">
                    <Button size="sm" variant="outline" onClick={() => setHanding(project)}>
                      Entregar
                    </Button>
                  </TableCell>
                ) : null}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {handing ? (
        <HandOverDialog
          project={{
            _id: handing.projectId,
            name: handing.name,
            address: handing.address,
            customer:
              handing.customerId && handing.customerName
                ? { _id: handing.customerId, name: handing.customerName }
                : null,
          }}
          onClose={() => setHanding(null)}
        />
      ) : null}
    </div>
  );
}
