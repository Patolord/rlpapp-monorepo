import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";

/** Seção recolhível da lista do mapa, com a contagem no título. */
export function PanelSection({
  id,
  title,
  count,
  quiet = false,
  open,
  onOpenChange,
  children,
}: {
  id?: string;
  title: string;
  count: number;
  /** Seção secundária: título sem peso, para não disputar com as outras. */
  quiet?: boolean;
  /** Controla a seção de fora; sem isso, ela começa aberta e cuida de si. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <Collapsible
      id={id}
      {...(open === undefined ? { defaultOpen: true } : { open, onOpenChange })}
      className="border-b border-border last:border-b-0"
    >
      <CollapsibleTrigger className="group flex w-full items-center gap-2 px-3 py-2.5 text-left outline-none hover:bg-muted focus-visible:bg-muted">
        <span
          className={cn(
            "flex-1 text-[13px]",
            quiet ? "font-medium text-muted-foreground" : "font-semibold"
          )}
        >
          {title}
        </span>
        <span className="text-xs font-medium tabular-nums text-muted-foreground">{count}</span>
        <ChevronDown className="size-4 text-muted-foreground transition-transform duration-200 group-data-panel-open:rotate-180 motion-reduce:transition-none" />
      </CollapsibleTrigger>
      <CollapsibleContent>{children}</CollapsibleContent>
    </Collapsible>
  );
}
