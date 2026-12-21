import { api } from "@rlpapp/backend/convex/_generated/api";
import { useAction, useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { runWithToast } from "@/lib/errors";

type Context = FunctionReturnType<typeof api.whatsapp.getContext>;
export type ContactEditorMode = "chatwoot" | "new" | "add" | "edit";

const titles = {
  chatwoot: "Editar no Chatwoot",
  new: "Novo cliente e contato",
  add: "Cadastrar contato",
  edit: "Editar contato",
};

export function ContactEditor({
  mode,
  context,
  conversationId,
  onCancel,
  onSaved,
}: {
  mode: ContactEditorMode;
  context: Context;
  conversationId: number;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const register = useAction(api.whatsapp.registerCustomerContact);
  const updateChatwoot = useAction(api.whatsapp.editChatwootContact);
  const updateContact = useMutation(api.customers.updateContact);
  const [saving, setSaving] = useState(false);
  const { customer, sender } = context;
  const editing = mode === "edit";
  const external = mode === "chatwoot";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const form = new FormData(event.currentTarget);
    const field = (key: string) => String(form.get(key) ?? "").trim();
    const name = field("name");
    const email = field("email");
    const company = field("company");
    const role = field("role");
    setSaving(true);
    const ok = await runWithToast(
      async () => {
        if (external) {
          await updateChatwoot({
            chatwootConversationId: conversationId,
            expectedContactId: sender.id!,
            name,
            email,
            company,
          });
        } else if (editing) {
          await updateContact({
            contactId: customer!.matchedContactId!,
            name,
            email: email || null,
            role: role || null,
          });
        } else {
          await register({
            chatwootConversationId: conversationId,
            expectedPhone: sender.phoneNumber!,
            customerId: mode === "add" ? customer!._id : undefined,
            customerName: mode === "new" ? company : undefined,
            name,
            email,
            role,
          });
        }
      },
      external
        ? "Contato atualizado no Chatwoot."
        : editing
          ? "Contato atualizado."
          : "Contato cadastrado e conversa vinculada.",
      "Não foi possível salvar o contato."
    );
    setSaving(false);
    if (ok) onSaved();
  }

  return (
    <form onSubmit={submit} className="w-full space-y-3 text-left text-sm">
      <h4 className="font-semibold">{titles[mode]}</h4>
      {external || mode === "new" ? (
        <label className="grid gap-1">
          {external ? "Empresa" : "Nome do cliente"}
          <Input name="company" required={!external} defaultValue={sender.company ?? ""} />
        </label>
      ) : (
        <p className="text-slate-600">{customer?.name}</p>
      )}
      <label className="grid gap-1">
        Nome do contato
        <Input
          name="name"
          required
          defaultValue={(editing ? customer?.matchedContactName : sender.name) ?? ""}
        />
      </label>
      {!external ? (
        <label className="grid gap-1">
          Cargo
          <Input name="role" defaultValue={editing ? (customer?.matchedContactRole ?? "") : ""} />
        </label>
      ) : null}
      <label className="grid gap-1">
        E-mail
        <Input
          name="email"
          type="email"
          defaultValue={(editing ? customer?.matchedContactEmail : sender.email) ?? ""}
        />
      </label>
      <p className="text-xs text-muted-foreground">
        {external
          ? "A alteração vale para todas as conversas deste contato no Chatwoot."
          : `Telefone · ${editing ? customer?.matchedContactPhone : sender.phoneNumber}`}
      </p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={onCancel}>
          Cancelar
        </Button>
        <Button type="submit" size="sm" disabled={saving}>
          {saving
            ? "Salvando…"
            : external
              ? "Salvar no Chatwoot"
              : editing
                ? "Salvar contato"
                : "Salvar e vincular"}
        </Button>
      </div>
    </form>
  );
}
