import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { Search } from "lucide-react";
import { useState } from "react";

import { Input } from "@/components/ui/input";
import { usePackedQuery } from "@/hooks/use-packed-query";

const MAX_RESULTS = 20;

export function CustomerSearch({
  onSelect,
  disabled,
  freeText,
}: {
  onSelect: (customer: { _id: Id<"customers">; name: string }) => void;
  disabled?: boolean;
  freeText?: { id: string; value: string; onChange: (value: string) => void };
}) {
  const [draft, setDraft] = useState("");
  const search = freeText?.value ?? draft;
  const setSearch = freeText?.onChange ?? setDraft;
  const ready = search.trim().length >= 2;
  const results = usePackedQuery(api.customers.list, ready ? { search, activeOnly: true, limit: MAX_RESULTS } : "skip");

  return (
    <div className="space-y-1">
      <div className="relative">
        <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-slate-400" />
        <Input
          id={freeText?.id}
          aria-label={freeText ? undefined : "Buscar cliente para vincular"}
          placeholder={freeText ? "Nome do cliente" : "Buscar cliente para vincular"}
          value={search}
          disabled={disabled}
          onChange={(event) => setSearch(event.target.value)}
          className="h-9 pl-8"
        />
      </div>
      {freeText ? (
        <p className="text-xs text-muted-foreground">
          Selecione um cadastro ou mantenha apenas o nome.
        </p>
      ) : null}
      {ready && !results?.length ? (
        <p role="status" className="text-xs text-muted-foreground">
          {results ? "Nenhum cliente encontrado." : "Buscando clientes…"}
        </p>
      ) : null}
      {results?.length ? (
        <ul className="max-h-44 overflow-auto">
          {results.map((customer) => (
            <li key={customer._id}>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onSelect(customer)}
                className="w-full rounded-md px-2 py-2 text-left text-sm hover:bg-muted"
              >
                <span className="font-medium">{customer.name}</span>
                {customer.legalName && customer.legalName !== customer.name ? (
                  <span className="block text-xs text-muted-foreground">{customer.legalName}</span>
                ) : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
