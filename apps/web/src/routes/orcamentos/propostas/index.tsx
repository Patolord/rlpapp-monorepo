import { api } from "@rlpapp/backend/convex/_generated/api";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "convex/react";

import { AuthShell } from "@/components/auth-shell";
import { ProposalList } from "@/components/comercial/proposal-list";
import { PermissionGate } from "@/components/role-area-gate";
import { Card } from "@/components/ui/card";

export const Route = createFileRoute("/orcamentos/propostas/")({
  component: () => (
    <PermissionGate permissions={["contratos.read"]}>
      <AuthShell>
        <PropostasPage />
      </AuthShell>
    </PermissionGate>
  ),
});

function PropostasPage() {
  const proposals = useQuery(api.clientProposals.list, {});
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold">Propostas</h1>
        <p className="text-sm text-muted-foreground">
          Cada orçamento enviado pelo Takeoff vira uma proposta. Quando o cliente aprova, ela vira
          obra sem redigitar nada.
        </p>
      </div>
      {proposals ? <ProposalList proposals={proposals} /> : <Card className="h-64 animate-pulse" />}
    </div>
  );
}
