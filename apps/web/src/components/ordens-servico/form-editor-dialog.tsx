import { api } from "@rlpapp/backend/convex/_generated/api";
import {
  FORM_QUESTION_KIND_LABELS,
  MANUAL_SERVICE_ORDER_TYPES,
  questionHasOptions,
  SERVICE_ORDER_TYPE_LABELS,
  type FormQuestion,
  type FormQuestionKind,
  type ServiceOrderType,
} from "@rlpapp/shared/manutencao/serviceOrders";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ArrowDown, ArrowUp, Loader2, Plus, Trash2 } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { runWithToast } from "@/lib/errors";

export type ServiceOrderForm = FunctionReturnType<typeof api.serviceOrderForms.list>[number];

/** Pergunta em edição: as opções ficam no texto que a pessoa digita. */
type DraftQuestion = Omit<FormQuestion, "options"> & { optionsText: string };

function toDraft(question: FormQuestion): DraftQuestion {
  const { options, ...rest } = question;
  return { ...rest, optionsText: (options ?? []).join(", ") };
}

function fromDraft({ optionsText, ...question }: DraftQuestion): FormQuestion {
  if (!questionHasOptions(question.kind)) return question;
  return { ...question, options: optionsText.split(",") };
}

function newQuestion(): DraftQuestion {
  return { id: crypto.randomUUID(), label: "", kind: "yes_no", required: true, optionsText: "" };
}

export function FormEditorDialog({
  form,
  onClose,
}: {
  form?: ServiceOrderForm;
  onClose: () => void;
}) {
  const [name, setName] = useState(form?.name ?? "");
  const [types, setTypes] = useState<ServiceOrderType[]>(form?.defaultForTypes ?? []);
  const [questions, setQuestions] = useState<DraftQuestion[]>(() =>
    form ? form.questions.map(toDraft) : [newQuestion()]
  );
  const [saving, setSaving] = useState(false);
  const save = useMutation(api.serviceOrderForms.save);

  function change(index: number, patch: Partial<DraftQuestion>) {
    setQuestions((current) =>
      current.map((question, position) =>
        position === index ? { ...question, ...patch } : question
      )
    );
  }

  function move(index: number, step: -1 | 1) {
    setQuestions((current) => {
      const next = [...current];
      const [moved] = next.splice(index, 1);
      if (moved) next.splice(index + step, 0, moved);
      return next;
    });
  }

  async function handleSave() {
    setSaving(true);
    const ok = await runWithToast(
      () =>
        save({
          formId: form?._id,
          name,
          defaultForTypes: types,
          questions: questions.map(fromDraft),
        }),
      "Formulário salvo",
      "Não foi possível salvar o formulário"
    );
    setSaving(false);
    if (ok) onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{form ? "Editar formulário" : "Novo formulário"}</DialogTitle>
          <DialogDescription>
            As visitas já concluídas continuam com as perguntas que o técnico respondeu.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-5"
          onSubmit={(event) => {
            event.preventDefault();
            void handleSave();
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="form-name">Nome</Label>
            <Input
              id="form-name"
              value={name}
              maxLength={80}
              required
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Já vem escolhido em</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {MANUAL_SERVICE_ORDER_TYPES.map((type) => (
                <Label
                  key={type}
                  htmlFor={`form-type-${type}`}
                  className="flex items-center gap-2 font-normal"
                >
                  <Checkbox
                    id={`form-type-${type}`}
                    checked={types.includes(type)}
                    onCheckedChange={(checked) =>
                      setTypes((current) =>
                        checked === true
                          ? [...current, type]
                          : current.filter((item) => item !== type)
                      )
                    }
                  />
                  {SERVICE_ORDER_TYPE_LABELS[type]}
                </Label>
              ))}
            </div>
          </fieldset>
          <div className="space-y-3">
            <h3 className="text-sm font-medium">Perguntas</h3>
            {questions.map((question, index) => (
              <div key={question.id} className="space-y-2 rounded-lg border p-3">
                <div className="flex gap-2">
                  <Input
                    aria-label={`Pergunta ${index + 1}`}
                    placeholder="Ex.: Limpeza dos filtros de ar"
                    value={question.label}
                    maxLength={200}
                    onChange={(event) => change(index, { label: event.target.value })}
                  />
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    aria-label="Subir pergunta"
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                  >
                    <ArrowUp />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    aria-label="Descer pergunta"
                    disabled={index === questions.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    <ArrowDown />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    aria-label="Remover pergunta"
                    onClick={() =>
                      setQuestions((current) => current.filter((_, position) => position !== index))
                    }
                  >
                    <Trash2 />
                  </Button>
                </div>
                <div className="flex flex-wrap items-center gap-4">
                  <Select
                    value={question.kind}
                    onValueChange={(value) => change(index, { kind: value as FormQuestionKind })}
                  >
                    <SelectTrigger aria-label="Tipo de resposta" className="w-44">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(Object.keys(FORM_QUESTION_KIND_LABELS) as FormQuestionKind[]).map(
                        (kind) => (
                          <SelectItem key={kind} value={kind}>
                            {FORM_QUESTION_KIND_LABELS[kind]}
                          </SelectItem>
                        )
                      )}
                    </SelectContent>
                  </Select>
                  <Label
                    htmlFor={`required-${question.id}`}
                    className="flex items-center gap-2 font-normal"
                  >
                    <Checkbox
                      id={`required-${question.id}`}
                      checked={question.required}
                      onCheckedChange={(checked) => change(index, { required: checked === true })}
                    />
                    Obrigatória
                  </Label>
                </div>
                {questionHasOptions(question.kind) ? (
                  <Input
                    aria-label="Opções"
                    placeholder="Opções separadas por vírgula"
                    value={question.optionsText}
                    onChange={(event) => change(index, { optionsText: event.target.value })}
                  />
                ) : null}
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              onClick={() => setQuestions((current) => [...current, newQuestion()])}
            >
              <Plus />
              Adicionar pergunta
            </Button>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
              Voltar
            </Button>
            <Button type="submit" disabled={saving || !name.trim() || questions.length === 0}>
              {saving ? <Loader2 className="animate-spin" /> : null}
              Salvar
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
