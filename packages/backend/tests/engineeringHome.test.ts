import { describe, expect, test } from "vitest";
import { api } from "../convex/_generated/api";
import type { Doc, Id } from "../convex/_generated/dataModel";
import { setup, withUser } from "./helpers";

type TestConvex = ReturnType<typeof setup>;

const HOUR = 60 * 60 * 1000;

async function insertProject(
  t: TestConvex,
  fields: Partial<Doc<"projects">> & { name: string }
): Promise<Id<"projects">> {
  return t.run((ctx) => ctx.db.insert("projects", { floors: [], createdAt: Date.now(), ...fields }));
}

async function insertUser(
  t: TestConvex,
  name: string,
  fields: Partial<Doc<"users">> = {}
): Promise<Id<"users">> {
  return t.run((ctx) =>
    ctx.db.insert("users", {
      name,
      clerkId: name,
      roles: ["qr_operator"],
      isActive: true,
      createdAt: Date.now(),
      ...fields,
    })
  );
}

describe("equipes das obras", () => {
  test("mostra a equipe das obras em andamento e quem está sem obra", async () => {
    const t = setup();
    const asEng = await withUser(t, { clerkId: "eng", roles: ["engenharia"] });
    const ana = await insertUser(t, "Ana");
    const beto = await insertUser(t, "Beto");
    const caio = await insertUser(t, "Caio");
    await insertUser(t, "Desligado", { isActive: false });
    const open = await insertProject(t, { name: "Aberta", technicianIds: [beto, ana] });
    await insertProject(t, { name: "Concluída", status: "completed", technicianIds: [caio] });
    await insertProject(t, { name: "Arquivada", archivedAt: Date.now(), technicianIds: [caio] });

    expect(await asEng.query(api.projects.listTeams, {})).toEqual({
      projects: [
        {
          projectId: open,
          technicians: [
            { _id: ana, name: "Ana" },
            { _id: beto, name: "Beto" },
          ],
        },
      ],
      unassigned: [{ _id: caio, name: "Caio" }],
    });
  });

  test("quem não vê obras não vê as equipes", async () => {
    const t = setup();
    const asStock = await withUser(t, { clerkId: "stock", roles: ["estoque"] });
    await expect(asStock.query(api.projects.listTeams, {})).rejects.toThrow();
  });
});

describe("etapas recentes de todas as obras", () => {
  test("junta as obras em aberto, da etapa mais nova para a mais antiga", async () => {
    const t = setup();
    const asEng = await withUser(t, { clerkId: "eng", roles: ["engenharia"] });
    const ana = await insertUser(t, "Ana");
    const aurora = await insertProject(t, { name: "Aurora", slug: "aurora" });
    const mirante = await insertProject(t, { name: "Mirante" });
    const archived = await insertProject(t, { name: "Arquivada", status: "archived" });
    for (const [projectId, description] of [
      [aurora, "Primeira"],
      [archived, "De obra arquivada"],
      [mirante, "Segunda"],
    ] as const) {
      await t.run(async (ctx) => {
        const disciplineId = await ctx.db.insert("projectDisciplines", {
          projectId,
          name: "Infra AC",
          fieldTeam: true,
          order: 1,
          createdByUserId: ana,
          createdAt: Date.now(),
        });
        await ctx.db.insert("serviceStages", {
          projectId,
          disciplineId,
          locationKey: "",
          description,
          outcome: "continues",
          participantIds: [ana],
          photoIds: [],
          createdByUserId: ana,
          createdAt: Date.now(),
        });
      });
    }

    const recent = await asEng.query(api.fieldServices.listRecentStages, {
      since: Date.now() - HOUR,
    });
    expect(recent.truncated).toBe(false);
    expect(
      recent.stages.map((s) => [s.projectName, s.projectSlug, s.disciplineName, s.description])
    ).toEqual([
      ["Mirante", mirante, "Infra AC", "Segunda"],
      ["Aurora", "aurora", "Infra AC", "Primeira"],
    ]);

    const later = await asEng.query(api.fieldServices.listRecentStages, {
      since: Date.now() + HOUR,
    });
    expect(later.stages).toEqual([]);
  });
});
