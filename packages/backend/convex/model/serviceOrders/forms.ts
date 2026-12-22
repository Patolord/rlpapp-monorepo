import { v, type Infer } from "convex/values";
import {
  DEFAULT_FORMS,
  questionHasOptions,
  type FormQuestion,
  type ServiceOrderType,
} from "@rlpapp/shared/manutencao/serviceOrders";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";
import { alreadyExists, notFound, ruleViolation } from "../../lib/domainErrors";
import { formQuestion, serviceOrderType } from "../../schema/serviceOrders";
import { cleanLine } from "./input";

// Formulários de visita. Uma linha nunca muda de perguntas: editar cria outra e
// arquiva a anterior, e as OS antigas continuam apontando para a que responderam.

const MAX_ACTIVE_FORMS = 100;
const MAX_QUESTIONS = 80;
const MAX_OPTIONS = 30;

export const formRowValidator = v.object({
  _id: v.id("serviceOrderForms"),
  name: v.string(),
  defaultForTypes: v.array(serviceOrderType),
  questions: v.array(formQuestion),
});
export type FormRow = Infer<typeof formRowValidator>;

export function toFormRow(form: Doc<"serviceOrderForms">): FormRow {
  return {
    _id: form._id,
    name: form.name,
    defaultForTypes: form.defaultForTypes,
    questions: form.questions,
  };
}

async function activeForms(ctx: QueryCtx): Promise<Doc<"serviceOrderForms">[]> {
  return await ctx.db
    .query("serviceOrderForms")
    .withIndex("by_active", (q) => q.eq("active", true))
    .take(MAX_ACTIVE_FORMS);
}

export async function listActiveForms(ctx: QueryCtx): Promise<FormRow[]> {
  const forms = await activeForms(ctx);
  return forms.map(toFormRow).sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
}

function cleanQuestions(questions: FormQuestion[]): FormQuestion[] {
  if (questions.length === 0) throw ruleViolation("Inclua ao menos uma pergunta");
  if (questions.length > MAX_QUESTIONS) {
    throw ruleViolation(`Use até ${MAX_QUESTIONS} perguntas por formulário`);
  }
  const ids = new Set<string>();
  return questions.map((question) => {
    const label = cleanLine(question.label, 200, "Pergunta");
    if (!label) throw ruleViolation("Escreva o texto de todas as perguntas");
    if (!question.id || ids.has(question.id)) {
      throw ruleViolation(`Pergunta repetida: ${label}`);
    }
    ids.add(question.id);
    if (!questionHasOptions(question.kind)) {
      return { id: question.id, label, kind: question.kind, required: question.required };
    }
    const options = [
      ...new Set(
        (question.options ?? [])
          .map((option) => cleanLine(option, 80, "Opção"))
          .filter((option) => option !== "")
      ),
    ];
    if (options.length < 2) throw ruleViolation(`Inclua ao menos duas opções em "${label}"`);
    if (options.length > MAX_OPTIONS) {
      throw ruleViolation(`Use até ${MAX_OPTIONS} opções em "${label}"`);
    }
    return { id: question.id, label, kind: question.kind, required: question.required, options };
  });
}

/** Cada tipo de OS tem no máximo um formulário padrão: o último a pedir fica com ele. */
async function releaseDefaults(
  ctx: MutationCtx,
  types: ServiceOrderType[],
  keep: Id<"serviceOrderForms">
): Promise<void> {
  for (const form of await activeForms(ctx)) {
    if (form._id === keep) continue;
    const remaining = form.defaultForTypes.filter((type) => !types.includes(type));
    if (remaining.length !== form.defaultForTypes.length) {
      await ctx.db.patch("serviceOrderForms", form._id, { defaultForTypes: remaining });
    }
  }
}

export async function saveForm(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: {
    formId?: Id<"serviceOrderForms">;
    name: string;
    defaultForTypes: ServiceOrderType[];
    questions: FormQuestion[];
  }
): Promise<Id<"serviceOrderForms">> {
  const name = cleanLine(input.name, 80, "Nome");
  if (!name) throw ruleViolation("Dê um nome ao formulário");
  const questions = cleanQuestions(input.questions);
  const forms = await activeForms(ctx);
  const previous = input.formId ? forms.find((form) => form._id === input.formId) : undefined;
  if (input.formId && !previous) {
    throw notFound("Este formulário foi alterado ou arquivado. Abra a lista de novo.");
  }
  if (
    forms.some(
      (form) => form._id !== previous?._id && form.name.toLowerCase() === name.toLowerCase()
    )
  ) {
    throw alreadyExists(`Já existe um formulário chamado "${name}"`);
  }
  const now = Date.now();
  if (previous) {
    await ctx.db.patch("serviceOrderForms", previous._id, { active: false, archivedAt: now });
  }
  const formId = await ctx.db.insert("serviceOrderForms", {
    name,
    defaultForTypes: [...new Set(input.defaultForTypes)],
    questions,
    active: true,
    createdByUserId: user._id,
    createdAt: now,
  });
  await releaseDefaults(ctx, input.defaultForTypes, formId);
  await logAudit(ctx, user, {
    action: previous ? "service_order_form.update" : "service_order_form.create",
    tableName: "serviceOrderForms",
    recordId: formId,
    entityLabel: name,
  });
  return formId;
}

export async function archiveForm(
  ctx: MutationCtx,
  user: Doc<"users">,
  formId: Id<"serviceOrderForms">
): Promise<void> {
  const form = await ctx.db.get("serviceOrderForms", formId);
  if (!form) throw notFound("Formulário não encontrado");
  if (!form.active) return;
  await ctx.db.patch("serviceOrderForms", formId, { active: false, archivedAt: Date.now() });
  await logAudit(ctx, user, {
    action: "service_order_form.archive",
    tableName: "serviceOrderForms",
    recordId: formId,
    entityLabel: form.name,
  });
}

/** Cria os formulários que a RLP já usa; os que já existem com o mesmo nome ficam como estão. */
export async function installDefaultForms(ctx: MutationCtx, user: Doc<"users">): Promise<number> {
  const existing = new Set((await activeForms(ctx)).map((form) => form.name.toLowerCase()));
  let created = 0;
  for (const form of DEFAULT_FORMS) {
    if (existing.has(form.name.toLowerCase())) continue;
    await saveForm(ctx, user, form);
    created += 1;
  }
  return created;
}
