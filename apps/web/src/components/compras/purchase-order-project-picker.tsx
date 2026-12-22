import { Combobox } from "@base-ui/react/combobox";
import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { Check, ChevronDown } from "lucide-react";

import {
  matchesPurchaseOrderProject,
  purchaseOrderProjectLabel,
} from "@/lib/compras/purchase-order-project-options";
import { cn } from "@/lib/utils";

type ProjectOption = FunctionReturnType<typeof api.purchaseOrders.projectOptions>[number];

/** Quantas obras a lista mostra de uma vez; a busca acha as demais. */
const VISIBLE_OPTIONS = 50;

/**
 * Obra da OC nova, quando ela é emitida fora da obra (Compras → Ordens de
 * compra): busca pelo número, pelo nome ou pelo cliente entre as obras abertas.
 */
export function PurchaseOrderProjectPicker({
  id,
  value,
  onChange,
}: {
  id?: string;
  value: Id<"projects"> | null;
  onChange: (projectId: Id<"projects"> | null) => void;
}) {
  const options = useQuery(api.purchaseOrders.projectOptions, {});
  const selected = options?.find((option) => option._id === value) ?? null;

  return (
    <Combobox.Root<ProjectOption>
      items={options ?? []}
      value={selected}
      onValueChange={(option) => onChange(option?._id ?? null)}
      itemToStringLabel={purchaseOrderProjectLabel}
      itemToStringValue={(option) => option._id}
      isItemEqualToValue={(a, b) => a._id === b._id}
      filter={matchesPurchaseOrderProject}
      limit={VISIBLE_OPTIONS}
      autoHighlight
    >
      <div className="relative">
        <Combobox.Input
          id={id}
          placeholder={options === undefined ? "Carregando obras…" : "Número ou nome da obra"}
          disabled={options === undefined}
          className="h-10 w-full min-w-0 rounded-md border border-input bg-transparent py-1.5 pr-9 pl-3 text-sm transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30"
        />
        <Combobox.Trigger
          aria-label="Mostrar obras"
          className="absolute top-1/2 right-1 flex size-8 -translate-y-1/2 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          <ChevronDown className="size-4 opacity-50" />
        </Combobox.Trigger>
      </div>
      <Combobox.Portal>
        <Combobox.Positioner sideOffset={4} className="z-[100]">
          <Combobox.Popup className="max-h-80 w-[var(--anchor-width)] min-w-72 origin-(--transform-origin) overflow-y-auto overscroll-contain rounded-md border bg-popover p-1 text-popover-foreground shadow-md transition-[opacity,scale] duration-150 ease-snappy data-[ending-style]:scale-[0.97] data-[ending-style]:opacity-0 data-[starting-style]:scale-[0.97] data-[starting-style]:opacity-0 motion-reduce:scale-100!">
            <Combobox.Empty className="px-2 py-1.5 text-sm text-muted-foreground empty:hidden">
              Nenhuma obra aberta com essa busca.
            </Combobox.Empty>
            <Combobox.List>
              {(option: ProjectOption) => (
                <Combobox.Item
                  key={option._id}
                  value={option}
                  className={cn(
                    "relative flex cursor-default items-start gap-2 rounded-sm py-1.5 pr-2 pl-8 text-sm outline-none select-none",
                    "data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
                  )}
                >
                  <Combobox.ItemIndicator className="absolute top-2 left-2 flex size-3.5 items-center justify-center">
                    <Check className="size-4" />
                  </Combobox.ItemIndicator>
                  <span className="min-w-0">
                    <span className="block truncate">
                      {option.legacyNumber !== null ? (
                        <span className="mr-1.5 font-medium tabular-nums">
                          {option.legacyNumber}
                        </span>
                      ) : null}
                      {option.name}
                    </span>
                    {option.customerName ? (
                      <span className="block truncate text-xs text-muted-foreground">
                        {option.customerName}
                      </span>
                    ) : null}
                  </span>
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}
