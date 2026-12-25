import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { LoadingState } from "@rlpapp/ui/web";
import { useQuery } from "convex/react";
import { Plus } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { useCan } from "@/hooks/use-can";
import type { CustomerLinkTab } from "@/lib/engenharia/customer-page";
import { cn } from "@/lib/utils";

import { CustomerLinksTable } from "./customer-links-table";
import { CustomerRequestsList } from "./customer-requests-list";
import { NewCustomerLinkDialog } from "./new-customer-link-dialog";
import { SendCustomerLinkDialog } from "./send-customer-link-dialog";

/** Links das páginas dos clientes e os pedidos que chegam por elas. */
export function CustomerLinksPage({
  tab: chosen,
  onTabChange,
}: {
  tab: CustomerLinkTab | undefined;
  onTabChange: (tab: CustomerLinkTab) => void;
}) {
  const links = useQuery(api.customerLinks.list, {});
  const requests = useQuery(api.customerLinks.requests, {});
  const canWrite = useCan("ordens.write");
  const [creating, setCreating] = useState(false);
  const [sending, setSending] = useState<Id<"customerLinks"> | null>(null);

  if (links === undefined || requests === undefined) return <LoadingState />;

  const waiting = requests.open.length;
  const tab = chosen ?? (waiting > 0 ? "pedidos" : "links");
  const tabs: Array<{ value: CustomerLinkTab; label: string; count: number }> = [
    { value: "links", label: "Links", count: links.filter((link) => link.state === "active").length },
    { value: "pedidos", label: "Pedidos à espera", count: waiting },
  ];
  const linkToSend = links.find((link) => link._id === sending);

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold">Páginas dos clientes</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Pelo link, o cliente acompanha as visitas, o PMOC e os equipamentos dele e pede
            atendimento, sem precisar de login.
          </p>
        </div>
        {canWrite ? (
          <Button onClick={() => setCreating(true)}>
            <Plus />
            Novo link
          </Button>
        ) : null}
      </div>

      <div className="flex flex-wrap gap-2" role="group" aria-label="Ver">
        {tabs.map(({ value, label, count }) => (
          <button
            key={value}
            type="button"
            aria-pressed={tab === value}
            onClick={() => onTabChange(value)}
            className={cn(
              "inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
              tab === value
                ? "border-primary bg-primary text-primary-foreground"
                : "bg-card hover:bg-muted"
            )}
          >
            {label}
            <span
              className={cn(
                "rounded-full px-1.5 text-xs tabular-nums",
                tab === value ? "bg-primary-foreground/20" : "bg-muted"
              )}
            >
              {count}
            </span>
          </button>
        ))}
      </div>

      {tab === "links" ? (
        <CustomerLinksTable links={links} canWrite={canWrite} onSend={setSending} />
      ) : (
        <CustomerRequestsList {...requests} canWrite={canWrite} />
      )}

      {creating ? (
        <NewCustomerLinkDialog
          onCreated={(linkId) => {
            setCreating(false);
            onTabChange("links");
            setSending(linkId);
          }}
          onClose={() => setCreating(false)}
        />
      ) : null}
      {linkToSend?.token ? (
        <SendCustomerLinkDialog
          key={linkToSend._id}
          link={linkToSend}
          token={linkToSend.token}
          onClose={() => setSending(null)}
        />
      ) : null}
    </div>
  );
}
