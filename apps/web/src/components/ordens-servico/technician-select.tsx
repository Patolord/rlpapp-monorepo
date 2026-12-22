import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { useQuery } from "convex/react";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const NONE = "none";

/** Quem atende: só aparece quem tem o acesso "Atender ordens de serviço no app". */
export function TechnicianSelect({
  id,
  value,
  emptyLabel = "Definir depois",
  onChange,
}: {
  id: string;
  value: Id<"users"> | null;
  emptyLabel?: string;
  onChange: (technicianId: Id<"users"> | null) => void;
}) {
  const technicians = useQuery(api.serviceOrders.technicians, {});
  return (
    <div className="space-y-1">
      <Select
        value={value ?? NONE}
        onValueChange={(next) => onChange(next === NONE ? null : (next as Id<"users">))}
      >
        <SelectTrigger id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>{emptyLabel}</SelectItem>
          {(technicians ?? []).map((technician) => (
            <SelectItem key={technician._id} value={technician._id}>
              {technician.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {technicians?.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          Ninguém atende OS ainda. Libere “Atender ordens de serviço no app” em Configurações,
          Usuários.
        </p>
      ) : null}
    </div>
  );
}
