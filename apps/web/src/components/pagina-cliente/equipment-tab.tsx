import { api } from "@rlpapp/backend/convex/_generated/api";
import { formatDate } from "@rlpapp/shared/formatters";
import { EmptyState, LoadingState } from "@rlpapp/ui/web";
import { useQuery } from "convex/react";
import { AirVent } from "lucide-react";

export function EquipmentTab({ token, siteId }: { token: string; siteId: string | undefined }) {
  const equipment = useQuery(api.customerPages.equipment, { token, siteId });
  if (equipment === undefined) return <LoadingState />;
  const items = equipment?.items ?? [];
  const places = [...new Set(items.map((item) => item.place))];
  return (
    <div className="space-y-6">
      {equipment?.chooseSite ? (
        <p className="text-sm text-muted-foreground">
          Escolha um local no topo da página para ver os equipamentos dele.
        </p>
      ) : items.length === 0 ? (
        <div className="rounded-xl border bg-card">
          <EmptyState
            icon={<AirVent />}
            title="Nenhum equipamento cadastrado"
            description="Quando a RLP cadastrar os aparelhos atendidos, eles aparecem aqui."
          />
        </div>
      ) : null}
      {places.map((place) => (
        <section key={place} className="space-y-2">
          {places.length > 1 ? <h2 className="text-sm font-semibold">{place}</h2> : null}
          <ul className="divide-y rounded-xl border bg-card">
            {items
              .filter((item) => item.place === place)
              .map((item) => (
                <li
                  key={item.key}
                  className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3 text-sm"
                >
                  <div className="min-w-0">
                    <p className="font-medium">
                      {[item.tag, item.description].filter(Boolean).join(" · ")}
                    </p>
                    <p className="text-muted-foreground">
                      {[item.environment, item.capacity].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                  <p className="text-muted-foreground">
                    {item.lastCheckedAt
                      ? `Conferido em ${formatDate(item.lastCheckedAt)}`
                      : item.installedAt
                        ? `Instalado em ${formatDate(item.installedAt)}`
                        : null}
                  </p>
                </li>
              ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
