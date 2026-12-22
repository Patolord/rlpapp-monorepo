import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { clearInboxScopeCache } from "../convex/model/whatsapp/scope";
import { setup, withUser } from "./helpers";

// Linha 16: Rodrigo. Linha 17: Renata. Conversa = linha + 100.
const lines = [
  { id: 16, name: "Linha Rodrigo" },
  { id: 17, name: "Linha Renata" },
];
const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 11, 22, 12);
let canReply = true;
let sendFails = false;
/** Conversa que o cliente abriu depois de a primeira ser resolvida. */
let cameBack = false;
let posts: { path: string; body: Record<string, unknown> }[] = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  canReply = true;
  sendFails = false;
  cameBack = false;
  posts = [];
  clearInboxScopeCache();
  vi.stubEnv("CHATWOOT_API_TOKEN", "test");
  vi.stubEnv("CHATWOOT_SEND_ENABLED", "true");
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname.replace(/^\/api\/v1\/accounts\/\d+/, "");
    if (init?.method === "POST") {
      if (sendFails) return Response.json({ error: "caiu" }, { status: 500 });
      posts.push({ path, body: JSON.parse(String(init.body)) });
      return path.endsWith("/transcript")
        ? new Response(null, { status: 200 })
        : Response.json({ id: 99, message_type: 1 });
    }
    if (path === "/inboxes") return Response.json({ payload: lines });
    const row = (inbox: number) => ({
      id: inbox + 100,
      inbox_id: inbox,
      status: "open",
      created_at: NOW / 1000 - 3600,
      can_reply: canReply,
      waiting_since: 1_700_000_000,
      meta: { sender: { id: 42 + inbox, name: "Maria", phone_number: "+5511985782307" } },
    });
    const contact = path.match(/^\/contacts\/(\d+)\/conversations$/);
    if (contact) {
      const first = row(Number(contact[1]) - 42);
      const later = {
        ...first, id: first.id + 100, created_at: NOW / 1000 + 60, last_activity_at: NOW / 1000 + 90,
      };
      return Response.json({ payload: cameBack ? [first, later] : [first] });
    }
    if (path === "/conversations/216") return Response.json({ ...row(16), id: 216 });
    const one = path.match(/^\/conversations\/(\d+)$/);
    if (one) return Response.json(row(Number(one[1]) - 100));
    if (path === "/conversations") {
      const id = new URL(url).searchParams.get("inbox_id");
      const status = new URL(url).searchParams.get("status");
      const payload = status === "open" ? lines.filter((l) => !id || l.id === Number(id)).map((l) => row(l.id)) : [];
      return Response.json({ data: { payload, meta: { all_count: payload.length } } });
    }
    return Response.json({}, { status: 404 });
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function team() {
  const t = setup();
  const person = async (key: string, roles: ("director" | "engenharia")[], whatsappInboxId?: number) => {
    const client = await withUser(t, {
      clerkId: key, name: key, roles, email: `${key}@example.com`, whatsappInboxId,
    });
    const id = (await client.query(api.users.getCurrentUser, {}))!._id;
    return { client, id };
  };
  return {
    t,
    rodrigo: await person("rodrigo", ["director"], 16),
    renata: await person("renata", ["engenharia"], 17),
    bia: await person("bia", ["engenharia"], 17),
    socio: await person("socio", ["director"]),
  };
}
type Team = Awaited<ReturnType<typeof team>>;

function openOn(who: Team["rodrigo"], conversation: number, over: object = {}) {
  return who.client.action(api.whatsappCases.open, {
    chatwootConversationId: conversation,
    subject: "Ar não gela",
    assigneeId: who.id,
    dueAt: NOW + HOUR,
    notifyCustomer: false,
    ...over,
  });
}

const notices = (t: Team["t"]) => t.run((ctx) => ctx.db.query("notifications").collect());

describe("Atendimentos com protocolo", () => {
  test("numera, avisa o cliente e recusa o segundo em aberto na mesma conversa", async () => {
    const { rodrigo, renata } = await team();
    const first = await openOn(rodrigo, 116, { notifyCustomer: true });
    expect(first).toMatchObject({ protocol: "RLP-2026-00001", warning: null });
    expect(posts).toEqual([
      expect.objectContaining({
        path: "/conversations/116/messages",
        body: expect.objectContaining({
          content: "Seu atendimento foi registrado sob o protocolo RLP-2026-00001.",
        }),
      }),
    ]);
    await expect(openOn(rodrigo, 116)).rejects.toThrow(/RLP-2026-00001/);
    expect((await openOn(renata, 117)).protocol).toBe("RLP-2026-00002");
    // 2027 em UTC, mas ainda 31/12 em São Paulo.
    await rodrigo.client.action(api.whatsappCases.close, {
      caseId: first.caseId, resolution: "Feito", notifyCustomer: false,
    });
    vi.setSystemTime(Date.UTC(2027, 0, 1, 1));
    const eve = await openOn(rodrigo, 116, { dueAt: Date.now() + HOUR });
    expect(eve.protocol).toBe("RLP-2026-00003");
    await rodrigo.client.action(api.whatsappCases.close, {
      caseId: eve.caseId, resolution: "Feito", notifyCustomer: false,
    });
    vi.setSystemTime(Date.UTC(2027, 0, 1, 4));
    expect((await openOn(rodrigo, 116, { dueAt: Date.now() + HOUR })).protocol).toBe("RLP-2027-00001");
  });

  test("fora das 24 horas recusa o aviso antes de gravar; falha no envio não perde o protocolo", async () => {
    const { rodrigo } = await team();
    canReply = false;
    await expect(openOn(rodrigo, 116, { notifyCustomer: true })).rejects.toThrow(/24 horas/);
    expect((await rodrigo.client.query(api.whatsappCases.list, { status: "open" })).cases).toEqual([]);
    canReply = true;
    sendFails = true;
    const opened = await openOn(rodrigo, 116, { notifyCustomer: true });
    expect(opened.warning).toMatch(/não saiu/);
    const detail = await rodrigo.client.query(api.whatsappCases.get, { caseId: opened.caseId });
    expect(detail?.events.map((event) => event.kind)).toEqual(["opened"]);
  });

  test("passar adiante: a pessoa vê o recado e encerra, sem ver a conversa", async () => {
    const { t, rodrigo, renata, bia } = await team();
    const { caseId } = await openOn(rodrigo, 116);
    expect(await renata.client.query(api.whatsappCases.get, { caseId })).toBeNull();
    await expect(
      renata.client.action(api.whatsappCases.close, { caseId, resolution: "x", notifyCustomer: false })
    ).rejects.toThrow(/não encontrado/);
    await expect(
      rodrigo.client.action(api.whatsappCases.transfer, { caseId, assigneeId: renata.id, note: " " })
    ).rejects.toThrow(/recado/);
    await rodrigo.client.action(api.whatsappCases.transfer, {
      caseId, assigneeId: renata.id, note: "Agendar visita",
    });
    const detail = await renata.client.query(api.whatsappCases.get, { caseId });
    expect(detail?.events[0]).toMatchObject({
      kind: "transferred", note: "Agendar visita", toUserName: "renata",
    });
    expect(await notices(t)).toMatchObject([{ userId: renata.id, kind: "N24", target: "atendimento" }]);
    const messages = await renata.client.action(api.whatsapp.listAccountMessages, { conversationId: 116 });
    expect(messages.message).toMatch(/não atende/);
    await expect(
      renata.client.action(api.whatsappCases.ofConversation, { chatwootConversationId: 116 })
    ).rejects.toThrow(/não atende/);
    await expect(
      renata.client.action(api.whatsappCases.close, { caseId, resolution: "Ok", notifyCustomer: true })
    ).rejects.toThrow(/atende a linha/);
    await expect(
      renata.client.action(api.whatsappCases.emailConversation, { caseId, recipientId: renata.id })
    ).rejects.toThrow(/atende a linha/);
    await renata.client.action(api.whatsappCases.close, {
      caseId, resolution: "Visita feita", notifyCustomer: false,
    });
    expect((await notices(t)).at(-1)).toMatchObject({ userId: rodrigo.id, kind: "N26" });
    expect(await bia.client.query(api.whatsappCases.get, { caseId })).toBeNull();
  });

  test("colega da mesma linha acompanha e encerra pela conversa", async () => {
    const { renata, bia } = await team();
    const { caseId } = await openOn(renata, 117);
    const found = await bia.client.action(api.whatsappCases.ofConversation, {
      chatwootConversationId: 117,
    });
    expect(found.current?._id).toBe(caseId);
    const closed = await bia.client.action(api.whatsappCases.close, {
      caseId, resolution: "Trocado o filtro", notifyCustomer: true,
    });
    expect(closed.warning).toBeNull();
    expect(posts[0]?.body.content).toBe(
      "O atendimento RLP-2026-00001 foi encerrado.\n\nTrocado o filtro"
    );
    const after = await bia.client.action(api.whatsappCases.ofConversation, {
      chatwootConversationId: 117,
    });
    expect(after.current).toBeNull();
    expect(after.previous).toMatchObject([{ resolution: "Trocado o filtro" }]);
  });

  test("acompanha o cliente que volta em outra conversa da mesma linha", async () => {
    const { rodrigo } = await team();
    const { caseId } = await openOn(rodrigo, 116);
    cameBack = true;
    const found = await rodrigo.client.action(api.whatsappCases.ofConversation, {
      chatwootConversationId: 216,
    });
    expect(found.current?._id).toBe(caseId);
    await expect(openOn(rodrigo, 216)).rejects.toThrow(/RLP-2026-00001/);
    await rodrigo.client.action(api.whatsappCases.emailConversation, {
      caseId, recipientId: rodrigo.id,
    });
    await rodrigo.client.action(api.whatsappCases.close, {
      caseId, resolution: "Feito", notifyCustomer: true,
    });
    expect(posts.map((post) => post.path)).toEqual([
      "/conversations/116/transcript",
      "/conversations/216/transcript",
      "/conversations/216/messages",
    ]);
  });

  test("email não leva a conversa de outro protocolo, nem depois de reabrir", async () => {
    const { rodrigo } = await team();
    const close = (caseId: Awaited<ReturnType<typeof openOn>>["caseId"]) =>
      rodrigo.client.action(api.whatsappCases.close, {
        caseId, resolution: "Feito", notifyCustomer: false,
      });
    const emailed = async (caseId: Awaited<ReturnType<typeof openOn>>["caseId"]) => {
      posts = [];
      await rodrigo.client.action(api.whatsappCases.emailConversation, {
        caseId, recipientId: rodrigo.id,
      });
      return posts.map((post) => post.path.split("/")[2]);
    };
    const first = await openOn(rodrigo, 116);
    await close(first.caseId);
    // O cliente volta em outra conversa, que vira outro pedido.
    cameBack = true;
    vi.setSystemTime(NOW + 10 * 60_000);
    const second = await openOn(rodrigo, 216);
    expect(await emailed(first.caseId)).toEqual(["116"]);
    expect(await emailed(second.caseId)).toEqual(["216"]);
    await close(second.caseId);
    await rodrigo.client.action(api.whatsappCases.reopen, {
      caseId: first.caseId, dueAt: NOW + HOUR,
    });
    expect(await emailed(first.caseId)).toEqual(["116"]);
  });

  test("a conversa que levou a reabrir entra no email do atendimento", async () => {
    const { rodrigo } = await team();
    const { caseId } = await openOn(rodrigo, 116);
    await rodrigo.client.action(api.whatsappCases.close, {
      caseId, resolution: "Feito", notifyCustomer: false,
    });
    cameBack = true;
    vi.setSystemTime(NOW + 10 * 60_000);
    const send = () =>
      rodrigo.client.action(api.whatsappCases.emailConversation, { caseId, recipientId: rodrigo.id });
    await send();
    expect(posts.map((post) => post.path)).toEqual(["/conversations/116/transcript"]);
    await rodrigo.client.action(api.whatsappCases.reopen, { caseId, dueAt: NOW + HOUR });
    posts = [];
    await send();
    expect(posts.map((post) => post.path)).toEqual([
      "/conversations/116/transcript", "/conversations/216/transcript",
    ]);
  });

  test("Comigo não depende dos 300 primeiros da fila", async () => {
    const { t, rodrigo, renata } = await team();
    const { caseId } = await openOn(rodrigo, 116, { dueAt: NOW + 10 * HOUR });
    await t.run(async (ctx) => {
      const { _id, _creationTime, ...row } = (await ctx.db.get("whatsappCases", caseId))!;
      for (let number = 2; number <= 302; number += 1) {
        await ctx.db.insert("whatsappCases", {
          ...row, number, dueAt: NOW + HOUR, assigneeId: renata.id,
        });
      }
    });
    const all = await rodrigo.client.query(api.whatsappCases.list, { status: "open" });
    expect(all.truncated).toBe(true);
    expect(all.cases.some((row) => row._id === caseId)).toBe(false);
    const mine = await rodrigo.client.query(api.whatsappCases.listMine, {});
    expect(mine).toMatchObject({ truncated: false, cases: [{ _id: caseId }] });
  });

  test("prazo vencido avisa uma vez, e de novo só depois de mudar o prazo", async () => {
    const { t, rodrigo } = await team();
    const { caseId } = await openOn(rodrigo, 116);
    const run = () => t.mutation(internal.whatsappCases.notifyOverdue, {});
    expect(await run()).toBe(0);
    vi.setSystemTime(NOW + 2 * HOUR);
    expect(await run()).toBe(1);
    expect(await run()).toBe(0);
    expect(await notices(t)).toMatchObject([{ userId: rodrigo.id, kind: "N25" }]);
    // Corrigir o assunto sem mexer no prazo vencido é aceito e não avisa de novo.
    await rodrigo.client.action(api.whatsappCases.update, {
      caseId, subject: "Ar pinga", dueAt: NOW + HOUR,
    });
    expect(await run()).toBe(0);
    await rodrigo.client.action(api.whatsappCases.update, {
      caseId, subject: "Ar pinga", dueAt: NOW + 3 * HOUR,
    });
    vi.setSystemTime(NOW + 4 * HOUR);
    expect(await run()).toBe(1);
  });

  test("reabrir exige que a conversa não tenha outro em aberto", async () => {
    const { rodrigo } = await team();
    const { caseId } = await openOn(rodrigo, 116);
    const close = (id: typeof caseId) =>
      rodrigo.client.action(api.whatsappCases.close, {
        caseId: id, resolution: "Feito", notifyCustomer: false,
      });
    await close(caseId);
    const second = await openOn(rodrigo, 116);
    const reopen = () => rodrigo.client.action(api.whatsappCases.reopen, { caseId, dueAt: NOW + HOUR });
    await expect(reopen()).rejects.toThrow(/RLP-2026-00002/);
    await close(second.caseId);
    await reopen();
    expect(await rodrigo.client.query(api.whatsappCases.get, { caseId })).toMatchObject({
      status: "open", resolution: null, closedAt: null,
    });
  });

  test("gera uma OS e não duplica enquanto ela vale", async () => {
    const { rodrigo } = await team();
    const customerId = await rodrigo.client.mutation(api.customers.create, { name: "Padaria Modelo" });
    const { caseId } = await openOn(rodrigo, 116);
    const order = () =>
      rodrigo.client.action(api.whatsappCases.createServiceOrder, {
        caseId, type: "corrective", customerId, scheduledFor: NOW + HOUR,
      });
    const orderId = await order();
    await expect(order()).rejects.toThrow(/já tem/);
    expect(await rodrigo.client.query(api.whatsappCases.get, { caseId })).toMatchObject({
      customer: { name: "Padaria Modelo" },
      serviceOrder: { _id: orderId, status: "scheduled" },
    });
    await rodrigo.client.mutation(api.serviceOrders.cancel, { orderId, reason: "Cliente desistiu" });
    expect(await order()).not.toBe(orderId);
  });

  test("registro por email só vai para a equipe", async () => {
    const { t, rodrigo } = await team();
    const { caseId } = await openOn(rodrigo, 116);
    const client = await withUser(t, { clerkId: "cli", roles: ["client"], email: "cliente@example.com" });
    const clientId = (await client.query(api.users.getCurrentUser, {}))!._id;
    const send = (recipientId: typeof clientId) =>
      rodrigo.client.action(api.whatsappCases.emailConversation, { caseId, recipientId });
    await expect(send(clientId)).rejects.toThrow(/equipe/);
    expect(posts).toEqual([]);
    await send(rodrigo.id);
    expect(posts).toEqual([
      { path: "/conversations/116/transcript", body: { email: "rodrigo@example.com" } },
    ]);
  });
});

describe("Linha particular e contato direto", () => {
  test("quem está na mesma linha acompanha o atendimento; a diretoria de fora não vê", async () => {
    const { rodrigo, socio } = await team();
    const { caseId } = await openOn(rodrigo, 116);
    const seen = async () => ({
      detail: await socio.client.query(api.whatsappCases.get, { caseId }),
      list: (await socio.client.query(api.whatsappCases.list, { status: "open" })).cases,
    });
    expect(await seen()).toEqual({ detail: null, list: [] });
    await expect(
      socio.client.action(api.whatsappCases.close, { caseId, resolution: "x", notifyCustomer: false })
    ).rejects.toThrow(/não encontrado/);
    await rodrigo.client.mutation(api.users.update, { id: socio.id, whatsappInboxId: 16 });
    expect(await seen()).toMatchObject({ detail: { _id: caseId }, list: [{ _id: caseId }] });
  });

  test("quem saiu da linha perde o que abriu e pegou para si, mas não o que recebeu", async () => {
    const { t, rodrigo, renata, bia } = await team();
    const own = await openOn(bia, 117);
    await rodrigo.client.mutation(api.users.update, { id: bia.id, whatsappInboxId: null });
    await rodrigo.client.mutation(api.users.update, { id: renata.id, whatsappInboxPrivate: true });
    expect(await bia.client.query(api.whatsappCases.get, { caseId: own.caseId })).toBeNull();
    expect((await bia.client.query(api.whatsappCases.list, { status: "open" })).cases).toEqual([]);
    expect((await bia.client.query(api.whatsappCases.listMine, {})).cases).toEqual([]);
    await expect(
      bia.client.action(api.whatsappCases.close, {
        caseId: own.caseId, resolution: "x", notifyCustomer: false,
      })
    ).rejects.toThrow(/não encontrado/);
    // O aviso leva o assunto: vai para quem atende a linha hoje.
    vi.setSystemTime(NOW + 2 * HOUR);
    await t.mutation(internal.whatsappCases.notifyOverdue, {});
    expect(await notices(t)).toMatchObject([{ userId: renata.id, kind: "N25" }]);
    // Reabrir não devolve o atendimento a quem não o vê mais.
    await renata.client.action(api.whatsappCases.close, {
      caseId: own.caseId, resolution: "Feito", notifyCustomer: false,
    });
    expect((await notices(t)).filter((row) => row.userId === bia.id)).toEqual([]);
    await renata.client.action(api.whatsappCases.reopen, {
      caseId: own.caseId, dueAt: NOW + 5 * HOUR,
    });
    expect((await renata.client.query(api.whatsappCases.listMine, {})).cases).toHaveLength(1);
    // Passar adiante é a escolha de quem atende a linha, também na particular.
    await renata.client.action(api.whatsappCases.transfer, {
      caseId: own.caseId, assigneeId: bia.id, note: "Fica com você",
    });
    expect((await bia.client.query(api.whatsappCases.listMine, {})).cases).toHaveLength(1);
  });

  test("dono sem administração desfaz a própria linha particular", async () => {
    const { rodrigo, renata, bia } = await team();
    await rodrigo.client.mutation(api.users.update, { id: bia.id, whatsappInboxId: null });
    await rodrigo.client.mutation(api.users.update, { id: renata.id, whatsappInboxPrivate: true });
    await bia.client.mutation(api.users.releasePrivateLine, {});
    const change = () =>
      rodrigo.client.mutation(api.users.update, { id: bia.id, whatsappInboxId: 17 });
    await expect(change()).rejects.toThrow(/particular de renata/);
    await renata.client.mutation(api.users.releasePrivateLine, {});
    expect(await renata.client.query(api.users.getCurrentUser, {})).toMatchObject({ whatsappInboxId: 17 });
    await change();
  });

  test("linha particular tem uma pessoa só, e só ela desfaz", async () => {
    const { t, rodrigo, renata, socio } = await team();
    const byOwner = (fields: object) =>
      rodrigo.client.mutation(api.users.update, { id: rodrigo.id, ...fields });
    const byPartner = (id: typeof socio.id, fields: object) =>
      socio.client.mutation(api.users.update, { id, ...fields });
    await expect(byPartner(renata.id, { whatsappInboxPrivate: true })).rejects.toThrow(/bia também/);
    await byOwner({ whatsappInboxPrivate: true });
    await expect(byPartner(socio.id, { whatsappInboxId: 16 })).rejects.toThrow(/particular de rodrigo/);
    for (const fields of [{ whatsappInboxPrivate: false }, { whatsappInboxId: 17 }, { whatsappInboxId: null }]) {
      await expect(byPartner(rodrigo.id, fields)).rejects.toThrow(/só essa pessoa/);
    }
    await byPartner(rodrigo.id, { phone: "11900000000" });
    // Sem linha não sobra marca de particular.
    await byOwner({ whatsappInboxId: null });
    expect(await t.run((ctx) => ctx.db.get("users", rodrigo.id))).not.toHaveProperty("whatsappInboxPrivate");
    await byPartner(socio.id, { whatsappInboxId: 16 });
    // Cadastro desativado: a administração recupera a linha.
    await byPartner(socio.id, { whatsappInboxPrivate: true });
    await rodrigo.client.mutation(api.users.update, { id: socio.id, isActive: false });
    await rodrigo.client.mutation(api.users.update, { id: socio.id, whatsappInboxId: null });
    await byOwner({ whatsappInboxId: 16 });
  });

  test("contato direto sai de aguardando retorno", async () => {
    const { rodrigo } = await team();
    const mark = (direct: boolean) =>
      rodrigo.client.action(api.whatsapp.setDirect, { chatwootConversationId: 116, direct });
    expect((await rodrigo.client.action(api.whatsapp.getMetrics, {})).waitingCount).toBe(1);
    await mark(true);
    await mark(true);
    expect((await rodrigo.client.action(api.whatsapp.getMetrics, {})).waitingCount).toBe(0);
    const list = await rodrigo.client.action(api.whatsapp.listAccountConversations, { status: "open" });
    expect(list.conversations[0]).toMatchObject({ direct: true, awaitingReply: false });
    await mark(false);
    expect((await rodrigo.client.action(api.whatsapp.getMetrics, {})).waitingCount).toBe(1);
  });
});
