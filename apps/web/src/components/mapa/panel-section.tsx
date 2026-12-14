import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";

/** Seção recolhível do painel do mapa, com a contagem no título. */
export function PanelSection({
  title,
  count,
  highlighted = false,
  children,
}: {
  title: string;
  count: number;
  /** Destaca a seção (ex.: quando ela é o que o usuário precisa resolver). */
  highlighted?: boolean;
  children: ReactNode;
}) {
  return (
    <Collapsible
      defaultOpen
      className={cn("border-b border-border last:border-b-0", highlighted && "bg-primary/[0.04]")}
    >
      <CollapsibleTrigger className="group flex w-full items-center gap-2 px-3 py-2.5 text-left outline-none hover:bg-muted focus-visible:bg-muted">
        <span className="flex-1 text-[13px] font-semibold">{title}</span>
        <span className="text-xs font-medium tabular-nums text-muted-foreground">{count}</span>
        <ChevronDown className="size-4 text-muted-foreground transition-transform duration-200 group-data-panel-open:rotate-180 motion-reduce:transition-none" />
      </CollapsibleTrigger>
      <CollapsibleContent>{children}</CollapsibleContent>
    </Collapsible>
  );
}
