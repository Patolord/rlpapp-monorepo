import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { competenceLabel, PMOC_FREQUENCY_LABELS } from "@rlpapp/shared/manutencao/pmoc";
import { distinctSiteName } from "@rlpapp/shared/manutencao/sites";
import { EmptyState, LoadingState } from "@rlpapp/ui/web";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery } from "convex/react";
import { Archive, ArchiveRestore, ArrowLeft, Pencil, Plus } from "lucide-react";
import { useState, type ReactNode } from "react";

import { ServiceOrderFormDialog } from "@/components/ordens-servico/service-order-form-dialog";
import { ServiceOrdersTable } from "@/components/ordens-servico/service-orders-table";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useCan } from "@/hooks/use-can";
import type { SiteDetail } from "@/lib/engenharia/sites";
import { runWithToast } from "@/lib/errors";

import { SiteFormDialog } from "./site-form-dialog";

export function SiteDetailPage({ siteId }: { siteId: string }) {
  const id = siteId as Id<"maintenanceSites">;
  const site = useQuery(api.maintenanceSites.get, { siteId: id });
  const setActive = useMutation(api.maintenanceSites.setActive);
  const canWrite = useCan("ordens.write");
  const [dialog, setDialog] = useState<"edit" | "order" | null>(null);

  if (site === undefined) return <LoadingState />;
  if (site === null) return <EmptyState title="Local não encontrado" />;

  const { active } = site;
  const closeDialog = () => setDialog(null);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <Link
            to="/engenharia/locais"
            aria-label="Voltar para os locais"
            className={buttonVariants({ variant: "ghost", size: "icon" })}
          >
            <ArrowLeft />
          </Link>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold">{site.name}</h1>
              {active ? null : <Badge variant="muted">Arquivado</Badge>}
            </div>
            <p className="text-sm text-muted-foreground">
              {[
                distinctSiteName({ customerName: site.customerName, siteName: site.name })
                  ? site.customerName
                  : null,
                site.address ?? "Sem endereço",
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
        </div>
        {canWrite ? (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              onClick={() =>
                void runWithToast(
                  () => setActive({ siteId: id, active: !active }),
                  active ? "Local arquivado" : "Local restaurado",
                  "Não foi possível alterar o local"
                )
              }
            >
              {active ? <Archive /> : <ArchiveRestore />}
              {active ? "Arquivar" : "Restaurar"}
            </Button>
            {active ? (
              <>
                <Button variant="outline" onClick={() => setDialog("edit")}>
                  <Pencil />
                  Editar
                </Button>
                <Button onClick={() => setDialog("order")}>
                  <Plus />
                  Nova OS
                </Button>
              </>
            ) : null}
          </div>
        ) : null}
      </div>

      <dl className="grid gap-4 rounded-xl border bg-card p-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <Fact label="Preventiva">
          {site.routines.length === 0
            ? "Sem rotina"
            : site.routines.map((routine) => (
                <Link
                  key={routine._id}
                  to="/engenharia/preventivas"
                  className="block text-primary hover:underline"
                >
                  {[
                    routine.name,
                    PMOC_FREQUENCY_LABELS[routine.frequency],
                    `dia ${routine.visitDay}`,
                    routine.technicianName ?? "sem técnico",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Link>
              ))}
        </Fact>
        <Fact label="PMOC">
          {site.plans.length === 0
            ? "Sem plano"
            : site.plans.map((plan) => (
                <Link
                  key={plan._id}
                  to="/engenharia/pmoc/$planId"
                  params={{ planId: plan._id }}
                  className="block text-primary hover:underline"
                >
                  {plan.name} · até {competenceLabel(plan.endCompetence)}
                </Link>
              ))}
        </Fact>
        <Fact label="Última visita">
          {site.lastVisitAt
            ? new Date(site.lastVisitAt).toLocaleDateString("pt-BR")
            : "Nenhuma ainda"}
        </Fact>
        <SiteProjects projects={site.projects} />
        {site.notes ? (
          <div className="sm:col-span-2 lg:col-span-4">
            <Fact label="Orientações para o técnico">
              <span className="whitespace-pre-line">{site.notes}</span>
            </Fact>
          </div>
        ) : null}
      </dl>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Equipamentos</h2>
        <SiteEquipmentTable equipment={site.equipment} />
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Visitas</h2>
        {site.orders.length === 0 ? (
          <p className="rounded-xl border border-dashed bg-card px-4 py-6 text-center text-sm text-muted-foreground">
            Nenhuma visita neste local.
          </p>
        ) : (
          <ServiceOrdersTable orders={site.orders} />
        )}
      </section>

      {dialog === "edit" ? <SiteFormDialog site={site} onClose={closeDialog} /> : null}
      {dialog === "order" ? (
        <ServiceOrderFormDialog
          initial={{
            type: "call",
            customer: { _id: site.customerId, name: site.customerName },
            siteId: site._id,
            description: "",
          }}
          onClose={closeDialog}
        />
      ) : null}
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium">{children}</dd>
    </div>
  );
}

/** As obras que entregaram o local, para quem vê obras. */
function SiteProjects({ projects }: { projects: SiteDetail["projects"] }) {
  const release = useMutation(api.maintenanceSites.releaseProject);
  const canEditProjects = useCan("obras.write");
  const canWriteOrders = useCan("ordens.write");
  if (projects.length === 0) return null;
  return (
    <Fact label="Obra que entregou">
      {projects.map((project) => (
        <span key={project._id} className="flex flex-wrap items-baseline gap-x-2">
          <Link
            to="/engenharia/obras/$obraSlug"
            params={{ obraSlug: project.slug ?? project._id }}
            className="text-primary hover:underline"
          >
            {project.name}
          </Link>
          {canEditProjects && canWriteOrders ? (
            <button
              type="button"
              className="text-xs font-normal text-muted-foreground underline-offset-2 hover:underline"
              onClick={() => {
                if (
                  !window.confirm(
                    `Desligar a obra ${project.name} deste local? O local e as visitas continuam; as máquinas da obra deixam de aparecer aqui.`
                  )
                ) {
                  return;
                }
                void runWithToast(
                  () => release({ projectId: project._id }),
                  "Obra desligada do local",
                  "Não foi possível desligar a obra"
                );
              }}
            >
              Desligar
            </button>
          ) : null}
        </span>
      ))}
    </Fact>
  );
}

function SiteEquipmentTable({ equipment }: { equipment: SiteDetail["equipment"] }) {
  if (equipment.length === 0) {
    return (
      <p className="rounded-xl border border-dashed bg-card px-4 py-6 text-center text-sm text-muted-foreground">
        Nenhum equipamento. Eles vêm do plano de PMOC e da obra que entregou o local.
      </p>
    );
  }
  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Equipamento</TableHead>
            <TableHead>Ambiente</TableHead>
            <TableHead>Capacidade</TableHead>
            <TableHead>Nº de série</TableHead>
            <TableHead>Instalado em</TableHead>
            <TableHead>PMOC</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {equipment.map((item) => (
            <TableRow key={item.planEquipmentId ?? item.projectEquipmentId}>
              <TableCell className="font-medium">{item.description}</TableCell>
              <TableCell>{item.environment ?? "–"}</TableCell>
              <TableCell>{item.capacity ?? "–"}</TableCell>
              <TableCell className="tabular-nums">{item.serialNumber ?? "–"}</TableCell>
              <TableCell className="tabular-nums">
                {item.installedAt ? new Date(item.installedAt).toLocaleDateString("pt-BR") : "–"}
              </TableCell>
              <TableCell>
                {item.tag ?? <span className="text-muted-foreground">Fora do plano</span>}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
