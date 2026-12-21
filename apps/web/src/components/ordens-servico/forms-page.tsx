import { api } from "@rlpapp/backend/convex/_generated/api";
import { SERVICE_ORDER_TYPE_LABELS } from "@rlpapp/shared/manutencao/serviceOrders";
import { EmptyState, LoadingState } from "@rlpapp/ui/web";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery } from "convex/react";
import { ArrowLeft, ListChecks, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";

import { Button, buttonVariants } from "@/components/ui/button";
import { useCan } from "@/hooks/use-can";
import { runWithToast } from "@/lib/errors";

import { FormEditorDialog, type ServiceOrderForm } from "./form-editor-dialog";

export function ServiceOrderFormsPage() {
  const forms = useQuery(api.serviceOrderForms.list, {});
  const installDefaults = useMutation(api.serviceOrderForms.installDefaults);
  const archive = useMutation(api.serviceOrderForms.archive);
  const canWrite = useCan("ordens.write");
  const [editing, setEditing] = useState<ServiceOrderForm | "new" | null>(null);

  function handleArchive(form: ServiceOrderForm) {
    if (!window.confirm(`Arquivar o formulário "${form.name}"? O técnico deixa de ver.`)) return;
    void runWithToast(
      () => archive({ formId: form._id }),
      "Formulário arquivado",
      "Não foi possível arquivar o formulário"
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link
            to="/engenharia/ordens-servico"
            aria-label="Voltar para as ordens de serviço"
            className={buttonVariants({ variant: "ghost", size: "icon" })}
          >
            <ArrowLeft />
          </Link>
          <div>
            <h1 className="text-2xl font-bold">Formulários</h1>
            <p className="text-sm text-muted-foreground">
              O que o técnico responde no app antes do check-out.
            </p>
          </div>
        </div>
        {canWrite && forms && forms.length > 0 ? (
          <Button onClick={() => setEditing("new")}>
            <Plus />
            Novo formulário
          </Button>
        ) : null}
      </div>

      {forms === undefined ? (
        <LoadingState />
      ) : forms.length === 0 ? (
        <div className="rounded-xl border bg-card">
          <EmptyState
            icon={<ListChecks />}
            title="Nenhum formulário ainda"
            description="Comece pelos dois que a RLP já usa em campo: Preventiva mensal e Relatório do atendimento. Depois é só editar."
            action={
              canWrite ? (
                <>
                  <Button
                    onClick={() =>
                      void runWithToast(
                        () => installDefaults({}),
                        "Formulários criados",
                        "Não foi possível criar os formulários"
                      )
                    }
                  >
                    Usar os da RLP
                  </Button>
                  <Button variant="outline" onClick={() => setEditing("new")}>
                    Criar do zero
                  </Button>
                </>
              ) : undefined
            }
          />
        </div>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {forms.map((form) => (
            <li key={form._id} className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="font-medium">{form.name}</p>
                <p className="text-sm text-muted-foreground">
                  {form.questions.length === 1
                    ? "1 pergunta"
                    : `${form.questions.length} perguntas`}
                  {form.defaultForTypes.length > 0
                    ? ` · padrão em ${form.defaultForTypes
                        .map((type) => SERVICE_ORDER_TYPE_LABELS[type].toLowerCase())
                        .join(", ")}`
                    : null}
                </p>
              </div>
              {canWrite ? (
                <div className="flex shrink-0">
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={`Editar ${form.name}`}
                    onClick={() => setEditing(form)}
                  >
                    <Pencil />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={`Arquivar ${form.name}`}
                    onClick={() => handleArchive(form)}
                  >
                    <Trash2 />
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {editing ? (
        <FormEditorDialog
          form={editing === "new" ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </div>
  );
}
