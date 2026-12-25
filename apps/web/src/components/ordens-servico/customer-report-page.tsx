import { api } from "@rlpapp/backend/convex/_generated/api";
import { EmptyState, LoadingState } from "@rlpapp/ui/web";
import { useQuery } from "convex/react";
import { Printer } from "lucide-react";

import { Button } from "@/components/ui/button";
import { WhatsAppContactButton } from "@/components/whatsapp-contact-button";

import { ServiceOrderReport } from "./service-order-report";

/** O relatório como o cliente vê, aberto pelo link e sem login. */
export function CustomerReportPage({ token }: { token: string }) {
  const report = useQuery(api.visitReports.open, { token });
  return (
    <div className="min-h-screen bg-background print:bg-white">
      <header className="border-b bg-card print:hidden">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <img src="/logo.jpg" alt="" className="size-10 rounded-lg object-cover" />
            <p className="text-sm font-semibold">RLP Engenharia</p>
          </div>
          {report ? (
            <Button variant="outline" onClick={() => window.print()}>
              <Printer />
              Imprimir ou PDF
            </Button>
          ) : null}
        </div>
      </header>
      <main className="mx-auto max-w-3xl space-y-4 px-4 py-6 print:p-0">
        {report === undefined ? (
          <LoadingState />
        ) : report === null ? (
          <EmptyState
            title="Este relatório não está disponível"
            description="O link pode ter sido desativado. Fale com a RLP Engenharia para receber outro."
          />
        ) : (
          <ServiceOrderReport order={report} />
        )}
        {report === undefined ? null : (
          <div className="flex justify-center print:hidden">
            <WhatsAppContactButton />
          </div>
        )}
      </main>
    </div>
  );
}
