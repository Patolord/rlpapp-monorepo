import { v } from "convex/values";
import { ordensMutation, ordensQuery } from "./lib/rbac";
import {
  archiveForm,
  formRowValidator,
  installDefaultForms,
  listActiveForms,
  saveForm,
} from "./model/serviceOrders/forms";
import { formQuestion, serviceOrderType } from "./schema/serviceOrders";

// Formulários que o técnico responde na visita.

export const list = ordensQuery({
  args: {},
  returns: v.array(formRowValidator),
  handler: async (ctx) => await listActiveForms(ctx),
});

/** Cria, ou troca a versão em uso quando `formId` vem. Devolve o id da nova versão. */
export const save = ordensMutation({
  args: {
    formId: v.optional(v.id("serviceOrderForms")),
    name: v.string(),
    defaultForTypes: v.array(serviceOrderType),
    questions: v.array(formQuestion),
  },
  returns: v.id("serviceOrderForms"),
  handler: async (ctx, args) => await saveForm(ctx, ctx.user, args),
});

export const archive = ordensMutation({
  args: { formId: v.id("serviceOrderForms") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await archiveForm(ctx, ctx.user, args.formId);
    return null;
  },
});

/** Cria os formulários que a RLP já usa em campo. Devolve quantos criou. */
export const installDefaults = ordensMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => await installDefaultForms(ctx, ctx.user),
});
