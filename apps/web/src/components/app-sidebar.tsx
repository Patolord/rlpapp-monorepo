import { api } from "@rlpapp/backend/convex/_generated/api";
import { UserButton } from "@clerk/tanstack-react-start";
import { Link, useRouterState } from "@tanstack/react-router";
import { formatDisplayName } from "@rlpapp/shared";
import { ROLE_LABELS, type Role } from "@rlpapp/shared/auth/permissions";
import type { ScreenKey } from "@rlpapp/shared/auth/screens";
import { resolveHomePath } from "@/lib/areas";
import { useWebArea } from "@/hooks/use-web-area";
import { WEB_AREA_HOMES, webMenu } from "@/lib/web-areas";
import { WebAreaSwitcher } from "@/components/web-area-switcher";
import { useQuery } from "convex/react";
import {
  ChartNoAxesColumn,
  Building2,
  CalendarClock,
  ChevronsUpDown,
  ClipboardCheck,
  ClipboardList,
  FileText,
  FileSignature,
  FolderKanban,
  HandCoins,
  HardHat,
  LayoutDashboard,
  LayoutList,
  Link2,
  Map as MapIcon,
  MapPinned,
  Package,
  Receipt,
  Ruler,
  ReceiptText,
  Scale,
  ShoppingCart,
  Truck,
  UserPlus,
  Users,
  UsersRound,
  Warehouse,
  ArrowLeftRight,
  Shield,
  Banknote,
  Bot,
  Clock,
  House,
  Wind,
  Wallet,
  Wrench,
  Compass,
  SlidersHorizontal,
  Snowflake,
  Sparkles,
  Tags,
  MessageCircle,
  type LucideIcon,
} from "lucide-react";

import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from "@/components/ui/sidebar";

// Ícone de cada tela do menu. Quais telas entram em cada área, e com que nome,
// está em `lib/web-areas.ts`; quem as abre, no mapa de telas.
const SCREEN_ICONS: Partial<Record<ScreenKey, LucideIcon>> = {
  "diretoria.painel": LayoutDashboard,
  "engenharia.inicio": House,
  "engenharia.obras": Building2,
  "engenharia.equipes": UsersRound,
  "engenharia.medicoes": Ruler,
  "engenharia.resultados": ChartNoAxesColumn,
  "engenharia.mapa": MapIcon,
  "engenharia.contratos": FileText,
  "engenharia.ordens": Wrench,
  "engenharia.locais": MapPinned,
  "engenharia.preventivas": CalendarClock,
  "engenharia.orcamentosReparo": HandCoins,
  "engenharia.pmoc": ClipboardCheck,
  "engenharia.paginas_clientes": Link2,
  "atendimentos.conversas": MessageCircle,
  "orcamentos.quadro": FolderKanban,
  "orcamentos.propostas": FileSignature,
  "compras.painel": ShoppingCart,
  "compras.ordens": ReceiptText,
  "compras.materiais": Package,
  "compras.fornecedores": Truck,
  "compras.takeoffs": ClipboardList,
  "compras.cotacoes": Scale,
  "compras.precos": Receipt,
  "compras.revisao": ClipboardList,
  "estoque.central": Warehouse,
  "estoque.movimentacoes": ArrowLeftRight,
  "estoque.etiquetas": Tags,
  "financeiro.caixa": Wallet,
  "rh.folha": Banknote,
  "rh.funcionarios": Users,
  "rh.ponto": Clock,
  "backoffice.clientes": Users,
  "backoffice.empreiteiros": HardHat,
  "takeoff.app": Compass,
  "takeoff.dutos": Wind,
  "takeoff.vrf": Snowflake,
  "takeoff.gerais": SlidersHorizontal,
  "takeoff.ia": Sparkles,
  "configuracoes.usuarios": UserPlus,
  "configuracoes.telas": LayoutList,
  "configuracoes.privacidade": Shield,
  "conta.inicio": House,
  "conta.agentes": Bot,
};

/** "Compras, Estoque" ou "Compras +2": acessos do usuário em uma linha. */
function describeRoles(roles: readonly Role[] | undefined): string {
  if (!roles || roles.length === 0) return "";
  const labels = roles.map((role) => ROLE_LABELS[role]);
  if (labels.length <= 2) return labels.join(", ");
  return `${labels[0]} +${labels.length - 1}`;
}

function NavUser({ name, roles }: { name?: string; roles?: readonly Role[] }) {
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <div className="flex items-center gap-3 rounded-lg px-2 py-2 group-data-[collapsible=icon]:justify-center">
          <UserButton
            appearance={{
              elements: {
                userButtonTrigger: "focus:shadow-none",
                userButtonAvatarBox: "size-9",
              },
            }}
          />
          <div className="grid min-w-0 flex-1 leading-tight group-data-[collapsible=icon]:hidden">
            <span className="truncate text-sm font-semibold text-slate-800">
              {name ?? "Conta"}
            </span>
            <span className="truncate text-xs text-slate-500" title={roles?.map((r) => ROLE_LABELS[r]).join(", ")}>
              {describeRoles(roles)}
            </span>
          </div>
          <ChevronsUpDown className="size-4 shrink-0 text-slate-400 group-data-[collapsible=icon]:hidden" />
        </div>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

export function AppSidebar({ ...props }: React.ComponentProps<typeof Sidebar>) {
  const routerState = useRouterState();
  const currentPath = routerState.location.pathname;
  const currentUser = useQuery(api.users.getCurrentUser);
  const webArea = useWebArea(currentUser);

  function isActive(to: string, exact?: boolean) {
    if (exact) return currentPath === to;
    return currentPath === to || currentPath.startsWith(to + "/");
  }

  // O logo leva ao começo da área; quem só tem uma vai para a página inicial dela
  // (RH, Compras...).
  const homePath = !currentUser || !webArea
    ? currentPath
    : webArea.areas.length > 1
      ? WEB_AREA_HOMES[webArea.area]
      : resolveHomePath(currentUser);
  const navGroups = webArea ? webMenu(webArea.area, currentUser) : [];

  return (
    <Sidebar collapsible="icon" variant="floating" {...props}>
      <SidebarHeader className="py-3">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" render={
                <Link to={homePath} />
              }>
              <img
                src="/logo.jpg"
                alt="RLP Engenharia"
                className="aspect-square size-10 rounded-lg object-cover"
              />
              <div className="grid flex-1 text-left leading-tight">
                <span className="truncate text-base font-bold tracking-tight group-hover/menu-button:text-sidebar-accent-foreground group-data-active/menu-button:text-sidebar-accent-foreground">
                  RLP Engenharia
                </span>
                <span className="truncate text-xs text-sidebar-foreground/70 group-hover/menu-button:text-sidebar-accent-foreground group-data-active/menu-button:text-sidebar-accent-foreground">
                  Sistema ERP
                </span>
              </div>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
        {webArea ? <WebAreaSwitcher {...webArea} /> : null}
      </SidebarHeader>
      <SidebarContent>
        {navGroups.map((group) => (
          <SidebarGroup key={group.key}>
            {group.label ? (
              <SidebarGroupLabel className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                {group.label}
              </SidebarGroupLabel>
            ) : null}
            <SidebarGroupContent>
              <SidebarMenu>
                {group.items.map((item) => {
                  const Icon = SCREEN_ICONS[item.key] ?? LayoutList;
                  return (
                    <SidebarMenuItem key={item.key}>
                      <SidebarMenuButton
                        render={<Link to={item.to} />}
                        tooltip={item.label}
                        isActive={isActive(item.to, item.exact)}
                      >
                        <Icon />
                        <span>{item.label}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>
      <SidebarFooter className="border-t border-slate-100">
        <NavUser
          name={currentUser?.name ? formatDisplayName(currentUser.name) : undefined}
          roles={currentUser?.roles}
        />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
