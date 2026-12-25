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
  buttons: v.array(v.object({ label: v.string(), target: v.union(v.string(), v.null()) })),
  // Muda quando muda qualquer coisa que o cliente recebe; volta no envio.
  version: v.string(),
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
    !template.hasUnsupportedPart
  );
}

/** Impressão digital do que a prévia mostra. */
async function contentVersion(content: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(content));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function approvedTemplates(inboxId: number) {
  return (await listInboxTemplates(inboxId)).filter((row) => row.status === "APPROVED");
}

export async function sendableTemplates(inboxId: number) {
  const approved = await approvedTemplates(inboxId);
  const templates = await Promise.all(
    approved.filter(isSupported).map(async (row) => {
      const content = {
        category: row.category,
        header: row.header,
        body: row.body ?? "",
        footer: row.footer,
        buttons: row.buttons,
      };
      return {
        name: row.name,
        language: row.language,
        ...content,
        version: await contentVersion(content),
      };
    })
  );
  return { templates, unsupportedCount: approved.length - templates.length };
}

type TemplateChoice = { name: string; language: string; values: Record<string, string> };

/** O modelo aprovado e os campos preenchidos; recusa o que a Meta recusaria. */
async function fillTemplate(inboxId: number, choice: TemplateChoice) {
  const template = (await sendableTemplates(inboxId)).templates.find(
    (row) => row.name === choice.name && row.language === choice.language
  );
  if (!template) {
    throw ruleViolation("Este modelo não está mais aprovado para esta linha. Escolha outro.");
  }
  const values = new Map(Object.entries(choice.values));
  const filled: [string, string][] = [];
  const missing: string[] = [];
  for (const variable of templateVariables(template.body)) {
    const value = normalizeTemplateValue(values.get(variable) ?? "");
    if (value) filled.push([variable, value]);
    else missing.push(variable);
  }
  return { template, body: Object.fromEntries(filled), missing };
}

function requireFilled(missing: string[]) {
  if (missing.length > 0) {
    throw ruleViolation(
      `Preencha todos os campos do modelo antes de enviar. Falta: ${missing.join(", ")}.`
    );
  }
}

/** O texto que o cliente receberia. */
export async function previewTemplate(inboxId: number, choice: TemplateChoice): Promise<string> {
  const { template, body, missing } = await fillTemplate(inboxId, choice);
  requireFilled(missing);
  return renderTemplate(template.body, body);
}

/**
 * Relê o modelo no Chatwoot: o texto e a aprovação nunca vêm do navegador. Se ele
 * mudou depois da prévia (`version`), recusa e pede nova conferência.
 */
export async function sendTemplate(
  input: TemplateChoice & { conversationId: number; inboxId: number; version: string }
) {
  const { template, body, missing } = await fillTemplate(input.inboxId, input);
  if (template.version !== input.version) {
    throw ruleViolation("O modelo mudou depois que você abriu a prévia. Confira o texto de novo.");
  }
  requireFilled(missing);
  return await sendTemplateMessage(input.conversationId, {
    content: renderTemplate(template.body, body),
    name: template.name,
    category: template.category,
    language: template.language,
    body,
  });
}
