import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { normalizeText } from "../convex/model/kernel/text";
import { setup, withUser } from "./helpers";

type TestConvex = ReturnType<typeof setup>;

// Página do cliente. Segunda, 11/01/2027, 8:00 em São Paulo.
const NOW = Date.UTC(2027, 0, 11, 11);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

async function addCustomer(t: TestConvex, name: string, taxId?: string) {
  return await t.run((ctx) =>
    ctx.db.insert("customers", {
      name,
      nameNormalized: normalizeText(name),
      taxId,
      phone: "(11) 91111-2222",
      email: "segredo@example.com",
      notes: "Anotação do cadastro",
      active: true,
      createdAt: NOW,
    })
  );
}

/** Uma administradora com dois prédios e um segundo cliente, cada um com visita e PMOC. */
async function seed(t: TestConvex) {
  const asEng = await withUser(t, { clerkId: "eng", roles: ["engenharia"], name: "Eng" });
  const asTech = await withUser(t, {
    clerkId: "tech",
    roles: ["qr_operator" as const],
    permissionGrants: ["ordens.campo" as const],
    name: "Técnico Inventado",
  });
  const technicianId = (await asEng.query(api.serviceOrders.technicians, {})).find(
    (user) => user.name === "Técnico Inventado"
  )!._id;
  const customerId = await addCustomer(t, "Administradora Inventada", "11.222.333/0001-44");
  const otherId = await addCustomer(t, "Outro Cliente", "123.456.789-00");
  const addSite = (customer: Id<"customers">, name: string) =>
    asEng.mutation(api.maintenanceSites.create, {
      customerId: customer,
      name,
      notes: "Chave com o porteiro",
    });
  const norte = await addSite(customerId, "Torre Norte");
  const sul = await addSite(customerId, "Torre Sul");
  const alheio = await addSite(otherId, "Prédio Alheio");

  const addPlan = async (customer: Id<"customers">, siteId: Id<"maintenanceSites">, tag: string) => {
    const planId = await asEng.mutation(api.maintenancePlans.create, {
      customerId: customer,
      siteId,
      name: `Plano ${tag}`,
      startCompetence: "2027-01",
      endCompetence: "2027-12",
      visitDay: 20,
      responsibleName: "Responsável",
      responsibleRegistry: "CREA 1",
      activities: [{ id: "a", label: "Limpar filtro", frequency: "monthly" }],
    });
    const equipmentId = await asEng.mutation(api.maintenancePlans.saveEquipmentItem, {
      planId,
      tag,
      description: "Split",
      active: true,
    });
    return { planId, equipmentId };
  };
  const finish = async (customer: Id<"customers">, siteId: Id<"maintenanceSites">, report: string) => {
    const orderId = await asEng.mutation(api.serviceOrders.create, {
      type: "corrective",
      customerId: customer,
      siteId,
      technicianId,
      scheduledFor: NOW - HOUR,
      description: "Descrição interna",
    });
    return await asTech.mutation(api.serviceOrdersField.complete, {
      clientId: `visita-${report}`,
      orderId,
      type: "corrective",
      customerId: customer,
      checkIn: { at: NOW - HOUR, lat: -23.55, lng: -46.63 },
      checkOut: { at: NOW },
      answers: [],
      equipmentChecks: [],
      report,
      outcome: "pending",
      pendingNote: `Pendência ${report}`,
    });
  };
  return {
    asEng,
    asTech,
    technicianId,
    customerId,
    otherId,
    norte,
    sul,
    alheio,
    planNorte: await addPlan(customerId, norte, "N-01"),
    planSul: await addPlan(customerId, sul, "S-01"),
    planAlheio: await addPlan(otherId, alheio, "X-01"),
    visitaNorte: await finish(customerId, norte, "norte"),
    visitaSul: await finish(customerId, sul, "sul"),
    visitaAlheia: await finish(otherId, alheio, "alheia"),
  };
}
type Seed = Awaited<ReturnType<typeof seed>>;

async function linkFor(
  { asEng, customerId }: Seed,
  siteId?: Id<"maintenanceSites">,
  customer = customerId
) {
  const linkId = await asEng.mutation(api.customerLinks.create, {
    customerId: customer,
    siteId,
    label: "Síndico",
    months: 12,
  });
  const row = (await asEng.query(api.customerLinks.list, {})).find((link) => link._id === linkId)!;
  return { linkId, token: row.token! };
}

const settle = (t: TestConvex) => t.finishAllScheduledFunctions(vi.runAllTimers);
const ask = (token: string, text = "O split da recepção parou") => ({
  token,
  text,
  contactName: "Carlos",
  contactPhone: "(11) 95555-4444",
});

describe("o que um link mostra", () => {
  test("abre sem login só o que é do cliente, sem o que é interno", async () => {
    const t = setup();
    const s = await seed(t);
    const { token } = await linkFor(s);
    const page = (await t.query(api.customerPages.open, { token }))!;
    expect(page).toMatchObject({ customerName: "Administradora Inventada", inProgress: false });
    expect(page.sites.map((site) => site.name)).toEqual(["Torre Norte", "Torre Sul"]);
    expect(page.visits.map((visit) => visit._id).sort()).toEqual([s.visitaNorte, s.visitaSul].sort());
    expect(page.plans.map((plan) => plan.name).sort()).toEqual(["Plano N-01", "Plano S-01"]);
    // A visita do PMOC se agendou sozinha: o cliente vê o dia, não a hora.
    expect(page.upcoming.map((visit) => visit.fixedTime)).toEqual(
      page.upcoming.map(() => false)
    );
    expect(page.upcoming.length).toBeGreaterThan(0);

    const equipment = await t.query(api.customerPages.equipment, { token });
    expect(equipment?.items.map((item) => [item.tag, item.place])).toEqual([
      ["N-01", "Torre Norte"],
      ["S-01", "Torre Sul"],
    ]);
    const visit = await t.query(api.customerPages.visit, { token, orderId: s.visitaNorte });
    expect(visit).toMatchObject({ report: "norte" });

    const everything = JSON.stringify([page, equipment, visit]);
    for (const secret of [
      "Descrição interna",
      "Chave com o porteiro",
      "Anotação do cadastro",
      "segredo@example.com",
      "91111-2222",
      "-46.63",
      "alheia",
      "X-01",
      "Prédio Alheio",
      token,
      s.customerId,
      s.technicianId,
    ]) {
      expect(everything).not.toContain(secret);
    }
  });

  test("a visita importada do Auvo aparece sem o texto da planilha", async () => {
    const t = setup();
    const s = await seed(t);
    await s.asEng.mutation(api.serviceOrderImport.run, {
      visits: [
        {
          taskId: "101",
          type: "preventive",
          date: NOW - 10 * DAY,
          customerId: s.customerId,
          customerName: "Administradora Inventada",
          technicianName: "Bruno Lima",
          report: "Custo interno: 350",
          pendingNote: "Síndico difícil",
        },
      ],
    });
    const { token } = await linkFor(s);
    const page = (await t.query(api.customerPages.open, { token }))!;
    const imported = page.visits.find((visit) => !visit.hasReport)!;
    expect(imported).toMatchObject({ technicianName: "Bruno Lima", pendingNote: null });
    expect(page.visits.filter((visit) => visit.hasReport)).toHaveLength(2);
    expect(await t.query(api.customerPages.visit, { token, orderId: imported._id })).toBeNull();
  });

  test("não alcança visita, plano nem local de outro cliente, mesmo com o id certo", async () => {
    const t = setup();
    const s = await seed(t);
    const { token } = await linkFor(s);
    const period = { from: "2027-01", to: "2027-12" };
    expect(await t.query(api.customerPages.visit, { token, orderId: s.visitaAlheia })).toBeNull();
    expect(
      await t.query(api.customerPages.plan, { token, planId: s.planAlheio.planId })
    ).toBeNull();
    expect(
      await t.query(api.customerPages.planVisits, { token, planId: s.planAlheio.planId, ...period })
    ).toEqual([]);
    expect(await t.query(api.customerPages.open, { token, siteId: s.alheio })).toBeNull();
    expect(await t.query(api.customerPages.equipment, { token, siteId: s.alheio })).toBeNull();
    expect(await t.query(api.customerPages.visit, { token, orderId: "qualquer" })).toBeNull();
    // Um id de outra tabela também não.
    expect(await t.query(api.customerPages.visit, { token, orderId: s.customerId })).toBeNull();
  });

  test("o link de um local não mostra os outros prédios do mesmo cliente", async () => {
    const t = setup();
    const s = await seed(t);
    const { token } = await linkFor(s, s.norte);
    await t.mutation(api.customerPages.request, ask((await linkFor(s, s.sul)).token, "Pedido da sul"));
    // Pedir outro local não muda nada: o link é que manda.
    for (const siteId of [undefined, s.sul, s.alheio]) {
      const page = (await t.query(api.customerPages.open, { token, siteId }))!;
      expect(page.sites.map((site) => site.name)).toEqual(["Torre Norte"]);
      expect(page.visits.map((visit) => visit._id)).toEqual([s.visitaNorte]);
      expect(page.plans.map((plan) => plan.name)).toEqual(["Plano N-01"]);
      expect(page.requests).toEqual([]);
      const equipment = await t.query(api.customerPages.equipment, { token, siteId });
      expect(equipment?.items.map((item) => item.tag)).toEqual(["N-01"]);
    }
    expect(await t.query(api.customerPages.visit, { token, orderId: s.visitaSul })).toBeNull();
    expect(await t.query(api.customerPages.plan, { token, planId: s.planSul.planId })).toBeNull();
    await settle(t);
  });

  test("no link do cliente inteiro, escolher um local filtra", async () => {
    const t = setup();
    const s = await seed(t);
    const { token } = await linkFor(s);
    const page = await t.query(api.customerPages.open, { token, siteId: s.sul });
    expect(page?.visits.map((visit) => visit._id)).toEqual([s.visitaSul]);
    expect(page?.sites).toHaveLength(2);
  });

  test("o local que passou para outro cliente não leva as visitas do anterior", async () => {
    const t = setup();
    const s = await seed(t);
    const before = await linkFor(s, s.norte);
    await t.run((ctx) => ctx.db.patch("maintenanceSites", s.norte, { customerId: s.otherId }));
    expect(await t.query(api.customerPages.open, { token: before.token })).toBeNull();
    const after = await linkFor(s, s.norte, s.otherId);
    const page = await t.query(api.customerPages.open, { token: after.token });
    expect(page).toMatchObject({ visits: [], plans: [] });
    const equipment = await t.query(api.customerPages.equipment, { token: after.token });
    expect(equipment?.items).toEqual([]);
  });

  test("o relatório do PMOC traz o CNPJ, mas nunca um CPF", async () => {
    const t = setup();
    const s = await seed(t);
    const company = await t.query(api.customerPages.plan, {
      token: (await linkFor(s)).token,
      planId: s.planNorte.planId,
    });
    expect(company).toMatchObject({ customerTaxId: "11.222.333/0001-44" });
    const person = await t.query(api.customerPages.plan, {
      token: (await linkFor(s, undefined, s.otherId)).token,
      planId: s.planAlheio.planId,
    });
    expect(person).toMatchObject({ customerTaxId: null });
  });
});

describe("quando o link para de abrir", () => {
  const closed = async (t: TestConvex, s: Seed, token: string) => {
    expect(await t.query(api.customerPages.open, { token })).toBeNull();
    expect(await t.query(api.customerPages.equipment, { token })).toBeNull();
    expect(await t.query(api.customerPages.visit, { token, orderId: s.visitaNorte })).toBeNull();
    const planId = s.planNorte.planId;
    expect(await t.query(api.customerPages.plan, { token, planId })).toBeNull();
    await expect(t.mutation(api.customerPages.request, ask(token))).rejects.toThrow(/ativo/);
  };

  test("desativado: na hora, sem afetar o link de outra pessoa", async () => {
    const t = setup();
    const s = await seed(t);
    const one = await linkFor(s);
    const two = await linkFor(s);
    await s.asEng.mutation(api.customerLinks.revoke, { linkId: one.linkId });
    await closed(t, s, one.token);
    expect(await t.query(api.customerPages.open, { token: two.token })).not.toBeNull();
    await expect(
      s.asEng.mutation(api.customerLinks.extend, { linkId: one.linkId, months: 12 })
    ).rejects.toThrow(/desativado/);
  });

  test("vencido: volta a abrir quando alguém dá mais prazo", async () => {
    const t = setup();
    const s = await seed(t);
    const { linkId, token } = await linkFor(s);
    vi.setSystemTime(NOW + 366 * DAY);
    await closed(t, s, token);
    await s.asEng.mutation(api.customerLinks.extend, { linkId, months: 3 });
    expect(await t.query(api.customerPages.open, { token })).not.toBeNull();
  });

  test("cliente inativo ou token inventado", async () => {
    const t = setup();
    const s = await seed(t);
    const { token } = await linkFor(s);
    for (const guess of ["", "0".repeat(64), token.slice(0, 63), token.toUpperCase() + "x"]) {
      await closed(t, s, guess);
    }
    await t.run((ctx) => ctx.db.patch("customers", s.customerId, { active: false }));
    await closed(t, s, token);
  });

  test("só quem gerencia as OS cria link ou vê o token", async () => {
    const t = setup();
    const s = await seed(t);
    await linkFor(s);
    const args = { customerId: s.customerId, label: "Eu", months: 12 as const };
    await expect(s.asTech.mutation(api.customerLinks.create, args)).rejects.toThrow();
    await expect(t.query(api.customerLinks.list, {})).rejects.toThrow();
    const reader = await withUser(t, {
      clerkId: "leitor",
      roles: ["engenharia"],
      permissionDenials: ["ordens.write" as const],
      name: "Leitor",
    });
    const rows = await reader.query(api.customerLinks.list, {});
    expect(rows.map((row) => row.token)).toEqual([null]);
    await expect(
      s.asEng.mutation(api.customerLinks.create, { ...args, siteId: s.alheio })
    ).rejects.toThrow(/outro cliente/);
  });

  test("guarda a última abertura, uma vez por hora", async () => {
    const t = setup();
    const s = await seed(t);
    const { token } = await linkFor(s);
    const lastOpened = async () =>
      (await s.asEng.query(api.customerLinks.list, {})).map((row) => row.lastOpenedAt);
    await t.mutation(api.customerPages.markOpened, { token });
    vi.setSystemTime(NOW + HOUR / 2);
    await t.mutation(api.customerPages.markOpened, { token });
    expect(await lastOpened()).toEqual([NOW]);
    vi.setSystemTime(NOW + 2 * HOUR);
    await t.mutation(api.customerPages.markOpened, { token });
    expect(await lastOpened()).toEqual([NOW + 2 * HOUR]);
  });
});

describe("pedidos do cliente", () => {
  test("avisa o escritório e vira OS, e o cliente acompanha", async () => {
    const t = setup();
    const s = await seed(t);
    const { token } = await linkFor(s, s.norte);
    await t.mutation(api.customerPages.request, {
      ...ask(token),
      equipmentKey: s.planNorte.equipmentId,
    });
    const notices = await t.run((ctx) => ctx.db.query("notifications").take(50));
    expect(notices.filter((notice) => notice.kind === "N29")).toMatchObject([
      { target: "pedidos_clientes", body: "Torre Norte: O split da recepção parou" },
    ]);
    const [request] = (await s.asEng.query(api.customerLinks.requests, {})).open;
    expect(request).toMatchObject({
      contactPhone: "(11) 95555-4444",
      equipmentLabel: "N-01 · Split",
      linkLabel: "Síndico",
      site: { name: "Torre Norte" },
    });
    const seen = async () =>
      (await t.query(api.customerPages.open, { token }))!.requests.map((row) => row.progress);
    expect(await seen()).toEqual(["received"]);

    const visit = { type: "call" as const, scheduledFor: NOW + DAY, siteId: s.norte };
    await expect(
      s.asEng.mutation(api.customerLinks.scheduleVisit, {
        ...visit,
        siteId: s.alheio,
        requestId: request!._id,
        customerId: s.otherId,
      })
    ).rejects.toThrow(/cliente que fez o pedido/);
    const orderId = await s.asEng.mutation(api.customerLinks.scheduleVisit, {
      ...visit,
      requestId: request!._id,
      customerId: s.customerId,
    });
    expect(await seen()).toEqual(["scheduled"]);
    // Cancelar a OS devolve o pedido para a fila: ninguém o esquece.
    await s.asEng.mutation(api.serviceOrders.cancel, { orderId, reason: "Sem peça" });
    expect(await seen()).toEqual(["received"]);
    expect((await s.asEng.query(api.customerLinks.requests, {})).open).toHaveLength(1);
    await settle(t);
  });

  test("encerrar pede uma resposta, que o cliente lê", async () => {
    const t = setup();
    const s = await seed(t);
    const { token } = await linkFor(s);
    await t.mutation(api.customerPages.request, ask(token));
    const requestId = (await s.asEng.query(api.customerLinks.requests, {})).open[0]!._id;
    await expect(
      s.asEng.mutation(api.customerLinks.closeWithReply, { requestId, reply: " " })
    ).rejects.toThrow(/resposta/);
    await s.asEng.mutation(api.customerLinks.closeWithReply, { requestId, reply: "Resolvido por telefone" });
    const page = await t.query(api.customerPages.open, { token });
    expect(page?.requests).toMatchObject([{ progress: "closed", reply: "Resolvido por telefone" }]);
    expect(JSON.stringify(page)).not.toContain("95555-4444");
    const { open, handled } = await s.asEng.query(api.customerLinks.requests, {});
    expect([open.length, handled.length]).toEqual([0, 1]);
    await expect(
      s.asEng.mutation(api.customerLinks.closeWithReply, { requestId, reply: "De novo" })
    ).rejects.toThrow(/já foi atendido/);
    await settle(t);
  });

  test("o toque repetido é um pedido só, e há um limite por dia", async () => {
    const t = setup();
    const s = await seed(t);
    const { token } = await linkFor(s);
    await t.mutation(api.customerPages.request, ask(token));
    await t.mutation(api.customerPages.request, ask(token));
    for (const text of ["B", "C", "D", "E"]) await t.mutation(api.customerPages.request, ask(token, text));
    expect((await s.asEng.query(api.customerLinks.requests, {})).open).toHaveLength(5);
    await expect(t.mutation(api.customerPages.request, ask(token, "F"))).rejects.toThrow(/WhatsApp/);
    vi.setSystemTime(NOW + DAY + HOUR);
    await t.mutation(api.customerPages.request, ask(token, "F"));
    await settle(t);
  });

  test("recusa contato inválido e equipamento de outro cliente", async () => {
    const t = setup();
    const s = await seed(t);
    const { token } = await linkFor(s);
    const refused = (over: object) =>
      expect(t.mutation(api.customerPages.request, { ...ask(token), ...over })).rejects;
    await refused({ contactName: " " }).toThrow(/nome/);
    await refused({ contactPhone: "123" }).toThrow(/telefone/);
    await refused({ text: "" }).toThrow(/acontecendo/);
    await refused({ text: "x".repeat(1001) }).toThrow(/1000/);
    await refused({ equipmentKey: s.planAlheio.equipmentId }).toThrow(/Equipamento/);
  });
});

describe("orçamentos de reparo", () => {
  test("mostra os enviados, cada um só no link do prédio e do cliente dele", async () => {
    const t = setup();
    const s = await seed(t);
    const quoteOf = async (orderId: Id<"serviceOrders">, problem: string) => {
      const quoteId = await s.asEng.mutation(api.repairQuotes.create, { orderId });
      await s.asEng.mutation(api.repairQuotes.save, {
        quoteId,
        problem,
        items: [{ description: "Peça", quantity: 2, unit: "un", unitCents: 10_000 }],
        photoIds: [],
        validDays: 10,
      });
      const token = await s.asEng.mutation(api.repairQuotes.createLink, { quoteId });
      return { quoteId, token };
    };
    const norte = await quoteOf(s.visitaNorte, "Reparo norte");
    const sul = await quoteOf(s.visitaSul, "Reparo sul");
    const alheio = await quoteOf(s.visitaAlheia, "Reparo alheio");
    const seen = async (siteId?: Id<"maintenanceSites">) => {
      const { token } = await linkFor(s, siteId);
      const page = await t.query(api.customerPages.open, { token });
      return page!.quotes;
    };
    // Com link criado, mas ainda não enviado: o cliente não vê.
    expect(await seen()).toEqual([]);

    for (const { quoteId } of [norte, sul, alheio]) {
      await s.asEng.mutation(api.repairQuotes.markSent, { quoteId, channel: "whatsapp" });
    }
    expect((await seen()).map((quote) => quote.problem).sort()).toEqual([
      "Reparo norte",
      "Reparo sul",
    ]);
    expect(await seen(s.norte)).toMatchObject([
      { problem: "Reparo norte", place: "Torre Norte", totalCents: 20_000, approved: null, token: norte.token },
    ]);

    const quote = await t.query(api.repairQuotes.open, { token: norte.token });
    await t.mutation(api.repairQuotes.decide, {
      token: norte.token,
      revision: quote!.revision,
      approved: true,
      name: "Carlos",
    });
    expect(await seen(s.norte)).toMatchObject([{ approved: true }]);
    await s.asEng.mutation(api.repairQuotes.discard, { quoteId: sul.quoteId });
    expect(await seen(s.sul)).toEqual([]);
    await settle(t);
  });
});
