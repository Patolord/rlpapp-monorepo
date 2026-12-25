import { formatDate } from "@rlpapp/shared/formatters";
import { EmptyState } from "@rlpapp/ui/web";
import { MessageSquareText } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import {
  REQUEST_PROGRESS_LABELS,
  REQUEST_PROGRESS_VARIANT,
  type CustomerPageRequest,
} from "@/lib/engenharia/customer-page";

export function RequestsTab({ requests }: { requests: CustomerPageRequest[] }) {
  if (requests.length === 0) {
    return (
      <div className="rounded-xl border bg-card">
        <EmptyState
          icon={<MessageSquareText />}
          title="Nenhum pedido ainda"
          description="Use Pedir atendimento e acompanhe a resposta aqui."
        />
      </div>
    );
  }
  return (
    <ul className="divide-y rounded-xl border bg-card">
      {requests.map((request) => (
        <li key={request._id} className="space-y-1 px-4 py-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-muted-foreground">
              {[formatDate(request.createdAt), request.equipmentLabel].filter(Boolean).join(" · ")}
            </p>
            <Badge variant={REQUEST_PROGRESS_VARIANT[request.progress]}>
              {REQUEST_PROGRESS_LABELS[request.progress]}
              {request.progress === "scheduled" && request.visitDate
                ? ` para ${formatDate(request.visitDate)}`
                : null}
            </Badge>
          </div>
          <p className="break-words whitespace-pre-wrap">{request.text}</p>
          {request.reply ? (
            <p className="mt-2 rounded-lg bg-muted px-3 py-2 break-words whitespace-pre-wrap">
              <span className="font-medium">RLP Engenharia: </span>
              {request.reply}
            </p>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
