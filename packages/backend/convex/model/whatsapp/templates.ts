import {
  normalizeTemplateValue,
  renderTemplate,
  templateVariables,
} from "@rlpapp/shared/whatsapp/templates";
import { v } from "convex/values";
import { ruleViolation } from "../../lib/domainErrors";
import { type ChatwootInboxTemplate, listInboxTemplates, sendTemplateMessage } from "./client";

export const messageTemplateValidator = v.object({
  name: v.string(),
  language: v.string(),
  category: v.string(),
  header: v.union(v.string(), v.null()),
  body: v.string(),
  footer: v.union(v.string(), v.null()),
});

export const templateListValidator = v.object({
  templates: v.array(messageTemplateValidator),
  // Aprovados que pedem mais do que o texto (imagem, arquivo, link ou título
  // variável, código de acesso): só saem pelo Chatwoot.
  unsupportedCount: v.number(),
});

/** O rlpapp preenche só o texto; cabeçalho e botões precisam ser fixos. */
function isSupported(template: ChatwootInboxTemplate) {
  return (
    template.body !== null &&
    template.category !== "AUTHENTICATION" &&
    (template.headerFormat === null || template.headerFormat === "TEXT") &&
    templateVariables(template.header ?? "").length === 0 &&
    !template.dynamicButtons
  );
}

async function approvedTemplates(inboxId: number) {
  return (await listInboxTemplates(inboxId)).filter((row) => row.status === "APPROVED");
}

export async function sendableTemplates(inboxId: number) {
  const approved = await approvedTemplates(inboxId);
  const templates = approved.filter(isSupported).map((row) => ({
    name: row.name,
    language: row.language,
    category: row.category,
    header: row.header,
    body: row.body ?? "",
    footer: row.footer,
  }));
  return { templates, unsupportedCount: approved.length - templates.length };
}

/** Relê o modelo no Chatwoot: o texto e a aprovação nunca vêm do navegador. */
export async function sendTemplate(input: {
  conversationId: number;
  inboxId: number;
  name: string;
  language: string;
  values: Record<string, string>;
}) {
  const template = (await sendableTemplates(input.inboxId)).templates.find(
    (row) => row.name === input.name && row.language === input.language
  );
  if (!template) {
    throw ruleViolation("Este modelo não está mais aprovado para esta linha. Escolha outro.");
  }
  const values = new Map(Object.entries(input.values));
  const filled: [string, string][] = [];
  for (const variable of templateVariables(template.body)) {
    const value = normalizeTemplateValue(values.get(variable) ?? "");
    if (!value) throw ruleViolation("Preencha todos os campos do modelo antes de enviar.");
    filled.push([variable, value]);
  }
  const body = Object.fromEntries(filled);
  return await sendTemplateMessage(input.conversationId, {
    content: renderTemplate(template.body, body),
    name: template.name,
    category: template.category,
    language: template.language,
    body,
  });
}
