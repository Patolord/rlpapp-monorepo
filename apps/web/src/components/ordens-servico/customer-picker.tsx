import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { Search, X } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { usePackedQuery } from "@/hooks/use-packed-query";
import { Input } from "@/components/ui/input";

export type PickedCustomer = { _id: Id<"customers">; name: string; address?: string };

const MAX_RESULTS = 8;

/** Escolhe um cliente do cadastro digitando parte do nome. */
export function CustomerPicker({
  id,
  value,
  onChange,
}: {
  id: string;
  value: PickedCustomer | null;
  onChange: (customer: PickedCustomer | null) => void;
}) {
  const [search, setSearch] = useState("");
  const term = search.trim();
  const customers = usePackedQuery(
    api.customers.list,
    value === null && term !== "" ? { search: term, activeOnly: true, limit: MAX_RESULTS } : "skip"
  );

  if (value) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-md border bg-card py-1 pr-1 pl-3">
        <span className="min-w-0 truncate text-sm font-medium">{value.name}</span>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-label="Trocar cliente"
          onClick={() => onChange(null)}
        >
          <X />
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-1">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          id={id}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Buscar cliente"
          autoComplete="off"
          className="pl-8"
        />
      </div>
      {term === "" ? null : customers === undefined ? (
        <p className="px-1 text-xs text-muted-foreground">Buscando…</p>
      ) : customers.length === 0 ? (
        <p className="px-1 text-xs text-muted-foreground">
          Nenhum cliente com esse nome. Cadastre em Backoffice, Clientes.
        </p>
      ) : (
        <ul className="overflow-hidden rounded-md border bg-card">
          {customers.map((customer) => (
            <li key={customer._id} className="border-b last:border-b-0">
              <button
                type="button"
                className="w-full px-3 py-2 text-left text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
                onClick={() => {
                  onChange({
                    _id: customer._id,
                    name: customer.name,
                    address: customer.address ?? undefined,
                  });
                  setSearch("");
                }}
              >
                <span className="block truncate font-medium">{customer.name}</span>
                {customer.address ? (
                  <span className="block truncate text-xs text-muted-foreground">
                    {customer.address}
                  </span>
                ) : null}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
