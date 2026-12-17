import { api } from "@rlpapp/backend/convex/_generated/api";
import { formatDateTime } from "@rlpapp/shared/formatters";
import {
  AFD_SENSITIVE_EVENT_LABELS,
  AFD_SENSITIVE_EVENTS,
  type AfdSensitiveEvent,
} from "@rlpapp/shared/rh/afd";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getErrorMessage } from "@/lib/errors";

const MAX_NOTE = 300;

/**
 * Eventos do REP (ARP do REP-P): mudanças do empregador e dos empregados, que
 * o sistema registra sozinho, e eventos sensíveis, que o RH registra (o
 * serviço ficou fora do ar e voltou). Saem no AFD com o NSR de cada um.
 */
export function RepEventsCard({ canWrite }: { canWrite: boolean }) {
  const events = useQuery(api.timeClockFiles.listRepEvents, { limit: 30 });
  const record = useMutation(api.timeClockFiles.recordSensitiveEvent);
  const [eventCode, setEventCode] = useState<AfdSensitiveEvent>("08");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit() {
    setSaving(true);
    try {
      await record({ eventCode, note: note.trim() || undefined });
      toast.success(`${AFD_SENSITIVE_EVENT_LABELS[eventCode]} registrada`);
      setNote("");
    } catch (error) {
      toast.error(getErrorMessage(error, "Erro ao registrar"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader className="gap-2">
        <CardTitle className="text-base">Eventos do REP</CardTitle>
        <p className="text-sm text-muted-foreground">
          Cada mudança na identificação do empregador e cada pessoa incluída, alterada ou retirada
          do ponto fica registrada aqui, com o NSR seguinte ao da última marcação, e sai no AFD.
          Quando o serviço de ponto ficar fora do ar, registre a indisponibilidade e a volta.
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        {canWrite ? (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Select
              value={eventCode}
              disabled={saving}
              onValueChange={(value) => setEventCode(value as AfdSensitiveEvent)}
            >
              <SelectTrigger className="sm:w-[240px]" aria-label="Evento sensível">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {AFD_SENSITIVE_EVENTS.map((code) => (
                  <SelectItem key={code} value={code}>
                    {AFD_SENSITIVE_EVENT_LABELS[code]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input
              className="flex-1"
              placeholder="Observação (não vai no AFD)"
              maxLength={MAX_NOTE}
              disabled={saving}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
            <Button size="sm" disabled={saving} onClick={() => void submit()}>
              Registrar
            </Button>
          </div>
        ) : null}
        {events === undefined ? (
          <p className="text-muted-foreground">Carregando...</p>
        ) : events.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhum evento registrado.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>NSR</TableHead>
                <TableHead>Quando</TableHead>
                <TableHead>Evento</TableHead>
                <TableHead>Quem fez</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {events.map((event) => (
                <TableRow key={event.nsr}>
                  <TableCell className="tabular-nums">{event.nsr}</TableCell>
                  <TableCell className="whitespace-nowrap">{formatDateTime(event.recordedAt)}</TableCell>
                  <TableCell>
                    {event.label}
                    {event.subject ? <span className="text-muted-foreground"> · {event.subject}</span> : null}
                    {event.note ? <p className="text-xs text-muted-foreground">{event.note}</p> : null}
                  </TableCell>
                  <TableCell className="text-muted-foreground">{event.actorName ?? "Sistema"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
