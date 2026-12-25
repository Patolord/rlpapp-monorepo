import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { setup, withUser } from "./helpers";

type TestConvex = ReturnType<typeof setup>;

// Do problema achado na visita à OS do reparo. Sexta, 15/01/2027, 8:00 em São Paulo.
const NOW = Date.UTC(2027, 0, 15, 11);
const DAY = 86_400_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("[]"));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function seed(t: TestConvex) {
  const asOffice = await withUser(t, {
    clerkId: "office",
    roles: [],
    permissionGrants: ["ordens.write", "ordens.read", "obras.read"],
    name: "Escritório",
  });
  const asTech = await withUser(t, {
    clerkId: "tech",
    roles: ["qr_operator"],
    permissionGrants: ["ordens.campo"],
    name: "Técnico",
  });
  const customerId = await t.run((ctx) =>
    ctx.db.insert("customers", {
      name: "Clínica Inventada",
      nameNormalized: "clinica inventada",
      address: "Rua Inventada, 100",
      phone: "(11) 90000-0000",
      active: true,
      createdAt: NOW,
    })
  );
  const photoId = await t.run((ctx) => ctx.storage.store(new Blob(["foto"])));
  return { t, asOffice, asTech, customerId, photoId };
}
type Seed = Awaited<ReturnType<typeof seed>>;

type Visit = Parameters<Seed["asTech"]["mutation"]>[1];
const visit = ({ asTech, customerId, photoId }: Seed, extra: Partial<Visit> = {}) =>
  asTech.mutation(api.serviceOrdersField.complete, {
    clientId: `visita-${Math.random().toString(36).slice(2, 12)}`,
    type: "preventive",
    customerId,
    checkIn: { at: Date.now() },
    checkOut: { at: Date.now() },
    answers: [],
    equipmentChecks: [],
    report: "Limpeza feita",
    outcome: "done",
    problems: [
      { description: "Compressor travado", equipment: "AC-03", stopped: true, photoIds: [photoId] },
    ],
    ...extra,
  });

async function list({ asOffice }: Seed) {
  const result = await asOffice.query(api.repairQuotes.list, {});
  if (!("quotes" in result)) throw new Error("resultado compactado");
  return result;
}
const detail = async ({ asOffice }: Seed, quoteId: Id<"repairQuotes">) =>
  (await asOffice.query(api.repairQuotes.get, { quoteId }))!;

const priced = (s: Seed, quoteId: Id<"repairQuotes">, unitCents: number | null = 185_000) =>
  s.asOffice.mutation(api.repairQuotes.save, {
    quoteId,
    problem: "AC-03: compressor travado",
    items: [{ description: "Compressor 18.000 BTU", quantity: 1.5, unit: "un", unitCents }],
    photoIds: [s.photoId],
    validDays: 10,
  });

/** Visita com problema, orçamento com preço e link criado. */
async function linked(s: Seed) {
  await visit(s);
  const [{ _id: quoteId }] = (await list(s)).quotes;
  await priced(s, quoteId);
  const token = await s.asOffice.mutation(api.repairQuotes.createLink, { quoteId });
  const page = (await s.t.query(api.repairQuotes.open, { token }))!;
  return { quoteId, token, page };
}

const orders = (t: TestConvex) => t.run((ctx) => ctx.db.query("serviceOrders").take(20));
const notices = (t: TestConvex) =>
  t.run(async (ctx) =>
    (await ctx.db.query("notifications").take(50)).filter((notice) => notice.kind === "N30")
  );

describe("problema na visita", () => {
  test("vira rascunho sem preço, com a foto, e avisa quem gerencia as OS", async () => {
    const s = await seed(setup());
    const orderId = await visit(s);
    const { quotes } = await list(s);
    expect(quotes).toMatchObject([
      { number: 1, orderId, problem: "AC-03: Compressor travado", stopped: true, totalCents: 0, sentAt: null },
    ]);
    expect(await detail(s, quotes[0]._id)).toMatchObject({
      photoIds: [s.photoId],
      items: [{ description: "Reparo: AC-03: Compressor travado", unitCents: null }],
      hasCustomer: true,
    });
    expect((await notices(s.t)).map((notice) => notice.title)).toEqual([
      "Equipamento parado: faça o orçamento",
    ]);
  });

  test("reenviar a visita não faz outro orçamento", async () => {
    const s = await seed(setup());
    await visit(s, { clientId: "visita-repetida" });
    await visit(s, { clientId: "visita-repetida" });
    expect((await list(s)).quotes).toHaveLength(1);
  });

  test("app antigo, sem o campo, continua funcionando", async () => {
    const s = await seed(setup());
    await visit(s, { problems: undefined });
    expect((await list(s)).quotes).toEqual([]);
  });

  test("pendência sem orçamento aparece na fila e vira um só rascunho", async () => {
    const s = await seed(setup());
    const orderId = await visit(s, {
      problems: undefined,
      outcome: "pending",
      pendingNote: "Trocar o ventilador",
    });
    expect((await list(s)).unquoted.map((order) => order._id)).toEqual([orderId]);
    const first = await s.asOffice.mutation(api.repairQuotes.create, { orderId });
    expect(await s.asOffice.mutation(api.repairQuotes.create, { orderId })).toBe(first);
    const { quotes, unquoted } = await list(s);
    expect(unquoted).toEqual([]);
    expect(quotes).toMatchObject([{ problem: "Trocar o ventilador" }]);
  });

  test("o técnico não vê preços", async () => {
    const s = await seed(setup());
    await visit(s);
    await expect(s.asTech.query(api.repairQuotes.list, {})).rejects.toThrow();
  });
});

describe("preparo e envio", () => {
  test("sem preço ou sem cliente no cadastro não há link", async () => {
    const s = await seed(setup());
    await visit(s);
    const [{ _id: quoteId }] = (await list(s)).quotes;
    await priced(s, quoteId, null);
    const createLink = () => s.asOffice.mutation(api.repairQuotes.createLink, { quoteId });
    await expect(createLink()).rejects.toThrow("preço em todos");
    await priced(s, quoteId);
    await s.t.run((ctx) => ctx.db.patch("repairQuotes", quoteId, { customerId: undefined }));
    await expect(createLink()).rejects.toThrow("Vincule o cliente");
  });

  test("vincular o cliente na OS vincula o orçamento", async () => {
    const s = await seed(setup());
    const orderId = await visit(s, { customerId: undefined, customerName: "Clínica digitada" });
    await s.asOffice.mutation(api.serviceOrders.linkToCustomer, { orderId, customerId: s.customerId });
    const [quote] = (await list(s)).quotes;
    expect(quote).toMatchObject({ customerName: "Clínica Inventada", address: "Rua Inventada, 100" });
    expect((await detail(s, quote._id)).hasCustomer).toBe(true);
  });

  test("foto de fora da visita não vai para o cliente", async () => {
    const s = await seed(setup());
    await visit(s);
    const [{ _id: quoteId }] = (await list(s)).quotes;
    const other = await s.t.run((ctx) => ctx.storage.store(new Blob(["outra"])));
    await s.asOffice.mutation(api.repairQuotes.save, {
      quoteId,
      problem: "x",
      items: [],
      photoIds: [other],
      validDays: 10,
    });
    expect((await detail(s, quoteId)).photoIds).toEqual([]);
  });

  test("enviado não se edita; reabrir derruba o link que saiu", async () => {
    const s = await seed(setup());
    const { quoteId, token } = await linked(s);
    await s.asOffice.mutation(api.repairQuotes.markSent, { quoteId, channel: "whatsapp", to: "Ana" });
    await expect(priced(s, quoteId)).rejects.toThrow("Reabra");
    await s.asOffice.mutation(api.repairQuotes.reopen, { quoteId });
    expect(await s.t.query(api.repairQuotes.open, { token })).toBeNull();
    await priced(s, quoteId, 100);
    expect(await s.asOffice.mutation(api.repairQuotes.createLink, { quoteId })).not.toBe(token);
  });

  test("os itens já cobrados voltam como sugestão, com o último preço", async () => {
    const s = await seed(setup());
    await linked(s);
    expect(await s.asOffice.query(api.repairQuotes.items, {})).toEqual([
      { description: "Compressor 18.000 BTU", unit: "un", unitCents: 185_000 },
    ]);
  });
});

describe("resposta do cliente", () => {
  test("aprovar abre uma OS corretiva no próximo dia útil, sem preço, e avisa", async () => {
    const s = await seed(setup());
    const { quoteId, token, page } = await linked(s);
    const answer = { token, revision: page.revision, approved: true, name: "Ana Cliente" };
    await s.t.mutation(api.repairQuotes.decide, answer);
    // Toque duplo.
    await s.t.mutation(api.repairQuotes.decide, answer);
    const repairs = (await orders(s.t)).filter((order) => order.repairQuoteId);
    expect(repairs).toHaveLength(1);
    expect(repairs[0]).toMatchObject({
      type: "corrective",
      status: "scheduled",
      customerId: s.customerId,
      address: "Rua Inventada, 100",
      // Segunda, 18/01, 9:00 em São Paulo.
      scheduledFor: Date.UTC(2027, 0, 18, 12),
      description:
        "Reparo aprovado por Ana Cliente.\n- 1,5 un Compressor 18.000 BTU\n\nAC-03: compressor travado",
    });
    expect(repairs[0].technicianId).toBeUndefined();
    // A OS do reparo leva de volta ao orçamento aprovado.
    expect(await s.asOffice.query(api.repairQuotes.ofOrder, { orderId: repairs[0]._id })).toMatchObject([
      { _id: quoteId, approved: true },
    ]);
    expect(await detail(s, quoteId)).toMatchObject({
      totalCents: 277_500,
      decision: { approved: true, name: "Ana Cliente", recordedByName: null },
      repairOrder: { status: "scheduled" },
    });
    expect((await notices(s.t)).map((notice) => notice.title)).toContain("Cliente aprovou o reparo");
  });

  test("a OS do reparo fica no local da visita; um arquivado não impede a aprovação", async () => {
    const s = await seed(setup());
    const siteOf = async (archive: boolean) => {
      const { quoteId, token, page } = await linked(s);
      const { orderId } = await detail(s, quoteId);
      const siteId = (await orders(s.t)).find((order) => order._id === orderId)?.siteId;
      if (archive) await s.t.run((ctx) => ctx.db.patch("maintenanceSites", siteId!, { active: false }));
      await s.t.mutation(api.repairQuotes.decide, {
        token,
        revision: page.revision,
        approved: true,
        name: "Ana",
      });
      const repair = (await orders(s.t)).find((order) => order.repairQuoteId === quoteId);
      return { visit: siteId, repair };
    };
    const kept = await siteOf(false);
    expect(kept.visit).toBeDefined();
    expect(kept.repair?.siteId).toBe(kept.visit);
    const archived = await siteOf(true);
    expect(archived.repair).toMatchObject({ address: "Rua Inventada, 100" });
    expect(archived.repair?.siteId).toBeUndefined();
  });

  test("recusar guarda o motivo e não abre OS; a resposta não muda depois", async () => {
    const s = await seed(setup());
    const { quoteId, token, page } = await linked(s);
    const answer = { token, revision: page.revision, name: "Ana" };
    await s.t.mutation(api.repairQuotes.decide, { ...answer, approved: false, reason: "Caro" });
    expect((await detail(s, quoteId)).decision).toMatchObject({ approved: false, reason: "Caro" });
    expect(await orders(s.t)).toHaveLength(1);
    await expect(
      s.t.mutation(api.repairQuotes.decide, { ...answer, approved: true })
    ).rejects.toThrow("já foi respondido");
  });

  test("a versão que mudou, a vencida e o link errado não são aprovados", async () => {
    const s = await seed(setup());
    const { quoteId, token, page } = await linked(s);
    const approve = (revision: number, key = token) =>
      s.t.mutation(api.repairQuotes.decide, { token: key, revision, approved: true, name: "Ana" });
    await priced(s, quoteId, 999_900);
    await expect(approve(page.revision)).rejects.toThrow("mudou");
    await expect(approve(page.revision, "0".repeat(64))).rejects.toThrow("disponível");
    const { revision, validUntil } = (await s.t.query(api.repairQuotes.open, { token }))!;
    vi.setSystemTime(validUntil! + 1);
    await expect(approve(revision)).rejects.toThrow("venceu");
    vi.setSystemTime(validUntil!);
    await approve(revision);
    // Último instante do 10º dia em São Paulo.
    expect(validUntil).toBe(Date.UTC(2027, 0, 15, 3) + 11 * DAY - 1);
  });

  test("a página do cliente não mostra quem fez o orçamento", async () => {
    const s = await seed(setup());
    const { page } = await linked(s);
    expect(JSON.stringify(page)).not.toMatch(/Escritório|Técnico|ownerId/);
  });

  test("o escritório registra a resposta dada por telefone", async () => {
    const s = await seed(setup());
    const { quoteId } = await linked(s);
    await s.asOffice.mutation(api.repairQuotes.answer, { quoteId, approved: true, name: "Ana" });
    expect((await detail(s, quoteId)).decision).toMatchObject({ recordedByName: "Escritório" });
    await expect(s.asOffice.mutation(api.repairQuotes.reopen, { quoteId })).rejects.toThrow("aprovou");
  });

  test("o reparo feito resolve a pendência da visita que o achou", async () => {
    const s = await seed(setup());
    const visitId = await visit(s, { outcome: "pending", pendingNote: "AC-03 parado" });
    const [{ _id: quoteId }] = (await list(s)).quotes;
    await priced(s, quoteId);
    await s.asOffice.mutation(api.repairQuotes.answer, { quoteId, approved: true, name: "Ana" });
    const pendingOpen = async () =>
      (await s.t.run((ctx) => ctx.db.get("serviceOrders", visitId)))!.pendingOpen;
    expect(await pendingOpen()).toBe(true);
    const repair = (await orders(s.t)).find((order) => order.repairQuoteId)!;
    await visit(s, { orderId: repair._id, type: "corrective", problems: undefined });
    expect(await pendingOpen()).toBe(false);
  });
});
