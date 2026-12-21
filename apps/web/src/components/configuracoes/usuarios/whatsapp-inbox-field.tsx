import { api } from "@rlpapp/backend/convex/_generated/api";
import { useAction } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useState } from "react";

import { Field, FormSection } from "@/components/configuracoes/usuarios/user-form-fields";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { getErrorMessage } from "@/lib/errors";

type Inboxes = FunctionReturnType<typeof api.whatsapp.listInboxOptions>;

export function WhatsAppInboxField({
  value,
  onChange,
}: {
  value: number | null;
  onChange: (value: number | null) => void;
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
        hint="Escolha uma linha para limitar as conversas e os indicadores desta pessoa, inclusive na Diretoria. A escolha não concede acesso a novas linhas."
      >
        <Select
          value={value === null ? "auto" : String(value)}
          disabled={!inboxes}
          onValueChange={(next) => {
            if (next) onChange(next === "auto" ? null : Number(next));
          }}
        >
          <SelectTrigger id="edit-whatsapp-inbox">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="auto">Todas as linhas permitidas</SelectItem>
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
        {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
      </Field>
    </FormSection>
  );
}
