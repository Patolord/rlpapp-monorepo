import { api } from "@rlpapp/backend/convex/_generated/api";
import { LoadingState } from "@rlpapp/ui/web";
import { Link } from "@tanstack/react-router";
import { useQuery } from "convex/react";
import { ArrowLeft, Printer } from "lucide-react";

import { ServiceOrderReport } from "@/components/ordens-servico/service-order-report";
import { Button, buttonVariants } from "@/components/ui/button";

import { CustomerPageClosed, CustomerPageShell } from "./customer-page-shell";

/** O relatório de uma visita, aberto a partir da página do cliente. */
export function CustomerVisitPage({ token, orderId }: { token: string; orderId: string }) {
  const visit = useQuery(api.customerPages.visit, { token, orderId });
  return (
    <CustomerPageShell>
      {visit === undefined ? (
        <LoadingState />
      ) : visit === null ? (
        <CustomerPageClosed />
      ) : (
        <>
          <div className="flex items-center justify-between gap-3 print:hidden">
            <Link
              to="/cliente/$token"
              params={{ token }}
              className={buttonVariants({ variant: "ghost" })}
            >
              <ArrowLeft />
              Voltar
            </Link>
            <Button variant="outline" onClick={() => window.print()}>
              <Printer />
              Imprimir ou PDF
            </Button>
          </div>
          <ServiceOrderReport order={visit} />
        </>
      )}
    </CustomerPageShell>
  );
}
