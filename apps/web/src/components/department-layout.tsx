import { Outlet } from "@tanstack/react-router";

import { AppSidebar } from "@/components/app-sidebar";
import { RoleAreaGate } from "@/components/role-area-gate";
import type { DepartmentArea } from "@/lib/areas";
import { Separator } from "@/components/ui/separator";
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { cn } from "@/lib/utils";

/**
 * Layout padrão das áreas internas (engenharia, compras, estoque, rh, backoffice, configuracoes):
 * gate de acesso por departamento + sidebar + header.
 * `printable` esconde o chrome na impressão (usado pela engenharia).
 * `fullBleed` entrega à página a área de conteúdo inteira, sem a margem e sem
 * rolagem própria: a página ocupa toda a altura que sobra (usado pelo mapa).
 * Sem `area`, só bloqueia qr_operator (páginas pessoais como /conta).
 */
export function DepartmentLayout({
  area,
  printable = false,
  fullBleed = false,
}: {
  area?: DepartmentArea;
  printable?: boolean;
  fullBleed?: boolean;
}) {
  return (
    <RoleAreaGate area={area}>
      <SidebarProvider className="bg-[#f7f8fc]">
        <AppSidebar />
        <SidebarInset className="bg-[#f7f8fc]">
          <header
            className={cn(
              "flex h-16 shrink-0 items-center gap-2 border-b border-slate-100 bg-[#f7f8fc] transition-[height] duration-200 ease-snappy group-has-data-[collapsible=icon]/sidebar-wrapper:h-12",
              printable && "print:hidden"
            )}
          >
            <div className="flex items-center gap-2 px-4">
              <SidebarTrigger className="-ml-1" />
              <Separator orientation="vertical" className="mr-2 h-4" />
            </div>
          </header>
          {fullBleed ? (
            // A caixa absoluta dá à página uma altura definida (o que sobra
            // abaixo do header), qualquer que seja a altura do header.
            <div className="relative min-h-0 flex-1 bg-[#f7f8fc]">
              <div className="absolute inset-0 overflow-auto">
                <Outlet />
              </div>
            </div>
          ) : (
            <div
              className={cn(
                "flex-1 overflow-auto bg-[#f7f8fc] p-4",
                printable && "print:overflow-visible print:bg-white print:p-0"
              )}
            >
              <Outlet />
            </div>
          )}
        </SidebarInset>
      </SidebarProvider>
    </RoleAreaGate>
  );
}
