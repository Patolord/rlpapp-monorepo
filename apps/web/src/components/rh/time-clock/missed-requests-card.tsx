import { api } from "@rlpapp/backend/convex/_generated/api";
import {
  MISSED_REQUEST_MAX_AGE_DAYS_MAX,
  MISSED_REQUEST_MAX_AGE_DAYS_MIN,
} from "@rlpapp/shared/rh/missedRequests";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { toast } from "sonner";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { getErrorMessage } from "@/lib/errors";

const DAY_OPTIONS = Array.from(
  { length: MISSED_REQUEST_MAX_AGE_DAYS_MAX - MISSED_REQUEST_MAX_AGE_DAYS_MIN + 1 },
  (_, index) => MISSED_REQUEST_MAX_AGE_DAYS_MIN + index
);

/**
 * Regras do horário esquecido: até quantos dias atrás a pessoa informa pelo
 * app. A justificativa é sempre obrigatória.
 */
export function MissedRequestsCard({ canWrite }: { canWrite: boolean }) {
  const settings = useQuery(api.timeClock.getTimeClockSettings, {});
  const update = useMutation(api.timeClock.updateTimeClockSettings);
  const [saving, setSaving] = useState(false);

  async function save(days: number) {
    setSaving(true);
    try {
      await update({ missedRequestMaxAgeDays: days });
      toast.success("Prazo do horário esquecido atualizado");
    } catch (error) {
      toast.error(getErrorMessage(error, "Erro ao salvar"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Horário esquecido</CardTitle>
        <p className="text-sm text-muted-foreground">
          Quem esquece de marcar informa o horário pelo app, sempre com uma justificativa, e o RH
          aprova ou recusa.
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        {settings === undefined ? (
          <p className="text-muted-foreground">Carregando...</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Label htmlFor="missed-max-age">A pessoa pode informar até</Label>
              <Select
                value={String(settings.missedRequestMaxAgeDays)}
                disabled={!canWrite || saving}
                onValueChange={(value) => void save(Number(value))}
              >
                <SelectTrigger id="missed-max-age" className="w-[80px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DAY_OPTIONS.map((days) => (
                    <SelectItem key={days} value={String(days)}>
                      {days}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <span className="text-muted-foreground">dias atrás.</span>
            </div>
            <p className="text-xs text-muted-foreground">
              Depois desse prazo, só o RH inclui o horário (Dia → pessoa), também com motivo. O
              painel Mensal mostra quantos esquecimentos cada pessoa teve no mês.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
