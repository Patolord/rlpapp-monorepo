import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { setup, withUser } from "./helpers";

type TestConvex = ReturnType<typeof setup>;

// 21/12/2026 10:00 em São Paulo.
const NOW = Date.UTC(2026, 11, 21, 13);
const HOUR = 60 * 60 * 1000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

async function seed(t: TestConvex) {
  const asEng = await withUser(t, { clerkId: "os-eng", roles: ["engenharia"], name: "Eng" });
  const field = { roles: ["qr_operator" as const], permissionGrants: ["ordens.campo" as const] };
  const asTech = await withUser(t, { clerkId: "os-tech", ...field, name: "Técnico" });
  const asOther = await withUser(t, { clerkId: "os-other", ...field, name: "Outro" });
  const asOutsider = await withUser(t, { clerkId: "os-out", roles: ["qr_operator"], name: "Fora" });
  const idOf = (clerkId: string) =>
    t.run(async (ctx) => {
      const user = await ctx.db
        .query("users")
        .withIndex("by_clerkId", (q) => q.eq("clerkId", clerkId))
        .first();
      return user!._id;
    });
  const customerId = await t.run((ctx) =>
    ctx.db.insert("customers", {
      name: "ETC Escritórios",
      nameNormalized: "etc escritorios",
      address: "Rua A, 10",
      active: true,
      createdAt: NOW,
    })
  );
  return {
    asEng,
    asTech,
    asOther,
    asOutsider,
    tech: await idOf("os-tech"),
    other: await idOf("os-other"),
    outsider: await idOf("os-out"),
    customerId,
  };
}

const point = (at: number) => ({ at, lat: -23.55, lng: -46.63, accuracy: 12 });

function visit(clientId: string, extra: Record<string, unknown> = {}) {
  return {
    clientId,
    type: "call" as const,
    customerName: "Cliente novo",
    checkIn: point(NOW - HOUR),
    checkOut: point(NOW),
    answers: [],
    equipmentChecks: [],
    report: "Troca do capacitor",
    outcome: "done" as const,
    ...extra,
  };
}

const planInput = (technicianId?: Id<"users">) => ({
  name: "Matriz",
  startCompetence: "2026-12",
  endCompetence: "2027-11",
  visitDay: 28,
  technicianId,
  responsibleName: "Responsável",
  responsibleRegistry: "CREA 123",
  activities: [
    { id: "a1", label: "Limpeza de filtros", frequency: "monthly" as const },
    { id: "a2", label: "Lavagem das serpentinas", frequency: "quarterly" as const },
  ],
});

/** Avisos gravados: tipo, título e quem recebeu, na ordem. */
const noticesOf = (t: TestConvex) =>
  t.run(async (ctx) => {
    const rows = await ctx.db.query("notifications").take(50);
    const found = [];
    for (const row of rows) {
      found.push([row.kind, row.title, (await ctx.db.get("users", row.userId))!.name]);
    }
    return found;
  });

const refusal = (message: string) =>
  expect.objectContaining({ data: expect.objectContaining({ message }) });

describe("OS: atendimento em campo", () => {
  test("técnico abre no local com cliente digitado; reenviar não duplica", async () => {
    const t = setup();
    const { asEng, asTech, customerId } = await seed(t);
    const orderId = await asTech.mutation(api.serviceOrdersField.complete, visit("visita-0001"));
    const again = await asTech.mutation(api.serviceOrdersField.complete, visit("visita-0001"));
    expect(again).toBe(orderId);

    const { orders } = await asEng.query(api.serviceOrders.list, {
      from: NOW - 24 * HOUR,
      to: NOW + 24 * HOUR,
    });
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({
      number: 1,
      status: "completed",
      customerId: null,
      customerName: "Cliente novo",
      date: NOW - HOUR,
    });

    await asEng.mutation(api.serviceOrders.linkToCustomer, { orderId, customerId });
    const detail = await asEng.query(api.serviceOrders.get, { orderId });
    expect(detail).toMatchObject({ customerId, customerName: "ETC Escritórios" });
  });

  test("endereço longo do cadastro do cliente não prende a visita", async () => {
    const t = setup();
    const { asEng, asTech, customerId } = await seed(t);
    const address = `Avenida ${"Paulista ".repeat(40)}`;
    await t.run((ctx) => ctx.db.patch("customers", customerId, { address }));
    const identity = { customerId, address };
    await asTech.mutation(api.serviceOrdersField.checkIn, {
      clientId: "visita-0011",
      type: "call",
      customerName: "ETC Escritórios",
      checkIn: point(NOW - HOUR),
      ...identity,
    });
    const orderId = await asTech.mutation(
      api.serviceOrdersField.complete,
      visit("visita-0011", identity)
    );
    const detail = await asEng.query(api.serviceOrders.get, { orderId });
    expect(detail?.address?.length).toBeLessThanOrEqual(200);
    expect(detail?.address).toMatch(/^Avenida Paulista/);
  });

  test("pendência de OS aberta em campo avisa também quem só tem o acesso Engenheiro", async () => {
    const t = setup();
    const { asTech } = await seed(t);
    await withUser(t, { clerkId: "os-engr", roles: ["engenheiro"], name: "Engenheiro" });
    await asTech.mutation(
      api.serviceOrdersField.complete,
      visit("visita-0012", { outcome: "pending", pendingNote: "Falta a placa" })
    );
    const received = (await noticesOf(t)).map(([kind, , name]) => [kind, name]);
    expect(received).toEqual([
      ["N22", "Eng"],
      ["N22", "Engenheiro"],
    ]);
  });

  test("check-in aparece para o escritório antes do check-out", async () => {
    const t = setup();
    const { asEng, asTech, tech, customerId } = await seed(t);
    const orderId = await asEng.mutation(api.serviceOrders.create, {
      type: "corrective",
      customerId,
      technicianId: tech,
      scheduledFor: NOW + 2 * HOUR,
    });
    const identity = { clientId: "visita-0002", orderId, type: "corrective" as const };
    const same = await asTech.mutation(api.serviceOrdersField.checkIn, {
      ...identity,
      checkIn: point(NOW),
    });
    expect(same).toBe(orderId);
    expect(await asEng.query(api.serviceOrders.get, { orderId })).toMatchObject({
      status: "in_progress",
      checkIn: { lat: -23.55 },
      checkOut: null,
    });
    const agenda = await asTech.query(api.serviceOrdersField.agenda, {});
    expect(agenda.open[0]).toMatchObject({ _id: orderId, clientId: "visita-0002" });

    await asTech.mutation(api.serviceOrdersField.complete, visit("visita-0002", identity));
    const after = await asTech.query(api.serviceOrdersField.agenda, {});
    expect(after.open).toHaveLength(0);
    expect(after.recent.map((order) => order._id)).toEqual([orderId]);
  });

  test("OS redistribuída com o técnico sem sinal: a visita vira outra OS", async () => {
    const t = setup();
    const { asEng, asTech, tech, other, customerId } = await seed(t);
    const orderId = await asEng.mutation(api.serviceOrders.create, {
      type: "corrective",
      customerId,
      technicianId: tech,
      scheduledFor: NOW,
    });
    await asEng.mutation(api.serviceOrders.updateScheduled, {
      orderId,
      technicianId: other,
      scheduledFor: NOW,
    });
    const own = await asTech.mutation(
      api.serviceOrdersField.complete,
      visit("visita-0003", { orderId })
    );
    expect(own).not.toBe(orderId);
    expect(await asEng.query(api.serviceOrders.get, { orderId: own })).toMatchObject({
      customerId,
      type: "corrective",
      status: "completed",
    });
    expect(await asEng.query(api.serviceOrders.get, { orderId })).toMatchObject({
      status: "scheduled",
    });
  });

  test("relógio adiantado não grava hora no futuro", async () => {
    const t = setup();
    const { asTech } = await seed(t);
    const orderId = await asTech.mutation(
      api.serviceOrdersField.complete,
      visit("visita-0004", { checkIn: point(NOW + HOUR), checkOut: point(NOW + 2 * HOUR) })
    );
    expect(await asTech.query(api.serviceOrders.get, { orderId })).toMatchObject({
      checkIn: { at: NOW },
      checkOut: { at: NOW },
    });
  });

  test("assinatura só aceita traço", async () => {
    const t = setup();
    const { asTech } = await seed(t);
    const signature = (path: string) => ({ path, width: 300, height: 150 });
    await expect(
      asTech.mutation(
        api.serviceOrdersField.complete,
        visit("visita-0005", { customerSignature: signature('M0 0"/><script>') })
      )
    ).rejects.toEqual(refusal("Assinatura inválida: limpe e assine de novo"));
    const orderId = await asTech.mutation(
      api.serviceOrdersField.complete,
      visit("visita-0005", { customerSignature: signature("M1 1 L20.5 30") })
    );
    expect(await asTech.query(api.serviceOrders.get, { orderId })).toMatchObject({
      customerSignature: { path: "M1 1 L20.5 30" },
    });
  });
});

describe("OS: acesso", () => {
  test("sem o acesso, o técnico não abre OS nem recebe uma", async () => {
    const t = setup();
    const { asEng, asOutsider, outsider, customerId } = await seed(t);
    await expect(asOutsider.query(api.serviceOrdersField.agenda, {})).rejects.toThrow();
    await expect(
      asEng.mutation(api.serviceOrders.create, {
        type: "call",
        customerId,
        technicianId: outsider,
        scheduledFor: NOW,
      })
    ).rejects.toThrow();
  });

  test("um técnico não vê a OS nem a conversa de outro", async () => {
    const t = setup();
    const { asTech, asOther } = await seed(t);
    const orderId = await asTech.mutation(api.serviceOrdersField.complete, visit("visita-0006"));
    expect(await asOther.query(api.serviceOrders.get, { orderId })).toBeNull();
    await expect(asOther.query(api.serviceOrders.messages, { orderId })).rejects.toThrow();
    await expect(
      asOther.mutation(api.serviceOrders.postMessage, { orderId, text: "oi" })
    ).rejects.toThrow();
    await expect(
      asOther.mutation(api.serviceOrdersField.complete, visit("visita-0006"))
    ).rejects.toThrow();
  });
});

describe("OS: histórico do cliente", () => {
  test("o técnico vê o que os colegas fizeram e deixaram pendente, em resumo", async () => {
    const t = setup();
    const { asTech, asOther, asOutsider, customerId } = await seed(t);
    const at = (days: number) => ({
      customerId,
      checkIn: point(NOW - days * 24 * HOUR),
      checkOut: point(NOW - days * 24 * HOUR + 1.5 * HOUR),
    });
    await asOther.mutation(
      api.serviceOrdersField.complete,
      visit("visita-antiga", { ...at(60), outcome: "pending", pendingNote: "Falta a placa" })
    );
    for (let day = 1; day <= 11; day++) {
      await asTech.mutation(api.serviceOrdersField.complete, visit(`visita-dia-${day}`, at(day)));
    }
    // Aberta agora: ainda não é histórico.
    await asTech.mutation(api.serviceOrdersField.checkIn, {
      clientId: "visita-agora",
      type: "call",
      customerId,
      checkIn: point(NOW),
    });

    const customer = await asTech.query(api.serviceOrdersField.customer, { customerId });
    expect(customer).toMatchObject({ name: "ETC Escritórios", address: "Rua A, 10", units: [] });
    expect(customer!.visits).toHaveLength(11);
    expect(customer!.visits[0]).toMatchObject({ mine: true, minutes: 90, report: "Troca do capacitor" });
    expect(customer!.visits[10]).toMatchObject({
      mine: false,
      technicianName: "Outro",
      pendingOpen: true,
      pendingNote: "Falta a placa",
    });
    await expect(
      asOutsider.query(api.serviceOrdersField.customer, { customerId })
    ).rejects.toThrow();
  });
});

describe("OS: conversa e pendências", () => {
  test("mensagem avisa o outro lado", async () => {
    const t = setup();
    const { asEng, asTech, tech, customerId } = await seed(t);
    const orderId = await asEng.mutation(api.serviceOrders.create, {
      type: "call",
      customerId,
      technicianId: tech,
      scheduledFor: NOW,
    });
    await asTech.mutation(api.serviceOrders.postMessage, { orderId, text: "Portaria fechada" });
    await asEng.mutation(api.serviceOrders.postMessage, { orderId, text: "Liguei para lá" });
    const messages = await asTech.query(api.serviceOrders.messages, { orderId });
    expect(messages.map((message) => [message.text, message.mine])).toEqual([
      ["Portaria fechada", true],
      ["Liguei para lá", false],
    ]);
    const notified = await t.run(async (ctx) => {
      const rows = await ctx.db.query("notifications").take(20);
      const byKind = [];
      for (const row of rows) byKind.push([row.kind, (await ctx.db.get("users", row.userId))!.name]);
      return byKind;
    });
    expect(notified).toEqual([
      ["N20", "Técnico"],
      ["N21", "Eng"],
      ["N21", "Técnico"],
    ]);
  });

  test("quem perdeu a OS não recebe mais o texto da conversa", async () => {
    const t = setup();
    const { asEng, asTech, tech, other, customerId } = await seed(t);
    const orderId = await asEng.mutation(api.serviceOrders.create, {
      type: "call",
      customerId,
      technicianId: tech,
      scheduledFor: NOW,
    });
    await asTech.mutation(api.serviceOrders.postMessage, { orderId, text: "Chego às 14h" });
    await asEng.mutation(api.serviceOrders.updateScheduled, {
      orderId,
      technicianId: other,
      scheduledFor: NOW,
    });
    await asEng.mutation(api.serviceOrders.postMessage, { orderId, text: "Senha da portaria" });
    const received = (await noticesOf(t)).filter(([kind]) => kind === "N21");
    expect(received.map(([, , name]) => name)).toEqual(["Eng", "Outro"]);
  });

  test("quem abriu a OS e perdeu o acesso não recebe mensagem nem pendência", async () => {
    const t = setup();
    const { asEng, asTech, tech, customerId } = await seed(t);
    await withUser(t, { clerkId: "os-eng2", roles: ["engenharia"], name: "Eng 2" });
    const orderId = await asEng.mutation(api.serviceOrders.create, {
      type: "call",
      customerId,
      technicianId: tech,
      scheduledFor: NOW,
    });
    await t.run(async (ctx) => {
      const { createdByUserId } = (await ctx.db.get("serviceOrders", orderId))!;
      await ctx.db.patch("users", createdByUserId, { permissionDenials: ["ordens.read"] });
    });
    await asTech.mutation(api.serviceOrders.postMessage, { orderId, text: "Sem acesso à laje" });
    await asTech.mutation(
      api.serviceOrdersField.complete,
      visit("visita-0009", { orderId, outcome: "pending", pendingNote: "Voltar com escada" })
    );
    const received = (await noticesOf(t)).filter(([kind]) => kind !== "N20");
    expect(received.map(([kind, , name]) => [kind, name])).toEqual([
      ["N21", "Eng 2"],
      ["N22", "Eng 2"],
    ]);
  });

  test("pendência fica aberta até o escritório resolver", async () => {
    const t = setup();
    const { asEng, asTech } = await seed(t);
    await expect(
      asTech.mutation(api.serviceOrdersField.complete, visit("visita-0007", { outcome: "pending" }))
    ).rejects.toEqual(refusal("Diga o que ficou pendente"));
    const orderId = await asTech.mutation(
      api.serviceOrdersField.complete,
      visit("visita-0007", { outcome: "pending", pendingNote: "Falta a placa" })
    );
    expect(await asEng.query(api.serviceOrders.listPending, {})).toHaveLength(1);
    await asEng.mutation(api.serviceOrders.resolvePendingNote, { orderId });
    expect(await asEng.query(api.serviceOrders.listPending, {})).toHaveLength(0);
  });
});

describe("OS: formulários", () => {
  test("editar cria outra versão; a OS antiga mantém as perguntas que respondeu", async () => {
    const t = setup();
    const { asEng, asTech } = await seed(t);
    expect(await asEng.mutation(api.serviceOrderForms.installDefaults, {})).toBe(2);
    expect(await asEng.mutation(api.serviceOrderForms.installDefaults, {})).toBe(0);
    const { forms } = await asTech.query(api.serviceOrdersField.catalog, {});
    const form = forms.find((item) => item.defaultForTypes.includes("call"))!;
    await expect(
      asTech.mutation(api.serviceOrdersField.complete, visit("visita-0008", { formId: form._id }))
    ).rejects.toEqual(refusal("Falta responder: Diagnóstico técnico da visita"));
    const orderId = await asTech.mutation(
      api.serviceOrdersField.complete,
      visit("visita-0008", {
        formId: form._id,
        answers: [
          { questionId: "diagnostico", text: "Capacitor queimado" },
          { questionId: "executado", text: "Troca" },
          { questionId: "servico_extra", text: "no" },
          { questionId: "desconhecida", text: "x" },
        ],
      })
    );
    const next = await asEng.mutation(api.serviceOrderForms.save, {
      formId: form._id,
      name: form.name,
      defaultForTypes: form.defaultForTypes,
      questions: [{ id: "nova", label: "Nova", kind: "text", required: true }],
    });
    const active = await asEng.query(api.serviceOrderForms.list, {});
    expect(active.map((item) => item._id)).toContain(next);
    expect(active).toHaveLength(2);
    const detail = await asEng.query(api.serviceOrders.get, { orderId });
    expect(detail!.form!.questions).toHaveLength(form.questions.length);
    expect(detail!.answers).toHaveLength(3);
  });

  test("OS com formulário escolhido leva a versão da época e não conclui sem ela", async () => {
    const t = setup();
    const { asEng, asTech, tech, customerId } = await seed(t);
    const question = { id: "q1", label: "Leitura do painel", kind: "text" as const, required: true };
    const formId = await asEng.mutation(api.serviceOrderForms.save, {
      name: "Painel",
      defaultForTypes: [],
      questions: [question],
    });
    const orderId = await asEng.mutation(api.serviceOrders.create, {
      type: "call",
      customerId,
      technicianId: tech,
      scheduledFor: NOW,
      formId,
    });
    await asEng.mutation(api.serviceOrderForms.save, {
      formId,
      name: "Painel",
      defaultForTypes: [],
      questions: [{ ...question, label: "Outra pergunta" }],
    });
    const { open } = await asTech.query(api.serviceOrdersField.agenda, {});
    expect(open[0].form).toMatchObject({ _id: formId, questions: [question] });

    await expect(
      asTech.mutation(api.serviceOrdersField.complete, visit("visita-0010", { orderId }))
    ).rejects.toEqual(refusal("Falta responder: Leitura do painel"));
    await asTech.mutation(
      api.serviceOrdersField.complete,
      visit("visita-0010", { orderId, formId, answers: [{ questionId: "q1", text: "E4" }] })
    );
    const detail = await asEng.query(api.serviceOrders.get, { orderId });
    expect(detail).toMatchObject({ form: { _id: formId }, answers: [{ text: "E4" }] });
  });

  test("cada tipo de OS tem um só formulário padrão", async () => {
    const t = setup();
    const { asEng } = await seed(t);
    await asEng.mutation(api.serviceOrderForms.installDefaults, {});
    await asEng.mutation(api.serviceOrderForms.save, {
      name: "Chamado rápido",
      defaultForTypes: ["call"],
      questions: [{ id: "q", label: "O que houve?", kind: "text", required: true }],
    });
    const forms = await asEng.query(api.serviceOrderForms.list, {});
    expect(forms.filter((form) => form.defaultForTypes.includes("call"))).toHaveLength(1);
  });
});

describe("PMOC", () => {
  const visitsOf = (t: TestConvex, planId: Id<"maintenancePlans">) =>
    t.run((ctx) =>
      ctx.db
        .query("serviceOrders")
        .withIndex("by_planId_and_competence", (q) => q.eq("planId", planId))
        .take(20)
    );

  test("o plano agenda este mês e o próximo; a rotina diária não duplica", async () => {
    const t = setup();
    const { asEng, tech, customerId } = await seed(t);
    const planId = await asEng.mutation(api.maintenancePlans.create, {
      customerId,
      ...planInput(tech),
    });
    await t.mutation(internal.maintenancePlans.ensureVisits, {});
    expect((await visitsOf(t, planId)).map((o) => [o.competence, o.scheduledFor])).toEqual([
      ["2026-12", Date.UTC(2026, 11, 28, 12)],
      ["2027-01", Date.UTC(2027, 0, 28, 12)],
    ]);
    vi.setSystemTime(Date.UTC(2027, 0, 2));
    await t.mutation(internal.maintenancePlans.ensureVisits, {});
    expect(await visitsOf(t, planId)).toHaveLength(3);
  });

  test("mudar o plano leva junto só o que o escritório não remarcou", async () => {
    const t = setup();
    const { asEng, tech, other, customerId } = await seed(t);
    const planId = await asEng.mutation(api.maintenancePlans.create, {
      customerId,
      ...planInput(tech),
    });
    const [december] = await visitsOf(t, planId);
    const moved = Date.UTC(2026, 11, 23, 12);
    await asEng.mutation(api.serviceOrders.updateScheduled, {
      orderId: december._id,
      technicianId: tech,
      scheduledFor: moved,
    });
    await asEng.mutation(api.maintenancePlans.update, {
      planId,
      ...planInput(other),
      visitDay: 10,
    });
    expect((await visitsOf(t, planId)).map((o) => [o.scheduledFor, o.technicianId])).toEqual([
      [moved, other],
      // 10/01/2027 é domingo: a visita fica para a segunda.
      [Date.UTC(2027, 0, 11, 12), other],
    ]);
  });

  test("encurtar a vigência cancela a visita de fora; estender agenda de novo", async () => {
    const t = setup();
    const { asEng, customerId } = await seed(t);
    const planId = await asEng.mutation(api.maintenancePlans.create, { customerId, ...planInput() });
    await asEng.mutation(api.maintenancePlans.update, {
      planId,
      ...planInput(),
      endCompetence: "2026-12",
    });
    expect((await visitsOf(t, planId)).map((o) => o.status)).toEqual(["scheduled", "canceled"]);
    await asEng.mutation(api.maintenancePlans.update, { planId, ...planInput() });
    expect((await visitsOf(t, planId)).map((o) => o.status)).toEqual([
      "scheduled",
      "canceled",
      "scheduled",
    ]);
    await asEng.mutation(api.maintenancePlans.close, { planId });
    expect((await visitsOf(t, planId)).every((o) => o.status === "canceled")).toBe(true);
    await t.mutation(internal.maintenancePlans.ensureVisits, {});
    expect(await visitsOf(t, planId)).toHaveLength(3);
  });

  test("técnico recebe equipamentos e atividades do mês, e o relatório traz o que conferiu", async () => {
    const t = setup();
    const { asEng, asTech, tech, customerId } = await seed(t);
    const planId = await asEng.mutation(api.maintenancePlans.create, {
      customerId,
      ...planInput(tech),
    });
    const equipmentId = await asEng.mutation(api.maintenancePlans.saveEquipmentItem, {
      planId,
      tag: "AC-01",
      description: "Split 24.000 BTU/h",
      environment: "Recepção",
      active: true,
    });
    const { open } = await asTech.query(api.serviceOrdersField.agenda, {});
    const [december, january] = [...open].sort((a, b) => a.date - b.date);
    expect(december.pmoc!.equipment.map((item) => item.tag)).toEqual(["AC-01"]);
    expect(december.pmoc!.activities.map((activity) => activity.id)).toEqual(["a1", "a2"]);
    expect(january.pmoc!.activities.map((activity) => activity.id)).toEqual(["a1"]);

    const base = { orderId: december._id, type: "pmoc" as const, report: undefined };
    await expect(
      asTech.mutation(api.serviceOrdersField.complete, visit("visita-pmoc", base))
    ).rejects.toEqual(refusal("Confira ao menos um equipamento do plano"));
    const check = {
      equipmentId,
      results: [{ activityId: "a1", label: "Limpeza de filtros", result: "yes" as const }],
      photoIds: [],
    };
    await asTech.mutation(
      api.serviceOrdersField.complete,
      visit("visita-pmoc", { ...base, equipmentChecks: [check] })
    );
    const report = await asEng.query(api.maintenancePlans.report, {
      planId,
      from: "2026-12",
      to: "2027-11",
    });
    expect(report).toHaveLength(1);
    expect(report[0].checks).toMatchObject([
      { equipmentLabel: "AC-01 · Split 24.000 BTU/h", environment: "Recepção", results: check.results },
    ]);
  });

  test("mês sem atividade prevista se conclui com o relatório, sem conferência", async () => {
    const t = setup();
    const { asEng, asTech, tech, customerId } = await seed(t);
    const input = planInput(tech);
    const planId = await asEng.mutation(api.maintenancePlans.create, {
      customerId,
      ...input,
      activities: input.activities.filter((activity) => activity.frequency === "quarterly"),
    });
    await asEng.mutation(api.maintenancePlans.saveEquipmentItem, {
      planId,
      tag: "AC-01",
      description: "Split",
      active: true,
    });
    const { open } = await asTech.query(api.serviceOrdersField.agenda, {});
    const [december, january] = [...open].sort((a, b) => a.date - b.date);
    expect(january.pmoc!.activities).toEqual([]);
    const base = { orderId: january._id, type: "pmoc" as const };
    await expect(
      asTech.mutation(
        api.serviceOrdersField.complete,
        visit("visita-jan1", { ...base, report: undefined })
      )
    ).rejects.toEqual(refusal("Escreva o que foi feito na visita"));
    await asTech.mutation(
      api.serviceOrdersField.complete,
      visit("visita-jan1", { ...base, report: "Inspeção visual" })
    );
    expect(await asEng.query(api.serviceOrders.get, { orderId: january._id })).toMatchObject({
      status: "completed",
      outcome: "done",
      pendingOpen: false,
    });
    // Em dezembro há atividade prevista: o relatório não substitui a conferência.
    await expect(
      asTech.mutation(
        api.serviceOrdersField.complete,
        visit("visita-dez1", { orderId: december._id, type: "pmoc", report: "Feito" })
      )
    ).rejects.toEqual(refusal("Confira ao menos um equipamento do plano"));
  });

  test("equipamento só com observação e foto fica na visita, mas não vale como conferência", async () => {
    const t = setup();
    const { asEng, asTech, tech, customerId } = await seed(t);
    const planId = await asEng.mutation(api.maintenancePlans.create, {
      customerId,
      ...planInput(tech),
    });
    const equipmentId = await asEng.mutation(api.maintenancePlans.saveEquipmentItem, {
      planId,
      tag: "AC-01",
      description: "Split",
      active: true,
    });
    const photoId = await t.run((ctx) => ctx.storage.store(new Blob(["foto"])));
    const { open } = await asTech.query(api.serviceOrdersField.agenda, {});
    const [december] = [...open].sort((a, b) => a.date - b.date);
    const base = {
      orderId: december._id,
      type: "pmoc" as const,
      equipmentChecks: [
        { equipmentId, results: [], note: "Sala trancada", photoIds: [photoId] },
      ],
    };
    await expect(
      asTech.mutation(api.serviceOrdersField.complete, visit("visita-nota", base))
    ).rejects.toEqual(refusal("Confira ao menos um equipamento do plano"));
    await asTech.mutation(
      api.serviceOrdersField.complete,
      visit("visita-nota", { ...base, outcome: "pending", pendingNote: "Pegar a chave" })
    );
    const detail = await asEng.query(api.serviceOrders.get, { orderId: december._id });
    expect(detail!.equipmentChecks).toMatchObject([
      { note: "Sala trancada", results: [], photos: [{ _id: photoId }] },
    ]);
  });

  test("visitas do plano avisam o técnico; a rotina sem mudança não repete", async () => {
    const t = setup();
    const { asEng, tech, other, customerId } = await seed(t);
    const planId = await asEng.mutation(api.maintenancePlans.create, {
      customerId,
      ...planInput(tech),
    });
    const assigned = "Ordem de serviço para você";
    const created = [
      ["N20", assigned, "Técnico"],
      ["N20", assigned, "Técnico"],
    ];
    expect(await noticesOf(t)).toEqual(created);
    await t.mutation(internal.maintenancePlans.ensureVisits, {});
    await asEng.mutation(api.maintenancePlans.update, { planId, ...planInput(tech), notes: "x" });
    expect(await noticesOf(t)).toEqual(created);

    await asEng.mutation(api.maintenancePlans.update, { planId, ...planInput(other) });
    const moved = [...created, ["N20", assigned, "Outro"], ["N20", assigned, "Outro"]];
    expect(await noticesOf(t)).toEqual(moved);

    // Em janeiro a rotina abre a visita de fevereiro: um aviso só.
    vi.setSystemTime(Date.UTC(2027, 0, 2, 15));
    await t.mutation(internal.maintenancePlans.ensureVisits, {});
    await t.mutation(internal.maintenancePlans.ensureVisits, {});
    expect(await noticesOf(t)).toEqual([...moved, ["N20", assigned, "Outro"]]);

    await asEng.mutation(api.maintenancePlans.close, { planId });
    const canceled = (await noticesOf(t)).filter(([, title]) => title.includes("cancelada"));
    expect(canceled.map(([, , name]) => name)).toEqual(["Outro", "Outro", "Outro"]);
  });
});
