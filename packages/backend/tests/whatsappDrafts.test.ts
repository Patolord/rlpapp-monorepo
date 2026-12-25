import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import { clearInboxScopeCache } from "../convex/model/whatsapp/scope";
import { setup, withUser } from "./helpers";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 25, 12);
const s = (ms: number) => ms / 1000;

type Row = { id: number; inbox: number; type: 0 | 1; at: number; canReply?: boolean };
let rows: Row[] = [];
let posts: string[] = [];
let gone: number | null = null;
let duringSend: (() => Promise<unknown>) | null = null;

/** Contato = conversa + 500; mensagem = conversa * 10. */
const conversation = (row: Row) => ({
  id: row.id,
  inbox_id: row.inbox,
  status: "open",
  can_reply: row.canReply ?? true,
  last_activity_at: s(row.at),
  meta: { sender: { id: 500 + (row.id % 100), name: "Maria", phone_number: "+5511911110001" } },
  last_non_activity_message: {
    id: row.id * 10, content: "Segue a proposta", message_type: row.type, created_at: s(row.at),
  },
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  rows = [{ id: 11, inbox: 16, type: 0, at: NOW - 3_600_000 }];
  posts = [];
  duringSend = null;
  gone = null;
  clearInboxScopeCache();
  vi.stubEnv("CHATWOOT_API_TOKEN", "test");
  vi.stubEnv("CHATWOOT_SEND_ENABLED", "true");
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname.replace(/^\/api\/v1\/accounts\/\d+/, "");
    if (init?.method === "POST") {
      posts.push(path);
      await duringSend?.();
      return Response.json({ id: 99, message_type: 1 });
    }
    if (/^\/inboxes\/\d+$/.test(path)) {
      const body = { type: "BODY", text: "Olá {{cliente}}, podemos conversar sobre {{obra}}?" };
      return Response.json({
        message_templates: [
          { name: "proposta", language: "pt_BR", category: "UTILITY", status: "APPROVED", components: [body] },
        ],
      });
    }
    const contact = path.match(/^\/contacts\/(\d+)\/conversations$/);
    if (contact) {
      if (Number(contact[1]) === gone) return Response.json({}, { status: 404 });
      return Response.json({
        payload: rows.map(conversation).filter((row) => row.meta.sender.id === Number(contact[1])),
      });
    }
    const one = rows.find((row) => path === `/conversations/${row.id}`);
    return one ? Response.json(conversation(one)) : Response.json({}, { status: 404 });
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function team() {
  const t = setup();
  const rodrigo = await withUser(t, { clerkId: "rodrigo", roles: ["director"], whatsappInboxId: 16 });
  const renata = await withUser(t, { clerkId: "renata", roles: ["director"], whatsappInboxId: 17 });
  const userId = (await rodrigo.query(api.users.getCurrentUser, {}))!._id;
  const tokenId = await t.run((ctx) =>
    ctx.db.insert("agentTokens", {
      userId, name: "Grok", tokenHash: "h", tokenPrefix: "rlp_x", permission: "full_access", createdAt: NOW,
    })
  );
  const agent = t.withIdentity({
    subject: "rodrigo",
    "agent_token.id": tokenId,
    "agent_token.permission": "full_access",
  });
  return { t, rodrigo, renata, agent, userId };
}

describe("Rascunho de resposta", () => {
  test("o agente deixa pronto, só a linha vê, e enviar a resposta apaga o rascunho", async () => {
    const { rodrigo, renata, agent } = await team();
    await agent.action(api.whatsappDrafts.save, { chatwootConversationId: 11, content: "Primeira" });
    const draftId = await agent.action(api.whatsappDrafts.save, {
      chatwootConversationId: 11, content: " Bom dia, Maria! ", note: "Conferi a agenda",
    });
    expect(await rodrigo.query(api.whatsappDrafts.list, {})).toMatchObject([
      { content: "Bom dia, Maria!", note: "Conferi a agenda", agentName: "Grok", lastMessageId: 110 },
    ]);
    expect(await renata.query(api.whatsappDrafts.list, {})).toEqual([]);
    await expect(renata.mutation(api.whatsappDrafts.discard, { draftId })).rejects.toThrow(/linha que você não atende/);
    expect(posts).toEqual([]);
    await rodrigo.action(api.whatsapp.sendAccountMessage, { conversationId: 11, content: "Bom dia!" });
    expect(await rodrigo.query(api.whatsappDrafts.list, {})).toEqual([]);
  });

  test("rascunho salvo durante o envio fica, com a mensagem que o agente leu", async () => {
    const { rodrigo, agent } = await team();
    duringSend = async () => {
      vi.setSystemTime(NOW + 1000);
      await agent.action(api.whatsappDrafts.save, {
        chatwootConversationId: 11, content: "Nova", lastMessageId: 109,
      });
    };
    await rodrigo.action(api.whatsapp.sendAccountMessage, { conversationId: 11, content: "Bom dia!" });
    expect(await rodrigo.query(api.whatsappDrafts.list, {})).toMatchObject([
      { content: "Nova", lastMessageId: 109 },
    ]);
  });

  test("token de agente não manda nada para fora", async () => {
    const { agent, rodrigo, userId } = await team();
    const refused = /Agente não fala com o cliente/;
    await expect(
      agent.action(api.whatsapp.sendAccountMessage, { conversationId: 11, content: "Oi" })
    ).rejects.toThrow(refused);
    await expect(
      agent.action(api.whatsapp.sendTemplateMessage, {
        conversationId: 11, name: "proposta", language: "pt_BR", version: "x", values: {},
      })
    ).rejects.toThrow(refused);
    const open = {
      chatwootConversationId: 11, subject: "Ar não gela", assigneeId: userId, dueAt: NOW + DAY,
    };
    await expect(
      agent.action(api.whatsappCases.open, { ...open, notifyCustomer: true })
    ).rejects.toThrow(refused);
    const { caseId } = await agent.action(api.whatsappCases.open, { ...open, notifyCustomer: false });
    await expect(
      agent.action(api.whatsappCases.close, { caseId, resolution: "Feito", notifyCustomer: true })
    ).rejects.toThrow(refused);
    await expect(
      agent.action(api.whatsappCases.emailConversation, { caseId, recipientId: userId })
    ).rejects.toThrow(refused);
    expect(posts).toEqual([]);
    expect((await rodrigo.query(api.whatsappCases.listMine, {})).cases).toHaveLength(1);
  });

  test("fora das 24 horas só aceita modelo aprovado e completo", async () => {
    const { agent, rodrigo } = await team();
    rows[0]!.canReply = false;
    const save = (over: object) =>
      agent.action(api.whatsappDrafts.save, { chatwootConversationId: 11, ...over });
    const template = (values: Record<string, string>) => ({
      template: { name: "proposta", language: "pt_BR", values },
    });
    await expect(save({ content: "Oi" })).rejects.toThrow(/24 horas/);
    await expect(save({})).rejects.toThrow(/só um dos dois/);
    await expect(save(template({ cliente: "Maria" }))).rejects.toThrow(/Falta: obra/);
    await save(template({ cliente: "Maria", obra: "Vila Exemplo" }));
    expect(await rodrigo.query(api.whatsappDrafts.list, {})).toMatchObject([
      { content: "Olá Maria, podemos conversar sobre Vila Exemplo?" },
    ]);
  });
});

describe("Propostas para retomar", () => {
  type T = Awaited<ReturnType<typeof team>>;
  const linkBudget = async (
    { t, userId }: Pick<T, "t" | "userId">, id: number, stage: "concluido" | "em_andamento" = "concluido"
  ) =>
    await t.run(async (ctx) => {
      const budgetCardId = await ctx.db.insert("budgetCards", {
        title: `Obra ${id}`, client: "Cliente Exemplo", stage, position: id, assigneeIds: [],
        createdBy: userId, createdAt: NOW, updatedAt: NOW,
      });
      await ctx.db.insert("whatsappConversationLinks", {
        chatwootConversationId: id, chatwootInboxId: 16, chatwootContactId: 500 + id,
        budgetCardId, createdAt: NOW, updatedAt: NOW,
      });
      return budgetCardId;
    });

  test("lista a concluída parada na conversa mais recente e some ao dispensar", async () => {
    const all = await team();
    const { t, rodrigo, renata } = all;
    rows = [
      // Cliente voltou em outra conversa (111), e a última palavra foi nossa.
      { id: 111, inbox: 16, type: 1, at: NOW - 5 * DAY, canReply: false },
      { id: 11, inbox: 16, type: 1, at: NOW - 30 * DAY },
      { id: 12, inbox: 16, type: 1, at: NOW - DAY },
      { id: 13, inbox: 16, type: 0, at: NOW - 9 * DAY },
      { id: 14, inbox: 16, type: 1, at: NOW - 9 * DAY },
    ];
    const budgetCardId = await linkBudget(all, 11);
    const other = await linkBudget(all, 12);
    await linkBudget(all, 13);
    await linkBudget(all, 14, "em_andamento");
    const { proposals } = await rodrigo.action(api.whatsappFollowUps.list, {});
    expect(proposals).toMatchObject([
      { title: "Obra 11", linkConversationId: 11, chatwootConversationId: 111, canReply: false },
    ]);
    expect((await renata.action(api.whatsappFollowUps.list, {})).proposals).toEqual([]);
    const row = { linkConversationId: 11, budgetCardId };
    await expect(renata.mutation(api.whatsappFollowUps.dismiss, row)).rejects.toThrow(
      /linha que você não atende/
    );
    await expect(
      rodrigo.mutation(api.whatsappFollowUps.dismiss, { ...row, budgetCardId: other })
    ).rejects.toThrow(/outro orçamento/);
    const lilian = await withUser(t, {
      clerkId: "lilian", roles: [], whatsappInboxId: 16,
      permissionGrants: ["atendimentos.read", "atendimentos.write"],
    });
    await expect(lilian.mutation(api.whatsappFollowUps.dismiss, row)).rejects.toThrow(/quadro de orçamentos/);
    await rodrigo.mutation(api.whatsappFollowUps.dismiss, row);
    expect((await rodrigo.action(api.whatsappFollowUps.list, {})).proposals).toEqual([]);
  });

  test("proposta antiga aparece mesmo atrás de muitas recentes e de um contato apagado", async () => {
    const all = await team();
    await linkBudget(all, 1);
    for (let id = 2; id <= 50; id++) await linkBudget(all, id);
    rows = [{ id: 1, inbox: 16, type: 1, at: NOW - 9 * DAY }];
    for (let id = 2; id < 50; id++) rows.push({ id, inbox: 16, type: 1, at: NOW - DAY });
    gone = 550;
    const found = await all.rodrigo.action(api.whatsappFollowUps.list, {});
    expect(found).toMatchObject({ proposals: [{ title: "Obra 1" }], truncated: false });
  });
});
