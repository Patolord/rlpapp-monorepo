import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { useMutation } from "convex/react";
import { useState } from "react";
import { toast } from "sonner";

import { Switch } from "@/components/ui/switch";
import { getErrorMessage } from "@/lib/errors";
import { noticeStateLabel } from "@/lib/rh/live-location";
import { cn } from "@/lib/utils";

/** O que a lista "Quem bate ponto" sabe de cada pessoa sobre a localização em serviço. */
export type LocationSharingPerson = {
  userId: Id<"users">;
  name: string;
  clocksIn: boolean;
  sharesLocation: boolean;
  /** Quando a pessoa deu ciência do aviso atual; `null` se ainda não leu. */
  locationNoticeAt: number | null;
};

/**
 * Célula da lista "Quem bate ponto": liga a localização em serviço da pessoa
 * e mostra se ela já deu ciência do aviso no app (sem a ciência, nada é
 * enviado). Só vale para quem bate ponto.
 */
export function LocationSharingCell({
  person,
  canWrite,
}: {
  person: LocationSharingPerson;
  canWrite: boolean;
}) {
  const setSharesLocation = useMutation(api.timeClock.setSharesLocation);
  const [pending, setPending] = useState(false);

  async function toggle(enabled: boolean) {
    setPending(true);
    try {
      await setSharesLocation({ userId: person.userId, enabled });
      toast.success(
        enabled
          ? person.locationNoticeAt === null
            ? `Localização em serviço ligada para ${person.name}. Começa depois que a pessoa der ciência do aviso no app.`
            : `Localização em serviço ligada para ${person.name}`
          : `Localização em serviço desligada para ${person.name}`
      );
    } catch (error) {
      toast.error(getErrorMessage(error, "Erro ao salvar"));
    } finally {
      setPending(false);
    }
  }

  const hint = !person.clocksIn
    ? "Só para quem bate ponto"
    : person.sharesLocation
      ? noticeStateLabel(person.locationNoticeAt)
      : "Desligada";
  const waiting = person.clocksIn && person.sharesLocation && person.locationNoticeAt === null;

  return (
    <div className="flex items-center gap-2.5">
      <Switch
        aria-label={`Localização em serviço de ${person.name}`}
        checked={person.clocksIn && person.sharesLocation}
        disabled={!canWrite || !person.clocksIn || pending}
        onCheckedChange={(checked) => void toggle(checked)}
      />
      <span
        className={cn(
          "whitespace-nowrap",
          waiting ? "text-amber-700" : "text-muted-foreground",
          person.clocksIn && person.sharesLocation && !waiting && "text-foreground"
        )}
      >
        {hint}
      </span>
    </div>
  );
}
