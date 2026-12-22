import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import { clearInboxScopeCache } from "../convex/model/whatsapp/scope";
import { setup, withUser } from "./helpers";

const CHATWOOT = "https://chatwoot.upcraftcrew.com/api/v1/accounts/4";

type Call = { url: string; method: string; body: string | null };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function stubChatwoot(handler: (url: string, call: Call) => Response | undefined): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    let body: string | null = null;
    if (typeof init?.body === "string") body = init.body;
    const call: Call = { url, method: init?.method ?? "GET", body };
    calls.push(call);
    return handler(url, call) ?? json({ error: "not found" }, 404);
  });
  return calls;
}

// Quem tem `atendimentos.todas_linhas` vê todas as linhas sem consultar os atendentes.
const ENG_ALL_LINES = {
  clerkId: "eng1",
  roles: ["engenharia" as const],
  permissionGrants: ["atendimentos.todas_linhas" as const],
};

const conversationPayload = {
  id: 101,
  inbox_id: 16,
  status: "open",
  unread_count: 1,
  created_at: 1_700_000_000,
  last_activity_at: 1_700_000_100,
  waiting_since: 1_700_000_090,
  meta: {
    sender: {
      id: 55,
      name: "Maria Silva",
      phone_number: "+5511985782307",
    },
  },
  messages: [
    {
      id: 9,
      content: "Oi, e o prazo da obra?",
      message_type: 0,
      created_at: 1_700_000_090,
      private: false,
      attachments: [],
    },
  ],
};

beforeEach(() => {
  process.env.CHATWOOT_API_TOKEN = "cw-test-token";
  process.env.CHATWOOT_BASE_URL = "https://chatwoot.upcraftcrew.com";
  process.env.CHATWOOT_ACCOUNT_ID = "4";
  process.env.CHATWOOT_SEND_ENABLED = "true";
  clearInboxScopeCache();
  stubChatwoot((url) => {
    const match = url.match(/\/conversations\/(\d+)$/);
    return match ? json({ ...conversationPayload, id: Number(match[1]) }) : undefined;
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.CHATWOOT_API_TOKEN;
  delete process.env.CHATWOOT_BASE_URL;
  delete process.env.CHATWOOT_ACCOUNT_ID;
  delete process.env.CHATWOOT_SEND_ENABLED;
});

describe("WhatsApp / Chatwoot", () => {
  test("sem token avisa e não quebra a listagem", async () => {
    delete process.env.CHATWOOT_API_TOKEN;
    const t = setup();
    const asEng = await withUser(t, ENG_ALL_LINES);
    const inboxes = await asEng.action(api.whatsapp.listAccountInboxes, {});
    expect(inboxes.configured).toBe(false);
    expect(inboxes.message).toMatch(/CHATWOOT_API_TOKEN/);
    const list = await asEng.action(api.whatsapp.listAccountConversations, {});
    expect(list.configured).toBe(false);
    expect(list.conversations).toEqual([]);
  });

  test("lista caixas, conversas e mensagens da API", async () => {
    const t = setup();
    const calls = stubChatwoot((url) => {
      if (url.startsWith(`${CHATWOOT}/inboxes`)) {
        return json({
          payload: [
            {
              id: 16,
              name: "Rlp Engenharia WhatsApp",
              channel_type: "Channel::Whatsapp",
              phone_number: "+5511985782307",
            },
          ],
        });
      }
      if (url.startsWith(`${CHATWOOT}/conversations/101/messages`)) {
        return json({
          payload: [
            {
              id: 9,
              content: "Oi, e o prazo da obra?",
              message_type: 0,
              created_at: 1_700_000_090,
              private: false,
              attachments: [{ id: 1, file_type: "audio", data_url: "https://x/a.ogg" }],
            },
            {
              id: 10,
              content: "Vou verificar",
              message_type: 1,
              created_at: 1_700_000_120,
              private: false,
              status: "failed",
              content_attributes: { external_error: "Janela de 24 horas expirada" },
              attachments: [],
            },
            {
              id: 11,
              content: "Cliente pediu desconto, ver com o Rodrigo",
              message_type: 1,
              created_at: 1_700_000_130,
              private: true,
              status: "sent",
              attachments: [],
            },
          ],
        });
      }
      if (url.startsWith(`${CHATWOOT}/conversations`)) {
        const answered = {
          ...conversationPayload,
          id: 102,
          waiting_since: 0,
          // A última de `messages` é atividade; a de verdade vem à parte.
          messages: [{ id: 21, content: "Conversa atribuída", message_type: 2, created_at: 5 }],
          last_non_activity_message: {
            id: 20,
            content: "Já agendamos",
            message_type: 1,
            created_at: 4,
            private: false,
          },
        };
        return json({
          data: { payload: [conversationPayload, answered], meta: { all_count: 2 } },
        });
      }
      return undefined;
    });
    const asEng = await withUser(t, ENG_ALL_LINES);
    const inboxes = await asEng.action(api.whatsapp.listAccountInboxes, {});
    expect(inboxes.inboxes[0]?.name).toBe("Rlp Engenharia WhatsApp");
    const list = await asEng.action(api.whatsapp.listAccountConversations, { status: "open" });
    expect(list.conversations[0]).toMatchObject({
      id: 101,
      canReply: true,
      inboxId: 16,
      sender: { name: "Maria Silva", phoneNumber: "+5511985782307" },
      lastMessage: { messageType: "incoming" },
      awaitingReply: true,
    });
    expect(list.conversations[1]).toMatchObject({
      id: 102,
      waitingSince: null,
      awaitingReply: false,
      lastMessage: { id: 20, content: "Já agendamos" },
    });
    expect(list.hasMore).toBe(false);
    const thread = await asEng.action(api.whatsapp.listAccountMessages, { conversationId: 101 });
    expect(thread.messages).toHaveLength(3);
    expect(thread.hasOlder).toBe(false);
    expect(thread.messages[0]?.attachments[0]?.fileType).toBe("audio");
    expect(thread.messages[1]).toMatchObject({
      status: "failed",
      errorMessage: "Janela de 24 horas expirada",
      private: false,
    });
    expect(thread.messages[2]).toMatchObject({ private: true, errorMessage: null });
    expect(calls[0]?.url).toContain("/inboxes");

    await asEng.action(api.whatsapp.listAccountMessages, { conversationId: 101, before: 9 });
    expect(calls.at(-1)?.url).toContain("/conversations/101/messages?before=9");
  });

  test("erros do Chatwoot chegam em português, sem o HTML da resposta", async () => {
    const t = setup();
    stubChatwoot((url) => {
      if (url.includes("/conversations/101/messages")) {
        return new Response("<!DOCTYPE html><title>Just a moment...</title>", {
          status: 403,
          headers: { "Content-Type": "text/html" },
        });
      }
      if (url.startsWith(`${CHATWOOT}/conversations`)) {
        return json({ error: "Invalid Access Token" }, 401);
      }
      return undefined;
    });
    const asEng = await withUser(t, ENG_ALL_LINES);
    const thread = await asEng.action(api.whatsapp.listAccountMessages, { conversationId: 101 });
    expect(thread.message).toMatch(/negou o acesso/);
    expect(thread.message).not.toContain("<");
    const list = await asEng.action(api.whatsapp.listAccountConversations, {});
    expect(list.message).toMatch(/recusou o token/);

    vi.stubGlobal("fetch", async () => {
      throw new TypeError("fetch failed");
    });
    await expect(
      asEng.action(api.whatsapp.sendAccountMessage, { conversationId: 101, content: "Oi" })
    ).rejects.toThrow(/Não foi possível falar com o Chatwoot/);
  });

  test("sem CHATWOOT_SEND_ENABLED o ambiente só lê", async () => {
    const t = setup();
    const calls = stubChatwoot((url, call) => {
      if (url.endsWith("/conversations/101/update_last_seen") && call.method === "POST") {
        return new Response(null, { status: 200 });
      }
      if (url.startsWith(`${CHATWOOT}/inboxes`)) return json({ payload: [] });
      return undefined;
    });
    const asEng = await withUser(t, ENG_ALL_LINES);

    expect((await asEng.action(api.whatsapp.listAccountInboxes, {})).sendEnabled).toBe(true);
    expect(
      await asEng.action(api.whatsapp.markAccountConversationRead, { conversationId: 101 })
    ).toBe(true);
    expect(calls.at(-1)).toMatchObject({ method: "POST" });
    expect(calls.at(-1)?.url).toContain("/conversations/101/update_last_seen");

    delete process.env.CHATWOOT_SEND_ENABLED;
    const before = calls.length;
    expect((await asEng.action(api.whatsapp.listAccountInboxes, {})).sendEnabled).toBe(false);
    expect(
      await asEng.action(api.whatsapp.markAccountConversationRead, { conversationId: 101 })
    ).toBe(false);
    await expect(
      asEng.action(api.whatsapp.sendAccountMessage, { conversationId: 101, content: "Oi" })
    ).rejects.toThrow(/CHATWOOT_SEND_ENABLED/);
    expect(calls.slice(before).map((call) => call.method)).toEqual(["GET"]);
  });

  test("cada atendente vê só as linhas de que é membro no Chatwoot", async () => {
    const t = setup();
    const conversation = (id: number, inboxId: number) => ({
      ...conversationPayload,
      id,
      inbox_id: inboxId,
    });
    const calls = stubChatwoot((url) => {
      const path = url.slice(CHATWOOT.length);
      if (path === "/agents") {
        return json([
          { id: 7, name: "Lilian", email: "Lilian@RLPeng.com.br", role: "agent" },
          { id: 8, name: "Rodrigo", email: "rodrigo@rlpeng.com.br", role: "administrator" },
        ]);
      }
      if (path === "/inboxes") {
        return json({
          payload: [
            { id: 16, name: "Rlp Engenharia WhatsApp" },
            { id: 17, name: "Lilian Rlp Engenharia WhatsApp" },
          ],
        });
      }
      if (path === "/inbox_members/16") return json({ payload: [{ id: 8 }] });
      if (path === "/inbox_members/17") return json({ payload: [{ id: 7 }, { id: 8 }] });
      if (path === "/conversations/102") return json(conversation(102, 16));
      if (path.startsWith("/conversations/101/messages")) return json({ payload: [] });
      if (path === "/conversations/101") return json(conversation(101, 17));
      if (path.startsWith("/conversations?")) {
        const inboxId = Number(new URL(url).searchParams.get("inbox_id"));
        const rows = inboxId === 17 ? [conversation(101, 17)] : [conversation(102, 16)];
        return json({ data: { payload: rows, meta: { all_count: rows.length } } });
      }
      return undefined;
    });

    const asLilian = await withUser(t, {
      clerkId: "lilian",
      roles: ["engenharia"],
      email: "lilian@rlpeng.com.br",
    });
    const inboxes = await asLilian.action(api.whatsapp.listAccountInboxes, {});
    expect(inboxes).toMatchObject({ allInboxes: false, message: null });
    expect(inboxes.inboxes.map((inbox) => inbox.id)).toEqual([17]);

    const list = await asLilian.action(api.whatsapp.listAccountConversations, {});
    expect(list.conversations.map((row) => row.id)).toEqual([101]);
    expect(calls.some((call) => call.url.includes("inbox_id=16"))).toBe(false);
    const other = await asLilian.action(api.whatsapp.listAccountConversations, { inboxId: 16 });
    expect(other.conversations).toEqual([]);

    const metrics = await asLilian.action(api.whatsapp.getMetrics, {});
    expect(metrics.byInbox.map((row) => row.inboxId)).toEqual([17]);
    expect(metrics.openCount).toBe(1);

    expect(
      (await asLilian.action(api.whatsapp.listAccountMessages, { conversationId: 101 })).message
    ).toBeNull();
    const blocked = await asLilian.action(api.whatsapp.listAccountMessages, {
      conversationId: 102,
    });
    expect(blocked.message).toMatch(/linha que você não atende/);
    await expect(
      asLilian.action(api.whatsapp.sendAccountMessage, { conversationId: 102, content: "Oi" })
    ).rejects.toThrow(/linha que você não atende/);
    await expect(
      asLilian.action(api.whatsapp.markAccountConversationRead, { conversationId: 102 })
    ).rejects.toThrow(/linha que você não atende/);
    expect(calls.filter((call) => call.method === "POST")).toEqual([]);

    const asRodrigo = await withUser(t, {
      clerkId: "rodrigo",
      roles: ["engenharia"],
      email: "rodrigo@rlpeng.com.br",
    });
    const projectId = await t.run((ctx) => ctx.db.insert("projects", {
      name: "Obra da outra linha", floors: [], createdAt: Date.now(),
    }));
    const otherLine = { chatwootConversationId: 102 };
    await asRodrigo.action(api.whatsapp.link, { ...otherLine, projectId });
    await expect(asLilian.action(api.whatsapp.getContext, otherLine)).rejects.toThrow(/não atende/);
    await expect(asLilian.action(api.whatsapp.link, { ...otherLine, projectId })).rejects.toThrow(/não atende/);
    await expect(asLilian.action(api.whatsapp.unlink, otherLine)).rejects.toThrow(/não atende/);
    await expect(asLilian.action(api.whatsapp.editChatwootContact, {
      ...otherLine, expectedContactId: 55, name: "Maria", email: "", company: "",
    })).rejects.toThrow(/não atende/);
    await expect(asLilian.action(api.whatsapp.registerCustomerContact, {
      ...otherLine, expectedPhone: "+5511985782307", name: "Maria", customerName: "Omini",
    })).rejects.toThrow(/não atende/);
    expect(calls.some((call) => call.method === "PUT")).toBe(false);
    // As duas conversas têm o mesmo remetente. A sugestão respeita as linhas visíveis.
    const sameContact = { chatwootConversationId: 101 };
    expect((await asLilian.action(api.whatsapp.getContext, sameContact)).history).toBeNull();
    expect((await asRodrigo.action(api.whatsapp.getContext, sameContact)).history?.project._id)
      .toBe(projectId);
    await asLilian.action(api.whatsapp.link, { ...sameContact, projectId });
    expect((await asLilian.action(api.whatsapp.getContext, sameContact)).link).toMatchObject({
      chatwootContactId: 55, phoneNormalized: "5511985782307", projectId,
    });
    await asLilian.action(api.whatsapp.unlink, sameContact);

    const adminInboxes = await asRodrigo.action(api.whatsapp.listAccountInboxes, {});
    expect(adminInboxes.allInboxes).toBe(true);
    expect(adminInboxes.inboxes).toHaveLength(2);

    const asStranger = await withUser(t, {
      clerkId: "x",
      roles: ["engenharia"],
      email: "outra@rlpeng.com.br",
    });
    await expect(asStranger.action(api.whatsapp.getContext, sameContact)).rejects.toThrow(/Nenhum atendente/);
    const strangerList = await asStranger.action(api.whatsapp.listAccountConversations, {});
    expect(strangerList.conversations).toEqual([]);
    expect(strangerList.message).toMatch(/Nenhum atendente do Chatwoot usa o e-mail/);
    expect(calls.filter((call) => call.url.endsWith("/agents"))).toHaveLength(1);
  });

  test("carrega mais páginas de conversas e diz quando há mais", async () => {
    const t = setup();
    const page = (start: number, size: number) =>
      Array.from({ length: size }, (_, index) => ({
        ...conversationPayload,
        id: start + index,
      }));
    const calls = stubChatwoot((url) => {
      if (!url.startsWith(`${CHATWOOT}/conversations?`)) return undefined;
      const pageNumber = Number(new URL(url).searchParams.get("page"));
      if (pageNumber === 1) return json({ data: { payload: page(1000, 25), meta: {} } });
      if (pageNumber === 2) return json({ data: { payload: page(2000, 25), meta: {} } });
      return json({ data: { payload: page(3000, 3), meta: {} } });
    });
    const asEng = await withUser(t, ENG_ALL_LINES);
    const first = await asEng.action(api.whatsapp.listAccountConversations, {});
    expect(first.conversations).toHaveLength(25);
    expect(first.hasMore).toBe(true);
    const all = await asEng.action(api.whatsapp.listAccountConversations, { pages: 5 });
    expect(all.conversations).toHaveLength(53);
    expect(all.hasMore).toBe(false);
    expect(calls).toHaveLength(4);
  });

  test("busca conversas pelo nome ou telefone do contato", async () => {
    const t = setup();
    const calls = stubChatwoot((url) => {
      if (url.startsWith(`${CHATWOOT}/contacts/search`)) {
        return json({ meta: { count: 1 }, payload: [{ id: 55, name: "Maria Silva" }] });
      }
      if (url.startsWith(`${CHATWOOT}/contacts/55/conversations`)) {
        return json({
          payload: [
            conversationPayload,
            { ...conversationPayload, id: 102, inbox_id: 17 },
            { ...conversationPayload, id: 103, status: "resolved" },
          ],
        });
      }
      return undefined;
    });
    const asEng = await withUser(t, ENG_ALL_LINES);
    const result = await asEng.action(api.whatsapp.listAccountConversations, {
      search: "(11) 98578-2307",
      inboxId: 16,
      status: "open",
    });
    expect(result.conversations.map((row) => row.id)).toEqual([101]);
    expect(new URL(calls[0]!.url).searchParams.get("q")).toBe("11985782307");
  });

  test("envia resposta e recusa técnico sem a permissão", async () => {
    const t = setup();
    stubChatwoot((url, call) => {
      if (call.method === "POST" && url.includes("/messages")) {
        expect(JSON.parse(call.body ?? "{}")).toMatchObject({
          content: "Fechamos para amanhã",
          message_type: "outgoing",
        });
        return json({
          id: 11,
          content: "Fechamos para amanhã",
          message_type: 1,
          created_at: 1_700_000_200,
          private: false,
          attachments: [],
        });
      }
      return undefined;
    });
    const asEng = await withUser(t, ENG_ALL_LINES);
    const sent = await asEng.action(api.whatsapp.sendAccountMessage, {
      conversationId: 101,
      content: "Fechamos para amanhã",
    });
    expect(sent.content).toBe("Fechamos para amanhã");
    const audit = await t.run(async (ctx) =>
      ctx.db
        .query("auditLogs")
        .filter((q) => q.eq(q.field("tableName"), "whatsappMessages"))
        .collect()
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ recordId: "101:11", action: "create" });
    await expect(
      asEng.action(api.whatsapp.sendAccountMessage, { conversationId: 101, content: "   " })
    ).rejects.toThrow("Escreva a mensagem antes de enviar.");
    const asQr = await withUser(t, { clerkId: "qr1", roles: ["qr_operator"] });
    await expect(asQr.action(api.whatsapp.listAccountConversations, {})).rejects.toThrow(
      "atendimentos do WhatsApp"
    );
  });

  test("localiza cliente pelo telefone e vincula a obra", async () => {
    const t = setup();
    const asEng = await withUser(t, ENG_ALL_LINES);
    const { customerId, projectId } = await t.run(async (ctx) => {
      const customerId = await ctx.db.insert("customers", {
        name: "Maria Silva",
        nameNormalized: "maria silva",
        phone: "(11) 98578-2307",
        active: true,
        createdAt: Date.now(),
      });
      await ctx.db.insert("customerContacts", {
        customerId,
        name: "Maria",
        phone: "1185782307",
        createdAt: Date.now(),
      });
      const projectId = await ctx.db.insert("projects", {
        name: "Edifício Aurora",
        slug: "edificio-aurora",
        customerId,
        legacyNumber: 1823,
        status: "in_progress",
        floors: [],
        createdAt: Date.now(),
      });
      return { customerId, projectId };
    });

    const found = await asEng.action(api.whatsapp.getContext, {
      chatwootConversationId: 101,
    });
    expect(found.matchKind).toBe("phone");
    expect(found.customer?._id).toBe(customerId);
    expect(found.projects[0]?._id).toBe(projectId);

    const linkId = await asEng.action(api.whatsapp.link, {
      chatwootConversationId: 101,
      projectId,
    });
    expect(linkId).toBeTruthy();
    const linked = await asEng.action(api.whatsapp.getContext, {
      chatwootConversationId: 101,
    });
    expect(linked.matchKind).toBe("link");
    expect(linked.history?.project.name).toBe("Edifício Aurora");
    expect(linked.history?.contractTotalCents).toBe(0);

    const sameContact = await asEng.action(api.whatsapp.getContext, {
      chatwootConversationId: 105,
    });
    expect(sameContact.matchKind).toBe("contact");
    expect(sameContact.link).toBeNull();
    expect(sameContact.history?.project._id).toBe(projectId);
    await asEng.action(api.whatsapp.unlink, { chatwootConversationId: 105 });
    const stillLinked = await asEng.action(api.whatsapp.getContext, { chatwootConversationId: 101 });
    expect(stillLinked.link?.projectId).toBe(projectId);

    await asEng.action(api.whatsapp.unlink, { chatwootConversationId: 101 });
    const after = await asEng.action(api.whatsapp.getContext, {
      chatwootConversationId: 101,
    });
    expect(after.link).toBeNull();
    expect(after.matchKind).toBe("phone");
  });

  test("vincular a obra de outro cliente troca o cliente do vínculo", async () => {
    const t = setup();
    const asEng = await withUser(t, ENG_ALL_LINES);
    const { phoneCustomerId, otherCustomerId, otherProjectId } = await t.run(async (ctx) => {
      const phoneCustomerId = await ctx.db.insert("customers", {
        name: "Maria Silva",
        nameNormalized: "maria silva",
        phone: "11985782307",
        active: true,
        createdAt: Date.now(),
      });
      const otherCustomerId = await ctx.db.insert("customers", {
        name: "Construtora Alfa",
        nameNormalized: "construtora alfa",
        active: true,
        createdAt: Date.now(),
      });
      const otherProjectId = await ctx.db.insert("projects", {
        name: "Torre Alfa",
        slug: "torre-alfa",
        customerId: otherCustomerId,
        floors: [],
        createdAt: Date.now(),
      });
      return { phoneCustomerId, otherCustomerId, otherProjectId };
    });

    await expect(
      asEng.action(api.whatsapp.link, { chatwootConversationId: 202 })
    ).rejects.toThrow(/Escolha a obra/);
    await asEng.action(api.whatsapp.link, {
      chatwootConversationId: 202,
      customerId: phoneCustomerId,
    });
    const customerOnly = await asEng.action(api.whatsapp.getContext, {
      chatwootConversationId: 202,
    });
    expect(customerOnly.customer?._id).toBe(phoneCustomerId);
    expect(customerOnly.history).toBeNull();

    await asEng.action(api.whatsapp.link, {
      chatwootConversationId: 202,
      projectId: otherProjectId,
    });
    const manual = await asEng.action(api.whatsapp.getContext, { chatwootConversationId: 202 });
    expect(manual.link?.projectId).toBe(otherProjectId);
    expect(manual.link?.phoneNormalized).toBe("5511985782307");
    expect(manual.customer?._id).toBe(otherCustomerId);
    expect(manual.history?.project._id).toBe(otherProjectId);

    await t.run(async (ctx) => {
      await ctx.db.patch("projects", otherProjectId, { customerId: phoneCustomerId });
    });
    const moved = await asEng.action(api.whatsapp.getContext, { chatwootConversationId: 202 });
    expect(moved.customer?._id).toBe(phoneCustomerId);
    expect(moved.projects.map((project) => project._id)).toContain(otherProjectId);
  });

  test("só sugere a obra quando é a única ativa do cliente", async () => {
    const t = setup();
    const asEng = await withUser(t, ENG_ALL_LINES);
    await t.run(async (ctx) => {
      const customerId = await ctx.db.insert("customers", {
        name: "Maria Silva",
        nameNormalized: "maria silva",
        phone: "11985782307",
        active: true,
        createdAt: Date.now(),
      });
      for (let index = 0; index < 60; index += 1) {
        await ctx.db.insert("projects", {
          name: `Obra arquivada ${index}`,
          slug: `obra-arquivada-${index}`,
          customerId,
          status: "archived",
          floors: [],
          createdAt: Date.now(),
        });
      }
      for (const name of ["Obra A", "Obra B"]) {
        await ctx.db.insert("projects", {
          name,
          slug: name.toLowerCase().replace(" ", "-"),
          customerId,
          floors: [],
          createdAt: Date.now(),
        });
      }
    });
    const context = await asEng.action(api.whatsapp.getContext, {
      chatwootConversationId: 400,
    });
    expect(context.projects.map((project) => project.name).sort()).toEqual(["Obra A", "Obra B"]);
    expect(context.history).toBeNull();
  });

  test("conta conversas abertas e aguardando retorno por linha", async () => {
    const t = setup();
    stubChatwoot((url) => {
      if (url.startsWith(`${CHATWOOT}/inboxes`)) {
        return json({
          payload: [
            { id: 16, name: "Rlp Engenharia WhatsApp" },
            { id: 17, name: "Lilian Rlp Engenharia WhatsApp" },
          ],
        });
      }
      if (url.includes("status=open")) {
        return json({
          data: {
            payload: [
              conversationPayload,
              { ...conversationPayload, id: 102, inbox_id: 17, waiting_since: null, messages: [] },
            ],
          },
        });
      }
      if (url.includes("status=pending")) {
        return json({ data: { payload: [{ ...conversationPayload, id: 103, status: "pending" }] } });
      }
      return undefined;
    });
    const asEng = await withUser(t, ENG_ALL_LINES);
    const metrics = await asEng.action(api.whatsapp.getMetrics, {});
    expect(metrics).toMatchObject({
      openCount: 2,
      waitingCount: 1,
      pendingCount: 1,
      partial: false,
    });
    expect(metrics.byInbox.find((row) => row.inboxId === 16)).toMatchObject({
      openCount: 1,
      waitingCount: 1,
    });
    expect(metrics.byInbox.find((row) => row.inboxId === 17)).toMatchObject({
      inboxName: "Lilian Rlp Engenharia WhatsApp",
      openCount: 1,
      waitingCount: 0,
    });
  });

  test("marca as métricas como parciais quando há mais abertas que o varrido", async () => {
    const t = setup();
    stubChatwoot((url) => {
      if (url.startsWith(`${CHATWOOT}/inboxes`)) return json({ payload: [] });
      if (url.includes("status=open")) {
        const page = Number(new URL(url).searchParams.get("page"));
        return json({
          data: {
            meta: { all_count: 300 },
            payload: Array.from({ length: 25 }, (_, index) => ({
              ...conversationPayload,
              id: page * 100 + index,
            })),
          },
        });
      }
      if (url.includes("status=pending")) return json({ data: { payload: [] } });
      return undefined;
    });
    const asEng = await withUser(t, ENG_ALL_LINES);
    const metrics = await asEng.action(api.whatsapp.getMetrics, {});
    expect(metrics).toMatchObject({ openCount: 300, waitingCount: 250, partial: true });
  });

  test("busca obras pelo nome, inclusive antigas", async () => {
    const t = setup();
    const asEng = await withUser(t, ENG_ALL_LINES);
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", {
        name: "Residencial Bosque",
        slug: "residencial-bosque",
        legacyNumber: 99,
        floors: [],
        createdAt: Date.now(),
      });
      for (let index = 0; index < 250; index += 1) {
        await ctx.db.insert("projects", {
          name: `Obra recente ${index}`,
          slug: `obra-recente-${index}`,
          floors: [],
          createdAt: Date.now(),
        });
      }
    });
    const rows = await asEng.query(api.whatsapp.searchObras, { search: "bosque" });
    expect(rows.map((row) => row.name)).toEqual(["Residencial Bosque"]);
    const recent = await asEng.query(api.whatsapp.searchObras, { search: "" });
    expect(recent).toHaveLength(20);
  });

  test("compras não vê cadastro do cliente nem obras", async () => {
    const t = setup();
    const asBuyer = await withUser(t, { ...ENG_ALL_LINES, clerkId: "buy1", roles: ["compras"] });
    const projectId = await t.run(async (ctx) => {
      const customerId = await ctx.db.insert("customers", {
        name: "Maria Silva",
        nameNormalized: "maria silva",
        phone: "11985782307",
        taxId: "123.456.789-00",
        notes: "Paga em dia",
        active: true,
        createdAt: Date.now(),
      });
      return await ctx.db.insert("projects", {
        name: "Edifício Aurora",
        slug: "edificio-aurora",
        customerId,
        floors: [],
        createdAt: Date.now(),
      });
    });
    const context = await asBuyer.action(api.whatsapp.getContext, {
      chatwootConversationId: 500,
    });
    expect(context.customer).toMatchObject({ name: "Maria Silva", taxId: null, notes: null });
    expect(context.projects).toEqual([]);
    expect(context.history).toBeNull();
    expect(context.access).toEqual({ customerDetails: false, projects: false });
    await expect(asBuyer.query(api.whatsapp.searchObras, { search: "aurora" })).rejects.toThrow(
      /ver obras/
    );
    await expect(
      asBuyer.action(api.whatsapp.link, { chatwootConversationId: 500, projectId })
    ).rejects.toThrow(/ver obras/);
    const asEng = await withUser(t, ENG_ALL_LINES);
    const args = { chatwootConversationId: 500 };
    await asEng.action(api.whatsapp.link, { ...args, projectId });
    await expect(asBuyer.action(api.whatsapp.unlink, args)).rejects.toThrow(/ver obras/);
    await expect(asBuyer.action(api.whatsapp.link, { ...args, projectId: null })).rejects.toThrow(/ver obras/);
    expect((await asEng.action(api.whatsapp.getContext, args)).link?.projectId).toBe(projectId);
  });

  test("dossiê soma todos os contratos e respeita as permissões", async () => {
    const t = setup();
    const asEng = await withUser(t, ENG_ALL_LINES);
    const asLimited = await withUser(t, {
      ...ENG_ALL_LINES,
      clerkId: "eng2",
      roles: ["engenharia"],
      permissionDenials: ["contratos.read", "medicoes.read"],
    });
    await t.run(async (ctx) => {
      const user = await ctx.db
        .query("users")
        .withIndex("by_clerkId", (q) => q.eq("clerkId", "eng1"))
        .unique();
      const projectId = await ctx.db.insert("projects", {
        name: "Galpão Norte",
        slug: "galpao-norte",
        floors: [],
        createdAt: Date.now(),
      });
      for (let index = 0; index < 25; index += 1) {
        const contractId = await ctx.db.insert("contracts", {
          projectId,
          direction: "client_sale",
          title: `Contrato ${index}`,
          valueCents: 100_00,
          signedAt: index,
          createdAt: index,
        });
        await ctx.db.insert("medicoes", {
          projectId,
          contractId,
          sequence: 1,
          basis: "valor_fixo",
          amountCents: 40_00,
          status: "paga",
          referenceDate: index,
          createdBy: user!._id,
          createdAt: index,
        });
      }
      const hireId = await ctx.db.insert("contracts", {
        projectId,
        direction: "contractor_hire",
        title: "Empreiteiro",
        valueCents: 999_00,
        createdAt: 0,
      });
      await ctx.db.insert("medicoes", {
        projectId,
        contractId: hireId,
        sequence: 1,
        basis: "valor_fixo",
        amountCents: 999_00,
        status: "paga",
        referenceDate: 99,
        createdBy: user!._id,
        createdAt: 99,
      });
      await ctx.db.insert("whatsappConversationLinks", {
        chatwootConversationId: 300,
        projectId,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    });

    const full = await asEng.action(api.whatsapp.getContext, { chatwootConversationId: 300 });
    expect(full.history?.contractTotalCents).toBe(25 * 100_00);
    expect(full.history?.paidTotalCents).toBe(25 * 40_00);
    expect(full.history?.contracts?.length).toBeLessThan(25);
    expect(full.history?.contracts?.[0]?.title).toBe("Contrato 24");

    const limited = await asLimited.action(api.whatsapp.getContext, {
      chatwootConversationId: 300,
    });
    expect(limited.history?.project.name).toBe("Galpão Norte");
    expect(limited.history?.contracts).toBeNull();
    expect(limited.history?.medicoes).toBeNull();
    expect(limited.history?.contractTotalCents).toBeNull();
    expect(limited.history?.paidTotalCents).toBeNull();
    expect(limited.history?.takeoffs).toEqual([]);
  });
});
