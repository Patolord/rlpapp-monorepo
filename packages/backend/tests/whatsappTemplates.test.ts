import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import { clearInboxScopeCache } from "../convex/model/whatsapp/scope";
import { setup, withUser } from "./helpers";

const body = { type: "BODY", text: "Olá, {{cliente}}. Visita em {{data}}. Podemos confirmar?" };
const buttons = [
  { type: "QUICK_REPLY", text: "Confirmar" },
  { type: "URL", text: "Pagar", url: "https://exemplo.com/pagar" },
];
const template = (name: string, extra: Record<string, unknown> = {}) => ({
  name,
  language: "pt_BR",
  category: "UTILITY",
  status: "APPROVED",
  components: [body],
  ...extra,
});

const original = [
  template("aviso_de_visita", {
    components: [body, { type: "FOOTER", text: "RLP Engenharia" }, { type: "BUTTONS", buttons }],
  }),
  template("em_analise", { status: "PENDING" }),
  template("com_foto", { components: [{ type: "HEADER", format: "IMAGE" }, body] }),
  template("carrossel", { components: [body, { type: "CAROUSEL", cards: [] }] }),
  template("com_link", {
    components: [body, { type: "BUTTONS", buttons: [{ type: "URL", text: "Ver", url: "https://x.com/{{1}}" }] }],
  }),
];

let templates = original;
const posts: { path: string; body: unknown }[] = [];

beforeEach(() => {
  posts.length = 0;
  templates = original;
  clearInboxScopeCache();
  vi.stubEnv("CHATWOOT_API_TOKEN", "test-token");
  vi.stubEnv("CHATWOOT_SEND_ENABLED", "true");
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname.replace(/^\/api\/v1\/accounts\/\d+/, "");
    if (init?.method === "POST") {
      const sent = JSON.parse(String(init.body)) as { content: string };
      posts.push({ path, body: sent });
      return Response.json({ id: 99, message_type: 1, content: sent.content });
    }
    if (path === "/inboxes/16") return Response.json({ id: 16, message_templates: templates });
    if (path === "/inboxes") return Response.json({ payload: [{ id: 16, name: "RLP" }] });
    if (path === "/agents") {
      return Response.json([{ id: 2, email: "renata@example.com", role: "agent" }]);
    }
    if (path === "/inbox_members/16") return Response.json({ payload: [] });
    if (path === "/conversations/116") {
      return Response.json({ id: 116, inbox_id: 16, status: "open", can_reply: false });
    }
    return Response.json({}, { status: 404 });
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  clearInboxScopeCache();
});

const send = {
  conversationId: 116,
  name: "aviso_de_visita",
  language: "pt_BR",
  values: { cliente: "Ana", data: "12/01,\nàs 9h" },
};

type Client = Awaited<ReturnType<typeof withUser>>;

/** Abre a prévia, como a tela, e devolve o envio com a versão que ela mostrou. */
async function preview(user: Client) {
  const { templates: listed } = await user.action(api.whatsapp.listMessageTemplates, {
    conversationId: 116,
  });
  return { ...send, version: listed[0]!.version };
}

describe("Modelos do WhatsApp", () => {
  test("lista só os aprovados que o rlpapp consegue preencher", async () => {
    const director = await withUser(setup(), { clerkId: "d", roles: ["director"], whatsappInboxId: 16 });
    const result = await director.action(api.whatsapp.listMessageTemplates, {
      conversationId: 116,
    });
    expect(result.templates).toEqual([
      {
        name: "aviso_de_visita",
        language: "pt_BR",
        category: "UTILITY",
        header: null,
        body: body.text,
        footer: "RLP Engenharia",
        buttons: [
          { label: "Confirmar", target: null },
          { label: "Pagar", target: "https://exemplo.com/pagar" },
        ],
        version: expect.any(String),
      },
    ]);
    expect(result.unsupportedCount).toBe(3);
  });

  test("envia o texto preenchido e registra quem enviou", async () => {
    const t = setup();
    const director = await withUser(t, { clerkId: "d", roles: ["director"], whatsappInboxId: 16 });
    await director.action(api.whatsapp.sendTemplateMessage, await preview(director));
    expect(posts).toEqual([
      {
        path: "/conversations/116/messages",
        body: {
          content: "Olá, Ana. Visita em 12/01, às 9h. Podemos confirmar?",
          message_type: "outgoing",
          private: false,
          template_params: {
            name: "aviso_de_visita",
            category: "UTILITY",
            language: "pt_BR",
            processed_params: { body: { cliente: "Ana", data: "12/01, às 9h" } },
          },
        },
      },
    ]);
    const logs = await t.run(async (ctx) => await ctx.db.query("auditLogs").collect());
    expect(logs.some((row) => row.details?.includes("aviso_de_visita"))).toBe(true);
  });

  test("recusa campo vazio, modelo não aprovado, linha alheia e ambiente só de leitura", async () => {
    const t = setup();
    const director = await withUser(t, { clerkId: "d", roles: ["director"], whatsappInboxId: 16 });
    const action = api.whatsapp.sendTemplateMessage;
    const ready = await preview(director);
    await expect(director.action(action, { ...ready, values: { cliente: "Ana", data: " " } }))
      .rejects.toThrow(/todos os campos/);
    await expect(director.action(action, { ...ready, name: "em_analise" }))
      .rejects.toThrow(/não está mais aprovado/);
    const renata = await withUser(t, {
      clerkId: "r", roles: ["engenharia"], email: "renata@example.com", whatsappInboxId: 17,
    });
    await expect(renata.action(action, ready)).rejects.toThrow();
    vi.stubEnv("CHATWOOT_SEND_ENABLED", "false");
    await expect(director.action(action, ready)).rejects.toThrow(/Envio desligado/);
    expect(posts).toEqual([]);
  });

  test.each([
    ["texto", [{ ...body, text: "Olá, {{cliente}}. A visita de {{data}} foi cancelada, ok?" }]],
    ["botão", [body, { type: "BUTTONS", buttons: [buttons[0]] }]],
  ])("recusa o envio se o %s mudou depois da prévia", async (_part, components) => {
    const director = await withUser(setup(), { clerkId: "d", roles: ["director"], whatsappInboxId: 16 });
    const ready = await preview(director);
    templates = [template("aviso_de_visita", { components })];
    await expect(director.action(api.whatsapp.sendTemplateMessage, ready))
      .rejects.toThrow(/mudou depois/);
    expect(posts).toEqual([]);
    await director.action(api.whatsapp.sendTemplateMessage, await preview(director));
    expect(posts).toHaveLength(1);
  });
});
