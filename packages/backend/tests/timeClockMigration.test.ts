import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, components, internal } from "../convex/_generated/api";
import { IMPORT_TABLES, LEGACY_CHAIN_EMPLOYER_ID } from "../convex/model/hr/timeClockMigration";
import { PONTO_MAINTENANCE_MESSAGE } from "../convex/model/hr/ponto";
import { runInPonto, setup, withUser } from "./helpers";

/**
 * A virada do ponto do app para o componente: registros gerados pelo fluxo
 * de hoje num deployment são gravados nas tabelas antigas do app de outro
 * (como o app de antes do componente os deixava) e copiados de volta para o
 * componente pela migração.
 */

const DAY = "2026-03-10";
const CPF = "52998224725";
const POS = { latitude: -23.5290093, longitude: -46.6738077 };
const IDENTITY = {
  employerDocument: "11.222.333/0001-81",
  employerName: "RLP Engenharia Ltda",
  cnoOrCaepf: null,
  serviceLocation: "Rua das Obras, 100 - São Paulo/SP",
  inpiNumber: "BR512026001234-5",
  developerDocument: null,
  developerName: null,
  developerEmail: "ti@example.com",
};
const WEEK = [
  null,
  ...Array.from({ length: 5 }, () => ({
    periods: [
      { startMinute: 8 * 60, endMinute: 12 * 60 },
      { startMinute: 13 * 60, endMinute: 17 * 60 },
    ],
    freeLunch: false,
  })),
  null,
];

function setClock(label: string, date = DAY) {
  vi.setSystemTime(Date.parse(`${date}T${label}:00-03:00`));
}
beforeEach(() => {
  vi.useFakeTimers();
  setClock("07:00");
});
afterEach(() => {
  vi.useRealTimers();
});

/** As mesmas pessoas, na mesma ordem (os ids do convex-test saem iguais). */
async function people(t: ReturnType<typeof setup>) {
  const hr = await withUser(t, { clerkId: "hr", name: "RH", roles: ["rh"] });
  const admin = await withUser(t, { clerkId: "admin", name: "Admin", roles: ["admin"] });
  const worker = await withUser(t, { clerkId: "worker", name: "Edilson Bispo", roles: ["qr_operator"] });
  const workerId = await t.run(async (ctx) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_clerkId", (q) => q.eq("clerkId", "worker"))
      .unique();
    return user!._id;
  });
  return { hr, admin, worker, workerId };
}

let punchSeq = 0;
async function punch(worker: Awaited<ReturnType<typeof people>>["worker"], label: string) {
  setClock(label);
  punchSeq += 1;
  return await worker.mutation(api.timeClockPunch.register, {
    clientPunchId: `p-${punchSeq}`,
    capturedAt: Date.now(),
    ...POS,
  });
}

/** Um mês de ponto feito pelo fluxo de hoje, com o empregador da cadeia do app antigo. */
async function generate() {
  const t = setup();
  const { hr, admin, worker, workerId } = await people(t);
  await hr.mutation(api.timeClock.updateTimeClockSettings, { duplicateWindowMinutes: 0 });
  await runInPonto(t, async (ctx) => {
    const settings = await ctx.db.query("clockSettings").first();
    await ctx.db.patch("clockSettings", settings!._id, { chainEmployerId: LEGACY_CHAIN_EMPLOYER_ID });
  });
  await hr.mutation(api.timeClockFiles.saveRepIdentity, IDENTITY);
  await hr.mutation(api.timeClockFiles.setPersonCpf, { userId: workerId, cpf: CPF });
  await admin.mutation(api.users.update, { id: workerId, permissionGrants: ["ponto.registrar"] });
  const scheduleId = await hr.mutation(api.timeClockSchedules.create, { name: "Obra", active: true, days: WEEK });
  await hr.mutation(api.timeClockSchedules.assign, { userId: workerId, workScheduleId: scheduleId });
  const first = await punch(worker, "07:58");
  await punch(worker, "12:01");
  await punch(worker, "12:02");
  await punch(worker, "13:00");
  setClock("09:00", "2026-03-11");
  await hr.mutation(api.timeClock.includeMissed, {
    userId: workerId,
    date: DAY,
    role: "saida",
    minute: 17 * 60,
    reason: "Esqueceu de marcar a saída",
  });
  await hr.mutation(api.timeClock.adjustPunch, {
    punchId: first.punchId,
    action: "set_role",
    role: "entrada",
    reason: "Confirmada a entrada",
  });
  const rows: Record<string, Array<Record<string, unknown>>> = {};
  await runInPonto(t, async (ctx) => {
    for (const table of IMPORT_TABLES) rows[table] = await ctx.db.query(table).collect();
  });
  return rows;
}

/**
 * Outro deployment com os registros nas tabelas antigas do app: sem
 * `createdAt` (era o `_creationTime`) e com as referências para os ids novos.
 */
async function legacyDeployment() {
  const rows = await generate();
  const t = setup();
  const users = await people(t);
  const ids = new Map<string, string>();
  await t.run(async (ctx) => {
    await ctx.db.patch("users", users.workerId, { permissionGrants: ["ponto.registrar"] });
    for (const table of IMPORT_TABLES) {
      for (const row of rows[table]!) {
        // `chainEmployerId` é do componente: o app antigo usava um empregador fixo.
        const {
          _id,
          _creationTime,
          createdAt: _createdAt,
          legacyId: _legacyId,
          chainEmployerId: _chainEmployerId,
          ...fields
        } = row;
        if (fields.workScheduleId) fields.workScheduleId = ids.get(fields.workScheduleId as string);
        if (fields.punchId) fields.punchId = ids.get(fields.punchId as string);
        ids.set(_id as string, await ctx.db.insert(table, fields as never));
      }
    }
  });
  return { t, ...users, rows, ids };
}

async function migrate(t: ReturnType<typeof setup>) {
  await t.mutation(internal.timeClockMigration.start, {});
  await t.finishAllScheduledFunctions(() => vi.runAllTimers());
}

describe("migração do ponto para o componente", () => {
  test("enquanto as tabelas antigas não foram copiadas, o ponto recusa gravar como falta de conexão", async () => {
    const { worker } = await legacyDeployment();
    await expect(punch(worker, "14:00")).rejects.toThrow(PONTO_MAINTENANCE_MESSAGE);
    expect(PONTO_MAINTENANCE_MESSAGE).toMatch(/conexão/);
  });

  test("copia tudo com os mesmos valores, refaz as referências e as cadeias conferem", async () => {
    const { t, hr, worker, workerId, rows, ids } = await legacyDeployment();
    await migrate(t);

    // Durante a cópia (até a virada), continua recusando.
    await expect(punch(worker, "14:00")).rejects.toThrow(PONTO_MAINTENANCE_MESSAGE);

    const check = await t.action(internal.timeClockMigration.verify, {});
    expect(check.problems).toEqual([]);
    expect(check.ok).toBe(true);
    expect(check.chain.checked).toBe(rows.clockPunches!.length);
    for (const { table, legacy, component } of check.tables) {
      expect([table, component]).toEqual([table, legacy]);
    }

    const imported = await runInPonto(t, async (ctx) => ({
      punches: await ctx.db.query("clockPunches").withIndex("by_nsr").collect(),
      adjustments: await ctx.db.query("clockPunchAdjustments").collect(),
      versions: await ctx.db.query("clockWorkScheduleVersions").collect(),
      schedules: await ctx.db.query("clockWorkSchedules").collect(),
    }));
    // Mesmos NSR, hashes e horários; o id antigo em `legacyId`.
    const legacyPunches = await t.run((ctx) => ctx.db.query("clockPunches").collect());
    expect(imported.punches.map((p) => [p.nsr, p.hash, p.prevHash, p.afdHash, p.recordedAt, p.punchedAt])).toEqual(
      rows.clockPunches!.map((p) => [p.nsr, p.hash, p.prevHash, p.afdHash, p.recordedAt, p.punchedAt])
    );
    expect(imported.punches.map((p) => p.legacyId)).toEqual(legacyPunches.map((p) => p._id));
    expect(imported.punches.map((p) => p.createdAt)).toEqual(legacyPunches.map((p) => p._creationTime));
    // Referências entre tabelas apontam para os registros do componente.
    const byLegacy = new Map(imported.punches.map((p) => [p.legacyId, p._id]));
    const legacyAdjustment = (await t.run((ctx) => ctx.db.query("clockPunchAdjustments").collect()))[0]!;
    expect(imported.adjustments[0]!.punchId).toBe(byLegacy.get(legacyAdjustment.punchId));
    expect(imported.versions.map((v) => v.workScheduleId)).toEqual(
      imported.versions.map(() => imported.schedules[0]!._id)
    );
    expect(ids.size).toBeGreaterThan(0);

    await t.mutation(internal.timeClockMigration.goLive, {});
    // O id antigo de uma marcação ainda abre o comprovante.
    const oldId = legacyPunches[0]!._id;
    expect((await worker.query(api.timeClockPunch.myReceipt, { punchId: oldId }))?.nsr).toBe(
      legacyPunches[0]!.nsr
    );
    // A próxima marcação continua o NSR e a cadeia.
    const lastNsr = Math.max(
      ...rows.clockPunches!.map((p) => p.nsr as number),
      ...rows.clockRepEvents!.map((e) => e.nsr as number)
    );
    const next = await punch(worker, "17:00");
    expect(next.nsr).toBe(lastNsr + 1);
    const chain = await hr.query(api.timeClock.verifyPunchChain, { fromNsr: 1 });
    expect(chain.issues).toEqual([]);
    // O espelho, os arquivos fiscais e o dia leem os registros copiados.
    const day = await hr.query(api.timeClock.getPersonDay, { userId: workerId, date: DAY });
    expect(day.adjustments).toHaveLength(1);
    expect(day.requests).toHaveLength(1);
  });

  test("repetir passos não duplica nada e um lote fora de ordem é recusado", async () => {
    const { t, rows } = await legacyDeployment();
    await migrate(t);
    // Começar de novo e pedir outro lote: nada muda.
    await migrate(t);
    await t.mutation(internal.timeClockMigration.importNext, {});
    const status = await t.query(internal.timeClockMigration.status, {});
    expect(status.component.next).toBeNull();
    expect(status.component.counts).toEqual(
      Object.fromEntries(IMPORT_TABLES.map((table) => [table, rows[table]!.length]))
    );
    // Um lote repetido (o primeiro, de novo) não entra.
    await expect(
      t.mutation(components.ponto.migration.importBatch, {
        table: "clockSettings",
        cursor: null,
        docs: [],
        nextCursor: "",
        done: true,
      })
    ).rejects.toThrow("Lote fora de ordem");
    expect((await t.action(internal.timeClockMigration.verify, {})).ok).toBe(true);
  });

  test("retoma de onde parou: os lotes já gravados não voltam", async () => {
    const { t, rows } = await legacyDeployment();
    await t.mutation(components.ponto.migration.start, { chainEmployerId: LEGACY_CHAIN_EMPLOYER_ID });
    // Metade das tabelas, uma por vez, como se o agendamento tivesse parado.
    for (let i = 0; i < 5; i++) await t.mutation(internal.timeClockMigration.importNext, {});
    const halfway = await t.query(internal.timeClockMigration.status, {});
    expect(halfway.component.next?.table).toBe(IMPORT_TABLES[5]);
    // Recomeçar pelo `start` continua dali.
    await migrate(t);
    const done = await t.query(internal.timeClockMigration.status, {});
    expect(done.component.counts).toEqual(
      Object.fromEntries(IMPORT_TABLES.map((table) => [table, rows[table]!.length]))
    );
    expect((await t.action(internal.timeClockMigration.verify, {})).ok).toBe(true);
  });

  test("a virada só acontece depois da conferência", async () => {
    const { t } = await legacyDeployment();
    await migrate(t);
    await expect(t.mutation(internal.timeClockMigration.goLive, {})).rejects.toThrow(
      "Confira a importação antes de virar a chave"
    );
  });

  test("conferência que não bate não marca e diz o quê", async () => {
    const { t } = await legacyDeployment();
    await migrate(t);
    await runInPonto(t, async (ctx) => {
      const punch = await ctx.db.query("clockPunches").withIndex("by_nsr").first();
      await ctx.db.patch("clockPunches", punch!._id, { latitude: -23.6 });
    });
    const check = await t.action(internal.timeClockMigration.verify, {});
    expect(check.ok).toBe(false);
    expect(check.problems).toEqual([expect.stringContaining("Cadeia de hashes")]);
    await expect(t.mutation(internal.timeClockMigration.goLive, {})).rejects.toThrow("Confira");
  });

  test("deployment com usuários e sem tabelas antigas: refreshPeople monta o espelho", async () => {
    const t = setup();
    // Usuário gravado direto no banco, como um seed: o componente não o conhece.
    const userId = await t.run((ctx) =>
      ctx.db.insert("users", {
        name: "Seed",
        clerkId: "seed",
        roles: [],
        permissionGrants: ["ponto.registrar"],
        isActive: true,
        createdAt: Date.now(),
      })
    );
    await t.mutation(internal.timeClockMigration.refreshPeople, {});
    await t.finishAllScheduledFunctions(() => vi.runAllTimers());
    const mirrored = await runInPonto(t, (ctx) =>
      ctx.db
        .query("clockPeople")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .unique()
    );
    expect(mirrored).toMatchObject({ name: "Seed", active: true, permitted: true });
  });

  test("ponto novo (sem tabelas antigas) grava direto no componente", async () => {
    const t = setup();
    const { worker, workerId, hr } = await people(t);
    await hr.mutation(api.timeClockFiles.setPersonCpf, { userId: workerId, cpf: CPF });
    await t.run((ctx) => ctx.db.patch("users", workerId, { permissionGrants: ["ponto.registrar"] }));
    const receipt = await punch(worker, "08:00");
    expect(receipt.nsr).toBe(1);
  });
});
