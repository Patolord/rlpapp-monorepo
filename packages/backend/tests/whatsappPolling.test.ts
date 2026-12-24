import { applyChangedRows, markOf, marksOf } from "@rlpapp/shared/whatsapp/changes";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import { clearInboxScopeCache } from "../convex/model/whatsapp/scope";
import { setup, withUser } from "./helpers";

type Raw = Record<string, unknown> & { id: number };

let conversations: Raw[];
let messages: Raw[];
let down: boolean;
let withMeta: boolean;
let withEtag: boolean;
let requests: string[];

const conversation = (id: number, extra: Record<string, unknown> = {}): Raw => ({
  id,
  inbox_id: 16,
  status: "open",
  unread_count: 0,
  last_activity_at: 1_790_000_000 - id,
  waiting_since: 0,
  meta: { sender: { id: id + 1000, name: `Cliente ${id}`, phone_number: `+55119${id}` } },
  ...extra,
});
const message = (id: number, extra: Record<string, unknown> = {}): Raw => ({
  id,
  content: `Mensagem ${id}`,
  message_type: id % 2,
  created_at: 1_790_000_000 + id,
  status: "sent",
  ...extra,
});

beforeEach(() => {
  clearInboxScopeCache();
  conversations = Array.from({ length: 30 }, (_, index) => conversation(100 + index));
  messages = Array.from({ length: 20 }, (_, index) => message(index + 1));
  down = false;
  withMeta = true;
  withEtag = true;
  requests = [];
  vi.stubEnv("CHATWOOT_API_TOKEN", "test");
  // Como o Rails: ETag fraca do corpo, e 304 sem corpo quando ela confere.
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const response = answer(url);
    if (!response.ok || !withEtag) return response;
    const etag = `W/"${markOf(await response.clone().json())}"`;
    if (new Headers(init?.headers).get("If-None-Match") === etag) {
      requests.push("304");
      return new Response(null, { status: 304, headers: { ETag: etag } });
    }
    return new Response(await response.text(), { headers: { ETag: etag } });
  });
});

function answer(url: string): Response {
  const { pathname, searchParams } = new URL(url);
  const path = pathname.replace(/^\/api\/v1\/accounts\/\d+/, "");
  requests.push(path + (searchParams.get("page") ?? ""));
  if (down) return Response.json({}, { status: 502 });
  if (path === "/inboxes") return Response.json({ payload: [{ id: 16, name: "Linha A" }] });
  const rows = conversations.filter((row) => row.status === searchParams.get("status"));
  if (path === "/conversations/meta" && withMeta) {
    return Response.json({ meta: { all_count: rows.length } });
  }
  if (path === "/conversations") {
    const start = (Number(searchParams.get("page")) - 1) * 25;
    const payload = rows.slice(start, start + 25);
    return Response.json({ data: { payload, meta: { all_count: rows.length } } });
  }
  if (path.endsWith("/messages")) return Response.json({ payload: messages.slice(-20) });
  const one = conversations.find((row) => path === `/conversations/${row.id}`);
  return one ? Response.json(one) : Response.json({}, { status: 404 });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const attendant = () =>
  withUser(setup(), { clerkId: "ana", roles: ["engenharia"], whatsappInboxId: 16 });

describe("polling dos Atendimentos", () => {
  test.each([true, false])("a lista remontada é igual à inteira (ETag: %s)", async (etags) => {
    withEtag = etags;
    const user = await attendant();
    type Shown = Awaited<ReturnType<typeof full>>["conversations"];
    const full = () => user.action(api.whatsapp.listAccountConversations, { status: "open" });
    let shown: Shown = [];
    let hasMore = false;
    let tag: string | undefined;
    const poll = async () => {
      const known = marksOf(shown, hasMore);
      const result = await user.action(api.whatsapp.pollConversations, {
        status: "open", known, tag,
      });
      if (result) {
        tag = result.tag ?? undefined;
        shown = applyChangedRows(shown, result.conversations);
        hasMore = result.hasMore;
      }
      const expected = await full();
      expect(shown).toEqual(expected.conversations);
      expect(hasMore).toBe(expected.hasMore);
      return result?.conversations.filter((row) => typeof row !== "number").length ?? null;
    };

    expect(await poll()).toBe(25);
    expect(await poll()).toBeNull();
    expect(requests.includes("304")).toBe(etags);
    // Marcar como "Direto" não muda nada no Chatwoot, mas muda a lista.
    const direct = { chatwootConversationId: conversations[4]!.id, direct: true };
    vi.stubEnv("CHATWOOT_SEND_ENABLED", "true");
    await user.action(api.whatsapp.setDirect, direct);
    expect(await poll()).toBe(1);
    // Cliente escreve: a conversa sobe para o topo.
    const [last] = conversations.splice(20, 1);
    conversations.unshift({ ...last!, unread_count: 1, waiting_since: 1_790_000_100 });
    expect(await poll()).toBe(1);
    // Resolvida por um colega: sai da lista e entra a seguinte.
    conversations[3] = { ...conversations[3]!, status: "resolved" };
    expect(await poll()).toBe(1);
    // Entrega de mensagem na prévia e contato renomeado.
    conversations[5] = { ...conversations[5]!, last_non_activity_message: message(9, { status: "read" }) };
    conversations[6] = conversation(conversations[6]!.id, { meta: { sender: { id: 1, name: "Novo" } } });
    expect(await poll()).toBe(2);
    // Só muda se há mais páginas.
    conversations = conversations.filter((row) => row.status === "open").slice(0, 25);
    await poll();
    conversations.pop();
    expect(await poll()).toBe(0);
    expect(await poll()).toBeNull();
  });

  test("a conversa aberta recebe só mensagem nova, entregue, lida, editada ou apagada", async () => {
    const user = await attendant();
    const { messages: shown } = await user.action(api.whatsapp.listAccountMessages, {
      conversationId: 100,
    });
    const byId = new Map(shown.map((row) => [row.id, row]));
    let tag: string | undefined;
    const poll = async () => {
      const newest = [...byId.values()].sort((a, b) => b.id - a.id).slice(0, 20);
      const result = await user.action(api.whatsapp.pollMessages, {
        conversationId: 100,
        known: marksOf(newest),
        tag,
      });
      if (result) tag = result.tag ?? undefined;
      for (const row of result?.messages ?? []) byId.set(row.id, row);
      return result?.messages.map((row) => row.id) ?? null;
    };

    // Nada novo, mas a tela ainda não tinha a versão da resposta.
    expect(await poll()).toEqual([]);
    expect(await poll()).toBeNull();
    expect(requests.at(-1)).toBe("304");
    messages.push(message(21));
    expect(await poll()).toEqual([21]);
    messages[20] = message(21, { status: "delivered" });
    expect(await poll()).toEqual([21]);
    messages[20] = message(21, { status: "read" });
    messages[7] = message(8, { content: "Corrigida" });
    messages[9] = message(10, { content: "Mensagem apagada", content_attributes: { deleted: true } });
    expect(await poll()).toEqual([8, 10, 21]);
    messages.push(message(22, { message_type: 2 }));
    expect(await poll()).toEqual([22]);
    expect(await poll()).toBeNull();
  });

  test("falha do Chatwoot chega à tela mesmo sem mudança, e outra linha continua barrada", async () => {
    const user = await attendant();
    const list = await user.action(api.whatsapp.listAccountConversations, { status: "open" });
    const known = marksOf(list.conversations, list.hasMore);
    down = true;
    expect(await user.action(api.whatsapp.pollConversations, { status: "open", known }))
      .toMatchObject({ configured: true, message: expect.stringMatching(/fora do ar/) });
    down = false;
    conversations[0] = { ...conversations[0]!, inbox_id: 17 };
    const blocked = await user.action(api.whatsapp.pollMessages, { conversationId: 100, known: "" });
    expect(blocked).toMatchObject({ messages: [], message: expect.stringMatching(/não atende/) });
    await expect(
      user.action(api.whatsappCases.pollOfConversation, { chatwootConversationId: 100, known: "" })
    ).rejects.toThrow(/não atende/);
  });

  test("os atendimentos da conversa só voltam quando mudam", async () => {
    const user = await attendant();
    const id = { chatwootConversationId: 101 };
    const cases = await user.action(api.whatsappCases.pollOfConversation, { ...id, known: "" });
    expect(cases).toEqual({ current: null, previous: [] });
    const known = markOf(cases);
    expect(await user.action(api.whatsappCases.pollOfConversation, { ...id, known })).toBeNull();
    const me = (await user.query(api.users.getCurrentUser, {}))!;
    await user.action(api.whatsappCases.open, {
      ...id, subject: "Visita", assigneeId: me._id, dueAt: Date.now() + 3_600_000, notifyCustomer: false,
    });
    expect(await user.action(api.whatsappCases.pollOfConversation, { ...id, known }))
      .toMatchObject({ current: { subject: "Visita" } });
  });
});

describe("indicadores", () => {
  test("só relê as páginas antigas quando algo pode ter mudado", async () => {
    const user = await attendant();
    conversations[28] = conversation(128, { waiting_since: 1_790_000_000 });
    let tag: string | undefined;
    const poll = async () => {
      requests = [];
      const result = await user.action(api.whatsapp.pollMetrics, { tag });
      if (result) {
        tag = result.tag ?? undefined;
        const { tag: _tag, ...metrics } = result;
        expect(metrics).toEqual(await user.action(api.whatsapp.getMetrics, {}));
      }
      return result && { open: result.openCount, waiting: result.waitingCount, pending: result.pendingCount };
    };
    expect(await poll()).toEqual({ open: 30, waiting: 1, pending: 0 });
    expect(await poll()).toBeNull();
    expect(requests.sort()).toEqual(["/conversations/meta", "/conversations1", "304"]);

    // Resposta numa conversa antiga: ela vem para a primeira página.
    const [answered] = conversations.splice(28, 1);
    conversations.unshift({ ...answered!, waiting_since: 0 });
    expect(await poll()).toEqual({ open: 30, waiting: 0, pending: 0 });
    // Uma antiga adiada para pendente muda o total e a contagem.
    conversations[29] = { ...conversations[29]!, status: "pending" };
    expect(await poll()).toEqual({ open: 29, waiting: 0, pending: 1 });
    // Só o número de pendentes: a primeira página é a mesma, e nada se perde.
    conversations.push(conversation(900, { status: "pending" }));
    expect(await poll()).toEqual({ open: 29, waiting: 0, pending: 2 });
    expect(await poll()).toBeDefined();
    expect(await poll()).toBeNull();
  });

  test("Chatwoot sem a rota de contagem usa a lista", async () => {
    const user = await attendant();
    withMeta = false;
    conversations[0] = { ...conversations[0]!, status: "pending" };
    expect(await user.action(api.whatsapp.getMetrics, {})).toMatchObject({ pendingCount: 1 });
    expect(requests).toContain("/conversations1");
  });
});

describe("corte das consultas de preço", () => {
  test("nextAt aponta o primeiro preço depois do corte", async () => {
    const t = setup();
    const buyer = await withUser(t, { clerkId: "buy", roles: ["compras"] });
    const add = (occurredAt: number) =>
      buyer.mutation(api.priceEvents.add, {
        rawDescription: "Duto", unitPriceCents: 100, source: "manual", occurredAt,
      });
    expect(await buyer.query(api.priceEvents.nextAt, { after: 1000 })).toBeNull();
    await add(1000);
    await add(3000);
    await add(2000);
    expect(await buyer.query(api.priceEvents.nextAt, { after: 1000 })).toBe(2000);
    expect(await buyer.query(api.priceEvents.nextAt, { after: 3000 })).toBeNull();
  });
});
