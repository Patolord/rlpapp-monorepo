import { Link } from "@tanstack/react-router";
import { Building2, ChevronsUpDown, Gauge, HardHat, type LucideIcon } from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import {
  WEB_AREA_DESCRIPTIONS,
  WEB_AREA_HOMES,
  WEB_AREA_LABELS,
  type WebArea,
} from "@/lib/web-areas";
import { cn } from "@/lib/utils";

const AREA_LOOK: Record<WebArea, { icon: LucideIcon; tile: string }> = {
  diretoria: { icon: Gauge, tile: "bg-slate-900 text-white" },
  engenharia: { icon: HardHat, tile: "bg-primary text-primary-foreground" },
  escritorio: { icon: Building2, tile: "bg-slate-200 text-slate-700" },
};

function AreaTile({ area }: { area: WebArea }) {
  const { icon: Icon, tile } = AREA_LOOK[area];
  return (
    <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-md", tile)}>
      <Icon className="size-4 text-current!" />
    </span>
  );
}

/** Área em que a pessoa está e, para quem usa mais de uma, o menu para trocar. */
export function WebAreaSwitcher({ area, areas }: { area: WebArea; areas: WebArea[] }) {
  const label = (
    <span className="grid min-w-0 flex-1 text-left leading-tight">
      <span className="text-[11px] text-slate-500">Área</span>
      <span className="truncate text-sm font-semibold text-slate-900">
        {WEB_AREA_LABELS[area]}
      </span>
    </span>
  );

  // Uma área só: diz onde a pessoa está, sem um menu que não leva a lugar nenhum.
  if (areas.length < 2) {
    return (
      <div className="flex items-center gap-2 px-2 py-1.5 group-data-[collapsible=icon]:px-0">
        <AreaTile area={area} />
        <span className="min-w-0 group-data-[collapsible=icon]:hidden">{label}</span>
      </div>
    );
  }

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <SidebarMenuButton
                size="lg"
                className="border border-slate-200 group-data-[collapsible=icon]:border-transparent"
              />
            }
            aria-label={`Trocar de área. Você está em ${WEB_AREA_LABELS[area]}`}
          >
            <AreaTile area={area} />
            {label}
            <ChevronsUpDown className="text-slate-400" />
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-72 p-1">
            <DropdownMenuGroup>
              <DropdownMenuLabel>Trocar de área</DropdownMenuLabel>
              {areas.map((option) => (
                <DropdownMenuItem
                  key={option}
                  render={<Link to={WEB_AREA_HOMES[option]} />}
                  className={cn("gap-3", option === area && "bg-slate-50")}
                  aria-current={option === area ? "true" : undefined}
                >
                  <AreaTile area={option} />
                  <span className="grid min-w-0 flex-1 leading-tight">
                    <span className="font-semibold">{WEB_AREA_LABELS[option]}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {WEB_AREA_DESCRIPTIONS[option]}
                    </span>
                  </span>
                  {option === area ? (
                    <span className="text-xs text-muted-foreground">Atual</span>
                  ) : null}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
