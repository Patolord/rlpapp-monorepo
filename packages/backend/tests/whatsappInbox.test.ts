import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import { clearInboxScopeCache } from "../convex/model/whatsapp/scope";
import { setup, withUser } from "./helpers";

const lines = [
  { id: 16, name: "Rlp Engenharia WhatsApp" },
  { id: 17, name: "Renata Rlp Engenharia WhatsApp" },
];
const conversations = lines.map((line) => ({
  id: line.id + 100,
  inbox_id: line.id,
  status: "open",
  waiting_since: 1_700_000_000,
  meta: { sender: { name: "Cliente", id: 42 } },
}));

beforeEach(() => {
  clearInboxScopeCache();
  vi.stubEnv("CHATWOOT_API_TOKEN", "test-token");
  vi.stubEnv("CHATWOOT_SEND_ENABLED", "true");
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const { pathname, searchParams } = new URL(url);
    const path = pathname.replace(/^\/api\/v1\/accounts\/\d+/, "");
    if (init?.method === "POST") return Response.json({ id: 99, message_type: 1 });
    if (path === "/inboxes") return Response.json({ payload: lines });
    if (path === "/agents") return Response.json([
      { id: 1, email: "rodrigo@example.com", role: "administrator" },
      { id: 2, email: "renata@example.com", role: "agent" },
    ]);
    if (path === "/inbox_members/16") return Response.json({ payload: [{ id: 1 }] });
    if (path === "/inbox_members/17") return Response.json({ payload: [{ id: 2 }] });
    if (path === "/contacts/search") return Response.json({ payload: [{ id: 42 }] });
    if (path === "/contacts/42/conversations") return Response.json({ payload: conversations });
    if (path === "/conversations") {
      const id = searchParams.get("inbox_id");
      const payload = conversations.filter((row) =>
        (!id || row.inbox_id === Number(id)) && row.status === searchParams.get("status")
      );
      return Response.json({ data: { payload, meta: { all_count: payload.length } } });
    }
    const row = conversations.find((item) => path === `/conversations/${item.id}`);
    return row ? Response.json(row) : Response.json({}, { status: 404 });
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  clearInboxScopeCache();
});

describe("Linha de atendimento por usuário", () => {
  test("a linha selecionada limita a diretoria até nas buscas, indicadores e ações por ID", async () => {
    const t = setup();
    const director = await withUser(t, {
      clerkId: "director", roles: ["director"], email: "rodrigo@example.com",
    });
    const id = (await director.query(api.users.getCurrentUser, {}))!._id;
    await director.mutation(api.users.update, { id, whatsappInboxId: 16 });
    await director.mutation(api.users.update, { id, name: "Rodrigo" });
    expect((await director.query(api.users.getCurrentUser, {}))?.whatsappInboxId).toBe(16);
    expect(await director.action(api.whatsapp.listAccountInboxes, {})).toMatchObject({
      allInboxes: false, inboxes: [lines[0]],
    });
    for (const args of [{ status: "open" as const }, { search: "Cliente" }]) {
      const list = await director.action(api.whatsapp.listAccountConversations, args);
      expect(list.conversations.map((row) => row.inboxId)).toEqual([16]);
    }
    const other = await director.action(api.whatsapp.listAccountConversations, { inboxId: 17 });
    expect(other.conversations).toEqual([]);
    const metrics = await director.action(api.whatsapp.getMetrics, {});
    expect(metrics).toMatchObject({ openCount: 1, waitingCount: 1, byInbox: [{ inboxId: 16 }] });
    const blocked = await director.action(api.whatsapp.listAccountMessages, { conversationId: 117 });
    expect(blocked.message).toMatch(/não atende/);
    await expect(director.action(api.whatsapp.getContext, { chatwootConversationId: 117 }))
      .rejects.toThrow(/não atende/);
    await expect(director.action(api.whatsapp.sendAccountMessage, { conversationId: 117, content: "Oi" }))
      .rejects.toThrow(/não atende/);
    await expect(director.action(api.whatsapp.markAccountConversationRead, { conversationId: 117 }))
      .rejects.toThrow(/não atende/);
    await expect(director.action(api.whatsapp.editChatwootContact, {
      chatwootConversationId: 117, expectedContactId: 42, name: "Ana", company: "Omini", email: "",
    })).rejects.toThrow(/não atende/);
    await expect(director.action(api.whatsapp.registerCustomerContact, {
      chatwootConversationId: 117, expectedPhone: "+5511985782307", name: "Ana", customerName: "Omini",
    })).rejects.toThrow(/não atende/);
    expect(vi.mocked(fetch).mock.calls.some(([, init]) =>
      init?.method === "POST" || init?.method === "PUT"
    )).toBe(false);
    expect(await director.action(api.whatsapp.markAccountConversationRead, { conversationId: 116 }))
      .toBe(true);
    // As opções de administração continuam disponíveis para editar outros usuários.
    expect(await director.action(api.whatsapp.listInboxOptions, {})).toHaveLength(2);
    await director.mutation(api.users.update, { id, whatsappInboxId: null });
    expect((await director.action(api.whatsapp.listAccountInboxes, {})).inboxes).toHaveLength(2);
  });

  test("a restrição vale para admin do Chatwoot e não concede linhas a outro atendente", async () => {
    const t = setup();
    const admin = await withUser(t, { clerkId: "admin", roles: ["admin"] });
    const rodrigo = await withUser(t, {
      clerkId: "rod", roles: ["engenharia"], email: "rodrigo@example.com",
    });
    const renata = await withUser(t, {
      clerkId: "ren", roles: ["engenharia"], email: "renata@example.com",
    });
    const id = (await rodrigo.query(api.users.getCurrentUser, {}))!._id;
    await admin.mutation(api.users.update, { id, whatsappInboxId: 16 });
    expect((await rodrigo.action(api.whatsapp.listAccountInboxes, {})).inboxes).toMatchObject([lines[0]]);
    expect((await renata.action(api.whatsapp.listAccountInboxes, {})).inboxes).toMatchObject([lines[1]]);
    const otherId = (await renata.query(api.users.getCurrentUser, {}))!._id;
    await expect(renata.action(api.whatsapp.listInboxOptions, {})).rejects.toThrow();
    await expect(renata.mutation(api.users.update, { id: otherId, whatsappInboxId: 16 })).rejects.toThrow();
    await expect(admin.mutation(api.users.update, { id, whatsappInboxId: -1 })).rejects.toThrow(/válida/);
    await admin.mutation(api.users.update, { id: otherId, whatsappInboxId: 16 });
    const restricted = await renata.action(api.whatsapp.listAccountInboxes, {});
    expect(restricted.inboxes).toEqual([]);
    expect(restricted.message).toMatch(/não tem acesso/);
  });
});
