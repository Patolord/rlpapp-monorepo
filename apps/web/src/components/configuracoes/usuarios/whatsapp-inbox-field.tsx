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
  privateValue,
  onPrivateChange,
}: {
  value: number | null;
  onChange: (value: number | null) => void;
  privateValue: number | null;
  onPrivateChange: (value: number | null) => void;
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

  return (
    <FormSection title="WhatsApp">
      <InboxSelect
        id="edit-whatsapp-inbox"
        label="Linha de atendimento"
        hint="Escolha uma linha para limitar as conversas e os indicadores desta pessoa, inclusive na Diretoria. A escolha não concede acesso a novas linhas."
        none="Todas as linhas permitidas"
        inboxes={inboxes}
        value={value}
        onChange={onChange}
      />
      <InboxSelect
        id="edit-whatsapp-private-inbox"
        label="Linha particular"
        hint="Só esta pessoa vê as conversas e os atendimentos desta linha no rlpapp, nem a Diretoria vê. Depois de salvar, só ela mesma pode desfazer. Quem entra direto no Chatwoot continua vendo a linha por lá."
        none="Nenhuma"
        inboxes={inboxes}
        value={privateValue}
        onChange={onPrivateChange}
      />
      {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
    </FormSection>
  );
}

function InboxSelect({
  id,
  label,
  hint,
  none,
  inboxes,
  value,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  /** Texto da opção sem linha. */
  none: string;
  inboxes: Inboxes | undefined;
  value: number | null;
  onChange: (value: number | null) => void;
}) {
  const missing = value !== null && !inboxes?.some((row) => row.id === value);
  return (
    <Field id={id} label={label} hint={hint}>
      <Select
        value={value === null ? "none" : String(value)}
        disabled={!inboxes}
        onValueChange={(next) => {
          if (next) onChange(next === "none" ? null : Number(next));
        }}
      >
        <SelectTrigger id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="none">{none}</SelectItem>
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
  );
}
