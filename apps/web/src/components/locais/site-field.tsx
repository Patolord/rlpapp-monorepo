import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { useQuery } from "convex/react";
import { Plus } from "lucide-react";
import { useState } from "react";

import type { PickedCustomer } from "@/components/ordens-servico/customer-picker";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { pickedSite, type SiteOption } from "@/lib/engenharia/sites";

import { SiteFormDialog } from "./site-form-dialog";

const NONE = "none";

export type SiteChoice = {
  /** `undefined` enquanto carrega ou sem cliente. */
  sites: SiteOption[] | undefined;
  site: SiteOption | null;
  siteId: Id<"maintenanceSites"> | undefined;
  /** O endereço da visita: o digitado, o do local ou o do cadastro do cliente. */
  address: string;
  /** Um registro novo só sai depois de saber em qual local, se há mais de um. */
  settled: boolean;
  choose: (siteId: Id<"maintenanceSites"> | null) => void;
  typeAddress: (address: string | null) => void;
};

/**
 * O local de uma visita, preventiva ou plano. Com `saved`, parte do que o
 * registro já tem; sem ele, o único local do cliente já vem escolhido.
 */
export function useSiteChoice(
  customer: { _id: Id<"customers">; address?: string } | null,
  {
    saved,
    initialSiteId,
  }: {
    saved?: { siteId: Id<"maintenanceSites"> | null; address: string | null };
    initialSiteId?: Id<"maintenanceSites">;
  } = {}
): SiteChoice {
  const sites = useQuery(
    api.maintenanceSites.listOptions,
    customer ? { customerId: customer._id } : "skip"
  );
  const [chosenId, setChosenId] = useState(saved?.siteId ?? initialSiteId ?? null);
  const [typed, setTyped] = useState<string | null>(saved?.address ?? null);
  const site = pickedSite(sites, chosenId, saved === undefined);
  // Há mais de um local, e ainda não se sabe qual: o endereço do cadastro seria palpite.
  const waiting = site === null && (sites?.length ?? 0) > 0;
  return {
    sites,
    site,
    siteId: site?._id,
    address: typed ?? (waiting ? "" : (site?.address ?? customer?.address ?? "")),
    settled: sites !== undefined && (sites.length === 0 || site !== null),
    choose: (siteId) => {
      setChosenId(siteId);
      setTyped(null);
    },
    typeAddress: setTyped,
  };
}

/** Escolhe o local entre os do cliente, ou cadastra um na hora. */
export function SiteField({
  id,
  customer,
  choice,
  emptyLabel = "Escolha o local",
  emptyIsValid = false,
}: {
  id: string;
  customer: PickedCustomer;
  choice: SiteChoice;
  /** O que aparece sem local escolhido. */
  emptyLabel?: string;
  /** Deixa voltar para "sem local escolhido". */
  emptyIsValid?: boolean;
}) {
  const [creating, setCreating] = useState(false);
  const { sites, site } = choice;
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>Local</Label>
      <div className="flex gap-2">
        {sites?.length === 0 ? (
          <p id={id} className="flex-1 self-center text-sm text-muted-foreground">
            Primeiro local deste cliente: criamos com o nome dele e o endereço abaixo.
          </p>
        ) : (
          <Select
            value={site?._id ?? NONE}
            disabled={sites === undefined}
            onValueChange={(value) =>
              choice.choose(value === NONE ? null : (value as Id<"maintenanceSites">))
            }
          >
            <SelectTrigger id={id} className="min-w-0 flex-1">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {site === null || emptyIsValid ? (
                <SelectItem value={NONE}>
                  {sites === undefined ? "Carregando…" : emptyLabel}
                </SelectItem>
              ) : null}
              {sites?.map((option) => (
                <SelectItem key={option._id} value={option._id}>
                  {option.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Button
          type="button"
          variant="outline"
          className="h-10"
          onClick={() => setCreating(true)}
        >
          <Plus />
          Novo local
        </Button>
      </div>
      {creating ? (
        <SiteFormDialog
          customer={customer}
          onSaved={choice.choose}
          onClose={() => setCreating(false)}
        />
      ) : null}
    </div>
  );
}
