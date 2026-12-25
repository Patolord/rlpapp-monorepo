import { api } from "@rlpapp/backend/convex/_generated/api";
import {
  renderTemplate,
  templateLabel,
  templateVariables,
} from "@rlpapp/shared/whatsapp/templates";
import { useAction } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { type FormEvent, useEffect, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { getErrorMessage } from "@/lib/errors";

import type { Message } from "./message-bubble";

type TemplateList = FunctionReturnType<typeof api.whatsapp.listMessageTemplates>;
type Template = TemplateList["templates"][number];

/** Fora das 24 h do WhatsApp: escolhe um modelo aprovado, preenche e confere antes de enviar. */
export function TemplateDialog({
  conversationId,
  contactName,
  initial,
  onClose,
  onSent,
}: {
  conversationId: number;
  contactName: string | null;
  /** Modelo e campos do rascunho de um agente; a pessoa confere e envia. */
  initial?: { name: string; language: string; values: Record<string, string> };
  onClose: () => void;
  onSent: (message: Message) => void;
}) {
  const listTemplates = useAction(api.whatsapp.listMessageTemplates);
  const sendTemplate = useAction(api.whatsapp.sendTemplateMessage);
  const [list, setList] = useState<TemplateList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Template | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let cancelled = false;
    listTemplates({ conversationId })
      .then((result) => {
        if (cancelled) return;
        setList(result);
        const drafted = result.templates.find(
          (row) => row.name === initial?.name && row.language === initial.language
        );
        if (drafted) {
          setSelected(drafted);
          setValues({ ...initial?.values });
        }
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(getErrorMessage(caught, "Não foi possível carregar os modelos."));
      });
    return () => {
      cancelled = true;
    };
  }, [conversationId, initial, listTemplates]);

  const variables = selected ? templateVariables(selected.body) : [];
  const complete = variables.every((variable) => values[variable]?.trim());

  function initialValues(template: Template) {
    return Object.fromEntries(
      templateVariables(template.body).map((name) => [
        name,
        name === "cliente" ? (contactName ?? "") : "",
      ])
    );
  }

  function choose(template: Template) {
    setSelected(template);
    setValues(initialValues(template));
  }

  /** O envio pode ter sido recusado porque o modelo mudou: a prévia passa a mostrar o atual. */
  async function refreshSelected(previous: Template) {
    try {
      const result = await listTemplates({ conversationId });
      setList(result);
      const current = result.templates.find(
        (row) => row.name === previous.name && row.language === previous.language
      );
      if (!current) setSelected(null);
      else if (current.version !== previous.version) {
        setSelected(current);
        setValues((filled) => ({ ...initialValues(current), ...filled }));
      }
    } catch {
      // A recusa original já apareceu; a próxima tentativa é conferida de novo pelo backend.
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!selected || !complete || sending) return;
    setSending(true);
    try {
      const sent = await sendTemplate({
        conversationId,
        name: selected.name,
        language: selected.language,
        version: selected.version,
        values: Object.fromEntries(variables.map((name) => [name, values[name] ?? ""])),
      });
      onSent(sent);
    } catch (caught) {
      toast.error(getErrorMessage(caught, "Não foi possível enviar o modelo."));
      await refreshSelected(selected);
      setSending(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !sending) onClose();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Enviar modelo</DialogTitle>
          <DialogDescription>
            Mensagens já aprovadas pela Meta. O cliente recebe o texto como aparece na prévia.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid grid-cols-[minmax(0,1fr)] gap-4 text-sm">
          {error ? <p className="text-rose-800">{error}</p> : null}
          {!list && !error ? <p className="text-slate-600">Carregando modelos...</p> : null}
          {list && list.templates.length === 0 ? (
            <p className="text-slate-600">
              Esta linha ainda não tem modelo que possa ser enviado por aqui. Crie o modelo no
              Gerenciador do WhatsApp, espere a aprovação da Meta e sincronize em Chatwoot →
              Configurações → Modelos.
            </p>
          ) : null}
          {list && list.templates.length > 0 && !selected ? (
            <div
              role="group"
              aria-label="Modelos"
              className="grid max-h-80 grid-cols-[minmax(0,1fr)] gap-1.5 overflow-y-auto"
            >
              {list.templates.map((template) => (
                <button
                  key={`${template.name}:${template.language}`}
                  type="button"
                  onClick={() => choose(template)}
                  className="rounded-md border border-slate-200 px-3 py-2 text-left hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-primary"
                >
                  <span className="block font-medium">{templateLabel(template.name)}</span>
                  <span className="block truncate text-xs text-slate-600">{template.body}</span>
                </button>
              ))}
            </div>
          ) : null}
          {list && list.unsupportedCount > 0 && !selected ? (
            <p className="text-xs text-slate-600">
              {list.unsupportedCount === 1
                ? "1 modelo aprovado não é compatível com o envio por aqui e só pode ser enviado pelo Chatwoot."
                : `${list.unsupportedCount} modelos aprovados não são compatíveis com o envio por aqui e só podem ser enviados pelo Chatwoot.`}
            </p>
          ) : null}
          {selected ? (
            <div className="flex items-center justify-between gap-3">
              <p className="font-medium">{templateLabel(selected.name)}</p>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={sending}
                onClick={() => setSelected(null)}
              >
                Trocar modelo
              </Button>
            </div>
          ) : null}
          {selected ? (
            <div className="rounded-lg bg-[#e7edf6] p-3" aria-label="Prévia da mensagem">
              <div className="rounded-lg bg-white px-3 py-2 text-[14px] whitespace-pre-wrap">
                {selected.header ? <p className="font-semibold">{selected.header}</p> : null}
                <p>{renderTemplate(selected.body, values)}</p>
                {selected.footer ? (
                  <p className="mt-1 text-xs text-slate-500">{selected.footer}</p>
                ) : null}
              </div>
              {selected.buttons.map((button, index) => (
                <div
                  key={index}
                  className="mt-1 rounded-lg bg-white px-3 py-2 text-center break-words"
                >
                  <p className="font-medium text-[#1f5fbf]">{button.label}</p>
                  {button.target ? (
                    <p className="text-xs break-all text-slate-600">{button.target}</p>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}
          <div className="grid gap-3 empty:hidden sm:grid-cols-2">
            {variables.map((variable) => (
              <label key={variable} className="grid gap-1">
                {templateLabel(variable)}
                <Input
                  required
                  value={values[variable] ?? ""}
                  disabled={sending}
                  onChange={(event) =>
                    setValues((current) => ({ ...current, [variable]: event.target.value }))
                  }
                />
              </label>
            ))}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={sending} onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" disabled={!selected || !complete || sending}>
              {sending ? "Enviando..." : "Enviar"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
