import { api } from "@rlpapp/backend/convex/_generated/api";
import { useAction } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useState } from "react";

import { Field, FormSection } from "@/components/configuracoes/usuarios/user-form-fields";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { getErrorMessage } from "@/lib/errors";

type Inboxes = FunctionReturnType<typeof api.whatsapp.listInboxOptions>;

export function WhatsAppInboxField({
  value,
  onChange,
  isPrivate,
  onPrivateChange,
}: {
  value: number | null;
  onChange: (value: number | null) => void;
  isPrivate: boolean;
  onPrivateChange: (value: boolean) => void;
}) {
  const listOptions = useAction(api.whatsapp.listInboxOptions);
  const [inboxes, setInboxes] = useState<Inboxes>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    let cancelled = false;
    listOptions({})
      .then((result) => {
        if (!cancelled) setInboxes(result);
      })
      .catch((cause) => {
        if (!cancelled) setError(getErrorMessage(cause, "Não foi possível carregar as linhas."));
      });
    return () => {
      cancelled = true;
    };
  }, [listOptions]);

  const missing = value !== null && !inboxes?.some((row) => row.id === value);
  return (
    <FormSection title="WhatsApp">
      <Field
        id="edit-whatsapp-inbox"
        label="Linha de atendimento"
        hint="A pessoa vê só as conversas e os indicadores desta linha, inclusive na Diretoria. Sem linha, não vê nenhuma conversa, mas continua recebendo atendimentos com protocolo."
      >
        <Select
          value={value === null ? "none" : String(value)}
          disabled={!inboxes}
          onValueChange={(next) => {
            if (next) onChange(next === "none" ? null : Number(next));
          }}
        >
          <SelectTrigger id="edit-whatsapp-inbox">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">Nenhuma</SelectItem>
            {missing && (
              <SelectItem disabled value={String(value)}>
                Linha #{value}{inboxes ? " (indisponível)" : ""}
              </SelectItem>
            )}
            {inboxes?.map((row) => (
              <SelectItem key={row.id} value={String(row.id)}>
                {row.name}{row.phoneNumber ? ` · ${row.phoneNumber}` : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {value !== null && (
        <label className="flex items-center justify-between gap-4">
          <span>
            <span className="block text-sm font-medium">Linha particular</span>
            <span className="block text-xs text-muted-foreground">
              Ninguém mais pode receber esta linha no cadastro. Depois de salvar, só a própria
              pessoa desfaz. Quem entra direto no Chatwoot continua vendo a linha por lá.
            </span>
          </span>
          <Switch checked={isPrivate} onCheckedChange={onPrivateChange} />
        </label>
      )}
      {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
    </FormSection>
  );
}
