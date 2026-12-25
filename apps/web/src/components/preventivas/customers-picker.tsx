import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { Search } from "lucide-react";
import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { matchesSearch } from "@/lib/engenharia/service-orders";

/** O backend cria até 100 rotinas por vez (`createRoutines`). */
export const MAX_CUSTOMERS = 100;

export type PickableCustomer = {
  _id: Id<"customers">;
  name: string;
  address?: string | null;
};

/** Marca um ou vários clientes; quem já tem rotina aparece avisado. */
export function CustomersPicker({
  customers,
  withRoutine,
  value,
  onChange,
}: {
  customers: PickableCustomer[] | undefined;
  withRoutine: ReadonlySet<string>;
  value: ReadonlySet<Id<"customers">>;
  onChange: (ids: Set<Id<"customers">>) => void;
}) {
  const [search, setSearch] = useState("");
  const shown = useMemo(
    () =>
      (customers ?? [])
        .filter((item) => matchesSearch([item.name, item.address], search))
        .sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
    [customers, search]
  );
  const missing = shown.filter((item) => !withRoutine.has(item._id) && !value.has(item._id));
  const room = MAX_CUSTOMERS - value.size;

  function toggle(id: Id<"customers">) {
    const next = new Set(value);
    if (!next.delete(id)) next.add(id);
    onChange(next);
  }

  return (
    <div className="space-y-2">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Buscar por nome ou endereço"
          aria-label="Buscar cliente"
          autoComplete="off"
          className="pl-8"
        />
      </div>
      <ul className="max-h-56 divide-y overflow-y-auto rounded-md border bg-card">
        {customers === undefined ? (
          <li className="px-3 py-2 text-sm text-muted-foreground">Carregando clientes…</li>
        ) : shown.length === 0 ? (
          <li className="px-3 py-2 text-sm text-muted-foreground">
            Nenhum cliente encontrado. Cadastre em Clientes.
          </li>
        ) : (
          shown.map((customer) => (
            <li key={customer._id}>
              <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-muted">
                <Checkbox
                  checked={value.has(customer._id)}
                  disabled={room <= 0 && !value.has(customer._id)}
                  onCheckedChange={() => toggle(customer._id)}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{customer.name}</span>
                  {customer.address ? (
                    <span className="block truncate text-xs text-muted-foreground">
                      {customer.address}
                    </span>
                  ) : null}
                </span>
                {withRoutine.has(customer._id) ? (
                  <span className="shrink-0 text-xs text-muted-foreground">Já tem rotina</span>
                ) : null}
              </label>
            </li>
          ))
        )}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="text-muted-foreground tabular-nums">
          {value.size === 1 ? "1 cliente escolhido" : `${value.size} clientes escolhidos`}
          {room <= 0 ? " (o máximo por vez)" : null}
        </span>
        {value.size > 0 ? (
          <Button type="button" size="sm" variant="ghost" onClick={() => onChange(new Set())}>
            Limpar
          </Button>
        ) : null}
        {missing.length > 0 && room > 0 ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() =>
              onChange(new Set([...value, ...missing.slice(0, room).map((item) => item._id)]))
            }
          >
            Marcar {Math.min(missing.length, room)} sem rotina
          </Button>
        ) : null}
      </div>
    </div>
  );
}
