import { LIVE_LOCATION_NOTICE_VERSION } from "@rlpapp/shared/rh/liveLocation";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import { setup, withUser } from "./helpers";

/**
 * Localização em serviço: o servidor é quem garante que a posição só existe
 * enquanto a pessoa trabalha. Estes testes cobrem as travas que mantêm o
 * recurso dentro da lei: ciência antes de abrir, só em serviço, uma posição
 * por pessoa, fim no almoço, na saída e no prazo.
 */

const DAY = "2026-03-10";
function setClock(label: string) {
  vi.setSystemTime(Date.parse(`${DAY}T${label}:00-03:00`));
}
beforeEach(() => {
  vi.useFakeTimers();
  setClock("07:02");
});
afterEach(() => {
  vi.useRealTimers();
});

const POS = { latitude: -23.5290093, longitude: -46.6738077 };
const ELSEWHERE = { latitude: -23.561, longitude: -46.656 };

async function seed() {
  const t = setup();
  const worker = await withUser(t, {
    clerkId: "worker-1",
    name: "Edilson Bispo",
    roles: ["qr_operator"],
    permissionGrants: ["ponto.registrar", "ponto.localizacao"],
  });
  const officeWorker = await withUser(t, {
    clerkId: "office-1",
    name: "Sem Localização",
    roles: ["qr_operator"],
    permissionGrants: ["ponto.registrar"],
  });
  const hr = await withUser(t, { clerkId: "hr-1", name: "RH", roles: ["rh"] });
  const engineer = await withUser(t, {
    clerkId: "eng-1",
    name: "Engenheiro",
    roles: ["engenheiro"],
    permissionGrants: ["rh.funcionarios.read", "rh.ponto.read"],
  });
  const ids = await t.run(async (ctx) => {
    const byClerk = async (clerkId: string) =>
      (await ctx.db
        .query("users")
        .withIndex("by_clerkId", (q) => q.eq("clerkId", clerkId))
        .unique())!._id;
    return { workerId: await byClerk("worker-1"), officeId: await byClerk("office-1") };
  });
  const settle = () => t.finishAllScheduledFunctions(() => vi.runAllTimers());
  const rows = () => t.run((ctx) => ctx.db.query("clockLiveLocations").take(50));
  return { t, worker, officeWorker, hr, engineer, settle, rows, ...ids };
}

type Seeded = Awaited<ReturnType<typeof seed>>;

async function punchAt(worker: Seeded["worker"], label: string) {
  setClock(label);
  return await worker.mutation(api.timeClockPunch.register, {
    clientPunchId: `p-${label}`,
    capturedAt: Date.now(),
    ...POS,
  });
}

async function acknowledge(worker: Seeded["worker"]) {
  await worker.mutation(api.timeClockLocation.acknowledgeNotice, {
    version: LIVE_LOCATION_NOTICE_VERSION,
    deviceModel: "Pixel 8",
    appVersion: "1.2.0",
  });
}

/** Ciência dada, entrada marcada e compartilhamento aberto. */
async function sharing(seeded: Seeded, entry = "07:02") {
  await acknowledge(seeded.worker);
  await punchAt(seeded.worker, entry);
  const started = await seeded.worker.action(api.timeClockLocation.start, {});
  if (started.status !== "sharing") throw new Error(`não abriu: ${started.reason}`);
  return started;
}

async function ping(
  t: Seeded["t"],
  token: string | null,
  body: Record<string, unknown> = { ...POS, accuracyMeters: 12.4, capturedAt: Date.now() }
) {
  return await t.fetch("/time-clock/location", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

describe("localização em serviço: ciência", () => {
  test("sem a ciência do aviso o compartilhamento não abre", async () => {
    const seeded = await seed();
    await punchAt(seeded.worker, "07:02");
    expect(await seeded.worker.action(api.timeClockLocation.start, {})).toEqual({
      status: "off",
      reason: "notice_pending",
    });
    expect(await seeded.rows()).toEqual([]);
    expect(await seeded.worker.query(api.timeClockLocation.getMine, {})).toMatchObject({
      enabled: true,
      noticeVersion: LIVE_LOCATION_NOTICE_VERSION,
      acknowledgedAt: null,
      sharing: null,
    });
  });

  test("a ciência fica guardada uma vez por versão, com a auditoria", async () => {
    const { t, worker, workerId } = await seed();
    await acknowledge(worker);
    setClock("09:00");
    await acknowledge(worker);
    const notices = await t.run((ctx) => ctx.db.query("clockLocationNotices").take(10));
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({
      userId: workerId,
      personName: "Edilson Bispo",
      version: LIVE_LOCATION_NOTICE_VERSION,
      acknowledgedAt: Date.parse(`${DAY}T07:02:00-03:00`),
      deviceModel: "Pixel 8",
      appVersion: "1.2.0",
    });
    const audit = await t.run((ctx) => ctx.db.query("auditLogs").take(10));
    expect(audit.filter((entry) => entry.tableName === "clockLocationNotices")).toHaveLength(1);
    expect((await worker.query(api.timeClockLocation.getMine, {})).acknowledgedAt).toBe(
      notices[0]!.acknowledgedAt
    );
  });

  test("recusa a ciência de outra versão e de quem o RH não habilitou", async () => {
    const { worker, officeWorker } = await seed();
    await expect(
      worker.mutation(api.timeClockLocation.acknowledgeNotice, {
        version: LIVE_LOCATION_NOTICE_VERSION + 1,
      })
    ).rejects.toThrow(/aviso mudou/i);
    await expect(
      officeWorker.mutation(api.timeClockLocation.acknowledgeNotice, {
        version: LIVE_LOCATION_NOTICE_VERSION,
      })
    ).rejects.toThrow(/não está ligado/i);
  });
});

describe("localização em serviço: só em serviço", () => {
  test("quem o RH não habilitou nunca compartilha", async () => {
    const seeded = await seed();
    await punchAt(seeded.officeWorker, "07:02");
    expect(await seeded.officeWorker.action(api.timeClockLocation.start, {})).toEqual({
      status: "off",
      reason: "not_enabled",
    });
    expect((await seeded.officeWorker.query(api.timeClockLocation.getMine, {})).enabled).toBe(
      false
    );
  });

  test("antes da entrada não abre", async () => {
    const seeded = await seed();
    await acknowledge(seeded.worker);
    expect(await seeded.worker.action(api.timeClockLocation.start, {})).toEqual({
      status: "off",
      reason: "not_in_service",
    });
    expect(await seeded.rows()).toEqual([]);
  });

  test("depois da entrada abre, com prazo de 6 horas contado da marcação", async () => {
    const seeded = await seed();
    await acknowledge(seeded.worker);
    await punchAt(seeded.worker, "07:02");
    setClock("07:30");
    const started = await seeded.worker.action(api.timeClockLocation.start, {});
    expect(started).toMatchObject({
      status: "sharing",
      startedAt: Date.parse(`${DAY}T07:30:00-03:00`),
      expiresAt: Date.parse(`${DAY}T13:02:00-03:00`),
    });
    if (started.status !== "sharing") throw new Error("esperava compartilhando");
    expect(started.token).toMatch(/^rlp_/);
    const rows = await seeded.rows();
    expect(rows).toHaveLength(1);
    // O servidor guarda só o hash do token, e nenhuma posição ainda.
    expect(rows[0]!.tokenHash).not.toContain(started.token);
    expect(rows[0]!.latitude).toBeUndefined();
    expect(await seeded.hr.query(api.timeClockLocation.listLive, {})).toEqual([]);
    expect((await seeded.worker.query(api.timeClockLocation.getMine, {})).sharing).toEqual({
      startedAt: started.startedAt,
      expiresAt: started.expiresAt,
      lastCapturedAt: null,
    });
  });

  test("o almoço apaga a posição e a volta permite abrir de novo", async () => {
    const seeded = await seed();
    const started = await sharing(seeded);
    expect((await ping(seeded.t, started.token)).status).toBe(204);
    expect(await seeded.hr.query(api.timeClockLocation.listLive, {})).toHaveLength(1);

    expect((await punchAt(seeded.worker, "12:00")).kind).toBe("almoco_saida");
    expect(await seeded.rows()).toEqual([]);
    expect(await seeded.hr.query(api.timeClockLocation.listLive, {})).toEqual([]);
    // O app que continuar enviando recebe o aviso de parar.
    setClock("12:20");
    expect((await ping(seeded.t, started.token)).status).toBe(410);
    expect(await seeded.worker.action(api.timeClockLocation.start, {})).toEqual({
      status: "off",
      reason: "not_in_service",
    });

    expect((await punchAt(seeded.worker, "13:00")).kind).toBe("almoco_retorno");
    const again = await seeded.worker.action(api.timeClockLocation.start, {});
    expect(again).toMatchObject({
      status: "sharing",
      expiresAt: Date.parse(`${DAY}T19:00:00-03:00`),
    });
  });

  test("a saída encerra o compartilhamento", async () => {
    const seeded = await seed();
    const started = await sharing(seeded);
    await ping(seeded.t, started.token);
    await punchAt(seeded.worker, "12:00");
    await punchAt(seeded.worker, "13:00");
    const afternoon = await seeded.worker.action(api.timeClockLocation.start, {});
    if (afternoon.status !== "sharing") throw new Error("esperava compartilhando");
    setClock("13:10");
    expect((await ping(seeded.t, afternoon.token)).status).toBe(204);

    expect((await punchAt(seeded.worker, "17:05")).kind).toBe("saida");
    expect(await seeded.rows()).toEqual([]);
    expect((await ping(seeded.t, afternoon.token)).status).toBe(410);
    expect(await seeded.worker.action(api.timeClockLocation.start, {})).toEqual({
      status: "off",
      reason: "not_in_service",
    });
  });

  test("a própria pessoa pode encerrar", async () => {
    const seeded = await seed();
    const started = await sharing(seeded);
    await ping(seeded.t, started.token);
    await seeded.worker.mutation(api.timeClockLocation.stop, {});
    expect(await seeded.rows()).toEqual([]);
    expect((await ping(seeded.t, started.token)).status).toBe(410);
  });
});

describe("localização em serviço: prazo", () => {
  test("esqueceu a saída: 6 horas depois da marcação a posição some sozinha", async () => {
    const seeded = await seed();
    const started = await sharing(seeded);
    await ping(seeded.t, started.token);
    expect(await seeded.rows()).toHaveLength(1);

    // O agendamento da abertura apaga a linha no prazo, sem depender do app.
    await seeded.settle();
    expect(Date.now()).toBeGreaterThanOrEqual(started.expiresAt);
    expect(await seeded.rows()).toEqual([]);
    expect((await ping(seeded.t, started.token)).status).toBe(410);
    expect(await seeded.worker.action(api.timeClockLocation.start, {})).toEqual({
      status: "off",
      reason: "limit_reached",
    });
  });

  test("um envio depois do prazo apaga a posição na hora", async () => {
    const seeded = await seed();
    const started = await sharing(seeded);
    await ping(seeded.t, started.token);
    setClock("13:03");
    expect((await ping(seeded.t, started.token)).status).toBe(410);
    expect(await seeded.rows()).toEqual([]);
  });

  test("abrir de novo não estica o prazo", async () => {
    const seeded = await seed();
    const first = await sharing(seeded);
    setClock("11:00");
    const second = await seeded.worker.action(api.timeClockLocation.start, {});
    expect(second).toMatchObject({ status: "sharing", expiresAt: first.expiresAt });
    // O token antigo deixa de valer; fica uma linha só.
    expect(await seeded.rows()).toHaveLength(1);
    expect((await ping(seeded.t, first.token)).status).toBe(410);
  });

  test("o prazo nunca passa da meia-noite", async () => {
    const seeded = await seed();
    await acknowledge(seeded.worker);
    // Entrada à noite, dita pela pessoa (sozinha, a leitura a tomaria por saída).
    setClock("20:30");
    await seeded.worker.mutation(api.timeClockPunch.register, {
      clientPunchId: "noite",
      capturedAt: Date.now(),
      ...POS,
      declaredRole: "entrada",
    });
    expect(await seeded.worker.action(api.timeClockLocation.start, {})).toMatchObject({
      status: "sharing",
      expiresAt: Date.parse("2026-03-11T00:00:00-03:00"),
    });
  });
});

describe("localização em serviço: envios do app", () => {
  test("cada envio sobrescreve o anterior: só existe a última posição", async () => {
    const seeded = await seed();
    const started = await sharing(seeded);
    setClock("07:10");
    expect((await ping(seeded.t, started.token)).status).toBe(204);
    setClock("07:15");
    const later = Date.now();
    expect(
      (await ping(seeded.t, started.token, { ...ELSEWHERE, capturedAt: later })).status
    ).toBe(204);

    const rows = await seeded.rows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ ...ELSEWHERE, capturedAt: later, receivedAt: later });
    expect(rows[0]!.accuracyMeters).toBeUndefined();
    expect(await seeded.hr.query(api.timeClockLocation.listLive, {})).toEqual([
      {
        userId: seeded.workerId,
        ...ELSEWHERE,
        accuracyMeters: null,
        capturedAt: later,
        startedAt: started.startedAt,
      },
    ]);
  });

  test("posição mais antiga que a guardada, ou de antes de abrir, não entra", async () => {
    const seeded = await seed();
    await acknowledge(seeded.worker);
    await punchAt(seeded.worker, "07:02");
    setClock("08:00");
    const started = await seeded.worker.action(api.timeClockLocation.start, {});
    if (started.status !== "sharing") throw new Error("esperava compartilhando");

    // Lida antes de o compartilhamento abrir (fila do aparelho).
    const before = Date.parse(`${DAY}T07:40:00-03:00`);
    expect((await ping(seeded.t, started.token, { ...ELSEWHERE, capturedAt: before })).status).toBe(
      204
    );
    expect((await seeded.rows())[0]!.latitude).toBeUndefined();

    setClock("08:10");
    const fresh = Date.now();
    await ping(seeded.t, started.token, { ...POS, capturedAt: fresh });
    await ping(seeded.t, started.token, { ...ELSEWHERE, capturedAt: fresh - 60_000 });
    expect((await seeded.rows())[0]).toMatchObject({ ...POS, capturedAt: fresh });
  });

  test("relógio do aparelho adiantado não grava horário no futuro", async () => {
    const seeded = await seed();
    const started = await sharing(seeded);
    setClock("07:10");
    const now = Date.now();
    await ping(seeded.t, started.token, { ...POS, capturedAt: now + 3_600_000 });
    expect((await seeded.rows())[0]!.capturedAt).toBe(now + 2 * 60_000);
  });

  test("com a hora do envio, o relógio errado do aparelho não tira a pessoa do mapa", async () => {
    const seeded = await seed();
    const started = await sharing(seeded);
    setClock("07:10");
    const now = Date.now();
    // Aparelho 40 min atrasado: leu a posição 30 s antes de enviar.
    const deviceNow = now - 40 * 60_000;
    const response = await ping(seeded.t, started.token, {
      ...POS,
      capturedAt: deviceNow - 30_000,
      sentAt: deviceNow,
    });
    expect(response.status).toBe(204);
    expect((await seeded.rows())[0]).toMatchObject({ ...POS, capturedAt: now - 30_000 });

    // Aparelho adiantado: a idade continua sendo a diferença entre os dois.
    setClock("07:15");
    const later = Date.now();
    await ping(seeded.t, started.token, {
      ...ELSEWHERE,
      capturedAt: later + 3_600_000 - 10_000,
      sentAt: later + 3_600_000,
    });
    expect((await seeded.rows())[0]).toMatchObject({ ...ELSEWHERE, capturedAt: later - 10_000 });
  });

  test("recusa envio sem token, com token desconhecido e com corpo inválido", async () => {
    const seeded = await seed();
    const started = await sharing(seeded);
    expect((await ping(seeded.t, null)).status).toBe(401);
    expect((await ping(seeded.t, "rlp_nao-existe")).status).toBe(410);
    expect((await ping(seeded.t, started.token, { latitude: "x", longitude: 1 })).status).toBe(400);
    expect(
      (await ping(seeded.t, started.token, { latitude: 123, longitude: 0, capturedAt: Date.now() }))
        .status
    ).toBe(400);
    const raw = await seeded.t.fetch("/time-clock/location", {
      method: "POST",
      headers: { Authorization: `Bearer ${started.token}` },
      body: "não é json",
    });
    expect(raw.status).toBe(400);
    expect((await seeded.rows())[0]!.latitude).toBeUndefined();
  });
});

describe("localização em serviço: quem liga e quem vê", () => {
  test("só quem tem a permissão do mapa lê as posições", async () => {
    const seeded = await seed();
    const started = await sharing(seeded);
    await ping(seeded.t, started.token);
    expect(await seeded.hr.query(api.timeClockLocation.listLive, {})).toHaveLength(1);
    // Ver o ponto não basta, e a própria pessoa também não lê a lista.
    await expect(seeded.engineer.query(api.timeClockLocation.listLive, {})).rejects.toThrow();
    await expect(seeded.worker.query(api.timeClockLocation.listLive, {})).rejects.toThrow();
  });

  test("o RH liga por pessoa, só para quem bate ponto, e vê a ciência", async () => {
    const { t, hr, worker, officeWorker, officeId, workerId } = await seed();
    await hr.mutation(api.timeClock.setSharesLocation, { userId: officeId, enabled: true });
    expect((await officeWorker.query(api.timeClockLocation.getMine, {})).enabled).toBe(true);
    await acknowledge(worker);

    const people = await hr.query(api.timeClock.listClockPeople, {});
    const row = (id: typeof workerId) => people.find((person) => person.userId === id)!;
    expect(row(workerId)).toMatchObject({
      sharesLocation: true,
      locationNoticeAt: Date.parse(`${DAY}T07:02:00-03:00`),
    });
    expect(row(officeId)).toMatchObject({ sharesLocation: true, locationNoticeAt: null });

    const stranger = await withUser(t, { clerkId: "no-clock", name: "Sem Ponto", roles: ["rh"] });
    void stranger;
    const strangerId = await t.run(
      async (ctx) =>
        (await ctx.db
          .query("users")
          .withIndex("by_clerkId", (q) => q.eq("clerkId", "no-clock"))
          .unique())!._id
    );
    await expect(
      hr.mutation(api.timeClock.setSharesLocation, { userId: strangerId, enabled: true })
    ).rejects.toThrow(/marcação de ponto/i);
    // Quem só bate ponto não liga o recurso para si.
    await expect(
      worker.mutation(api.timeClock.setSharesLocation, { userId: workerId, enabled: true })
    ).rejects.toThrow();
  });

  test("desligar apaga a posição guardada na hora", async () => {
    const seeded = await seed();
    const started = await sharing(seeded);
    await ping(seeded.t, started.token);
    await seeded.hr.mutation(api.timeClock.setSharesLocation, {
      userId: seeded.workerId,
      enabled: false,
    });
    expect(await seeded.rows()).toEqual([]);
    expect((await ping(seeded.t, started.token)).status).toBe(410);
    expect(await seeded.worker.action(api.timeClockLocation.start, {})).toEqual({
      status: "off",
      reason: "not_enabled",
    });
    const audit = await seeded.t.run((ctx) => ctx.db.query("auditLogs").take(50));
    expect(audit.map((entry) => entry.details)).toContain("Localização em serviço desligada");
  });

  test("retirar o ponto da pessoa retira também a localização", async () => {
    const seeded = await seed();
    const started = await sharing(seeded);
    await ping(seeded.t, started.token);
    await seeded.hr.mutation(api.timeClock.setClocksIn, {
      userId: seeded.workerId,
      enabled: false,
    });
    expect(await seeded.rows()).toEqual([]);
    const user = await seeded.t.run((ctx) => ctx.db.get("users", seeded.workerId));
    expect(user?.permissionGrants ?? []).not.toContain("ponto.localizacao");
    expect((await ping(seeded.t, started.token)).status).toBe(410);
  });

  test("usuário desativado para de compartilhar no envio seguinte", async () => {
    const seeded = await seed();
    const started = await sharing(seeded);
    await ping(seeded.t, started.token);
    await seeded.t.run((ctx) => ctx.db.patch("users", seeded.workerId, { isActive: false }));
    expect((await ping(seeded.t, started.token)).status).toBe(410);
    expect(await seeded.rows()).toEqual([]);
  });
});
