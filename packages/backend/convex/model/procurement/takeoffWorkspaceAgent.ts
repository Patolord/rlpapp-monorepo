import type { AgentSubmission, CatalogMaterial, SubmittedLineResult } from "@rlpapp/takeoff-core/agentSubmission";
import type { BudgetReport, BudgetTab, OpenDecision } from "@rlpapp/takeoff-core/budgetReport";
import { productName } from "@rlpapp/takeoff-core/catalogRules";
import { emptyProject, migrateProject, type Project } from "@rlpapp/takeoff-core/types";
import { ConvexError, v, type Infer } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import { internal } from "../../_generated/api";
import type { ActionCtx, MutationCtx } from "../../_generated/server";
import { notFound, ruleViolation } from "../../lib/domainErrors";
import type { TakeoffCatalogItem } from "./takeoffCatalog";
import type { WorkspaceIdentity } from "./takeoffWorkspacePdf";
import {
  deleteUnreferencedWorkspaceBlob,
  MAX_TAKEOFF_PROJECT_JSON_BYTES,
} from "./takeoffWorkspaces";

/**
 * O levantamento para um agente de fora (Grok ou outro, por MCP ou /api/v1):
 * enviar marcações, ler o orçamento e gerar o Excel, sem abrir o editor. As
 * contas são as do próprio Takeoff (@rlpapp/takeoff-core); aqui ficam os
 * argumentos, a leitura do arquivo e a gravação com revisão.
 */

/** Por quanto tempo o link do Excel gerado vale; depois o arquivo é apagado. */
export const TAKEOFF_XLSX_TTL_MS = 60 * 60 * 1000;

const point = v.array(v.number());

export const submitQuantitiesArgs = {
  workspaceId: v.id("takeoffWorkspaces"),
  scales: v.optional(
    v.array(
      v.object({
        drawing: v.string(),
        page: v.number(),
        ratio: v.optional(v.number()),
        calibrate: v.optional(v.object({ a: point, b: point, meters: v.number() })),
      })
    )
  ),
  rooms: v.optional(
    v.array(
      v.object({
        name: v.string(),
        drawing: v.string(),
        page: v.number(),
        outline: v.array(point),
      })
    )
  ),
  lines: v.optional(
    v.array(
      v.object({
        materialId: v.optional(v.string()),
        name: v.optional(v.string()),
        unit: v.optional(v.string()),
        group: v.optional(v.string()),
        discipline: v.optional(v.string()),
        quantity: v.optional(v.number()),
        marks: v.optional(
          v.array(
            v.object({
              drawing: v.string(),
              page: v.number(),
              points: v.array(point),
              room: v.optional(v.string()),
              repeat: v.optional(v.number()),
              verticalMeters: v.optional(v.number()),
              label: v.optional(v.string()),
            })
          )
        ),
      })
    )
  ),
  questions: v.optional(
    v.array(
      v.object({
        text: v.string(),
        assumption: v.optional(v.string()),
        line: v.optional(v.string()),
      })
    )
  ),
  replacePending: v.optional(v.boolean()),
};

const openDecisionValidator = v.object({
  kind: v.union(
    v.literal("question"),
    v.literal("no_scale"),
    v.literal("no_price"),
    v.literal("no_material_price"),
    v.literal("no_labor_price"),
    v.literal("stale_price"),
    v.literal("off_catalog"),
    v.literal("typed_quantity"),
    v.literal("no_room"),
    v.literal("unreviewed")
  ),
  message: v.string(),
  lines: v.array(v.string()),
});

export const submitQuantitiesResultValidator = v.object({
  revision: v.number(),
  lines: v.array(
    v.object({
      itemId: v.string(),
      name: v.string(),
      discipline: v.string(),
      created: v.boolean(),
      removed: v.boolean(),
      fromCatalog: v.boolean(),
      added: v.number(),
      skipped: v.number(),
      replaced: v.number(),
      quantity: v.number(),
      unit: v.string(),
      materialPrice: v.number(),
      laborPrice: v.number(),
      total: v.number(),
      similar: v.array(v.object({ id: v.string(), name: v.string(), unit: v.string() })),
    })
  ),
  totalGeral: v.number(),
  proposal: v.number(),
  openDecisions: v.array(openDecisionValidator),
});
export type SubmitQuantitiesResult = Infer<typeof submitQuantitiesResultValidator>;

export const getBudgetArgs = {
  workspaceId: v.id("takeoffWorkspaces"),
  disciplines: v.optional(v.array(v.string())),
  sectionsBy: v.optional(v.union(v.literal("local"), v.literal("grupo"))),
  totalsOnly: v.optional(v.boolean()),
};

export const budgetResultValidator = v.object({
  name: v.string(),
  revision: v.number(),
  drawings: v.array(
    v.object({
      id: v.string(),
      name: v.string(),
      /** Escala de cada página, na ordem; null = página sem escala. */
      scales: v.array(v.union(v.string(), v.null())),
    })
  ),
  rooms: v.array(v.string()),
  tabs: v.array(
    v.object({
      name: v.string(),
      material: v.number(),
      labor: v.number(),
      extras: v.number(),
      totalGeral: v.number(),
      bdi: v.number(),
      proposal: v.number(),
      sections: v.array(
        v.object({
          name: v.string(),
          total: v.number(),
          rows: v.array(
            v.object({
              itemId: v.string(),
              name: v.string(),
              unit: v.string(),
              qty: v.number(),
              materialPrice: v.number(),
              laborPrice: v.number(),
              material: v.number(),
              labor: v.number(),
              total: v.number(),
            })
          ),
        })
      ),
    })
  ),
  totalGeral: v.number(),
  proposal: v.number(),
  openDecisions: v.array(openDecisionValidator),
  /** Perguntas de agentes que a pessoa já respondeu na revisão. */
  answers: v.array(v.object({ question: v.string(), answer: v.string() })),
});
export type BudgetResult = Infer<typeof budgetResultValidator>;

export const exportXlsxArgs = {
  workspaceId: v.id("takeoffWorkspaces"),
  disciplines: v.optional(v.array(v.string())),
  sectionsBy: v.optional(v.union(v.literal("local"), v.literal("grupo"))),
  prices: v.optional(v.boolean()),
};

export const exportXlsxResultValidator = v.object({
  fileName: v.string(),
  url: v.string(),
  sizeBytes: v.number(),
  expiresAt: v.number(),
  revision: v.number(),
  totalGeral: v.number(),
  proposal: v.number(),
  openDecisions: v.array(openDecisionValidator),
});
export type ExportXlsxResult = Infer<typeof exportXlsxResultValidator>;

export const workspaceMaterialValidator = v.object({
  id: v.string(),
  sku: v.optional(v.string()),
  name: v.string(),
  group: v.string(),
  unit: v.string(),
  materialPrice: v.number(),
  laborPrice: v.number(),
  priceDate: v.optional(v.number()),
  system: v.optional(v.string()),
  /** Ids de materiais unidos a este: quem ainda os cita recebe este. */
  mergedIds: v.array(v.string()),
});
export type WorkspaceMaterial = Infer<typeof workspaceMaterialValidator>;

/** O catálogo do Takeoff com os nomes que o editor dá às linhas. */
export function toWorkspaceMaterials(items: readonly TakeoffCatalogItem[]): WorkspaceMaterial[] {
  const merged = new Map<string, string[]>();
  for (const item of items) {
    if (item.mergedInto) {
      merged.set(item.mergedInto, [...(merged.get(item.mergedInto) ?? []), item.id]);
    }
  }
  return items
    .filter((item) => item.status !== "archived")
    .map((item) => ({
      id: item.id,
      sku: item.sku ?? undefined,
      name: productName(item.name, item.description, item.variant ?? undefined).name,
      group: item.group,
      unit: item.unit,
      materialPrice: item.materialPrice,
      laborPrice: item.laborPrice,
      priceDate: item.priceDate ?? undefined,
      system: item.system ?? undefined,
      mergedIds: merged.get(item.id) ?? [],
    }));
}

/** Troca o id de um material unido a outro pelo id do que ficou. */
export function followMergedMaterials(
  submission: AgentSubmission,
  catalog: readonly (CatalogMaterial & { mergedIds: string[] })[]
): AgentSubmission {
  const target = new Map(catalog.flatMap((m) => m.mergedIds.map((id) => [id, m.id] as const)));
  return {
    ...submission,
    lines: submission.lines?.map((line) => {
      const id = line.materialId?.trim();
      return id ? { ...line, materialId: target.get(id) ?? id } : line;
    }),
  };
}

type SavedWorkspace = WorkspaceIdentity & {
  revision: number;
  projectStorageId?: Id<"_storage">;
};

/** O projeto salvo, no formato atual; sem arquivo ainda, um projeto vazio. */
function readWorkspaceProject(workspace: WorkspaceIdentity, json: string | null): Project {
  const identity = {
    id: workspace.externalId,
    name: workspace.name,
    client: workspace.client,
    site: workspace.site,
    proposalNumber: workspace.proposalNumber,
    estimator: workspace.estimator,
    system: workspace.system,
  };
  if (json === null) return { ...emptyProject(), ...identity };
  try {
    // Os dados do cadastro podem ter mudado depois do último salvamento.
    return { ...migrateProject(JSON.parse(json)), ...identity };
  } catch {
    throw ruleViolation("Não foi possível ler o levantamento. Abra e salve no Takeoff Web e tente de novo.");
  }
}

/** O registro do levantamento e o projeto dele, lidos juntos. */
export async function loadWorkspaceProject(ctx: ActionCtx, id: Id<"takeoffWorkspaces">) {
  const workspace: SavedWorkspace | null = await ctx.runQuery(internal.takeoffWorkspaces.getDoc, { id });
  if (!workspace) throw notFound("Levantamento não encontrado.");
  let json: string | null = null;
  if (workspace.projectStorageId) {
    const saved = await ctx.storage.get(workspace.projectStorageId);
    if (!saved) throw notFound("O arquivo do levantamento não foi encontrado.");
    json = await saved.text();
  }
  return { workspace, project: readWorkspaceProject(workspace, json) };
}

export function serializeWorkspaceProject(project: Project): string {
  const json = JSON.stringify(project);
  if (new TextEncoder().encode(json).byteLength > MAX_TAKEOFF_PROJECT_JSON_BYTES) {
    throw ruleViolation("Arquivo do levantamento excede o limite máximo permitido.");
  }
  return json;
}

/** As abas pedidas, pelo nome que o levantamento usa; sem pedido, todas. */
export function wantedTabs(tabs: readonly BudgetTab[], asked: readonly string[] | undefined): string[] | null {
  if (!asked || asked.length === 0) return null;
  const key = (s: string) => s.trim().toLocaleLowerCase("pt-BR");
  return asked.map((name) => {
    const found = tabs.find((t) => key(t.name) === key(name));
    if (!found) {
      throw notFound(
        `O orçamento não tem a aba "${name}". Abas: ${tabs.map((t) => t.name).join(", ") || "nenhuma"}.`
      );
    }
    return found.name;
  });
}

export function toSubmitResult(
  revision: number,
  project: Project,
  lines: readonly SubmittedLineResult[],
  report: BudgetReport,
  totalsOf: (itemId: string) => { qty: number; unit: string; total: number } | null
): SubmitQuantitiesResult {
  const items = new Map(project.items.map((i) => [i.id, i]));
  return {
    revision,
    lines: lines.map((line) => {
      const item = items.get(line.itemId);
      const totals = totalsOf(line.itemId);
      return {
        ...line,
        quantity: totals?.qty ?? 0,
        unit: totals?.unit ?? "",
        materialPrice: item?.materialPrice ?? 0,
        laborPrice: item?.laborPrice ?? 0,
        total: totals?.total ?? 0,
      };
    }),
    totalGeral: report.totalGeral,
    proposal: report.proposal,
    openDecisions: report.openDecisions satisfies OpenDecision[],
  };
}

export function toBudgetResult(
  revision: number,
  project: Project,
  report: BudgetReport,
  totalsOnly: boolean
): BudgetResult {
  return {
    name: project.name,
    revision,
    drawings: project.drawings.map((d) => ({
      id: d.id,
      name: d.name,
      scales: d.pages.map((p) => p.scale?.label ?? null),
    })),
    rooms: project.locations.map((l) => l.name),
    tabs: totalsOnly
      ? report.tabs.map((tab) => ({
          ...tab,
          sections: tab.sections.map((section) => ({ ...section, rows: [] })),
        }))
      : report.tabs,
    totalGeral: report.totalGeral,
    proposal: report.proposal,
    openDecisions: report.openDecisions,
    answers: (project.agentQuestions ?? []).flatMap((q) =>
      q.answeredAt === undefined ? [] : [{ question: q.text, answer: q.answer ?? "" }]
    ),
  };
}

/** Aponta o levantamento para o novo arquivo, se ninguém salvou nesse meio-tempo. */
export async function commitSubmittedProject(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: {
    workspaceId: Id<"takeoffWorkspaces">;
    projectStorageId: Id<"_storage">;
    expectedRevision: number;
    previousProjectStorageId?: Id<"_storage">;
    itemCount: number;
  }
): Promise<number> {
  const workspace = await ctx.db.get("takeoffWorkspaces", input.workspaceId);
  if (!workspace) throw notFound("Levantamento não encontrado.");
  if (
    workspace.revision !== input.expectedRevision ||
    workspace.projectStorageId !== input.previousProjectStorageId
  ) {
    throw new ConvexError({
      code: "WORKSPACE_CONFLICT",
      message: "O levantamento mudou durante o envio. Envie as quantidades novamente.",
      currentRevision: workspace.revision,
    });
  }
  const revision = workspace.revision + 1;
  await ctx.db.patch("takeoffWorkspaces", input.workspaceId, {
    projectStorageId: input.projectStorageId,
    itemCount: input.itemCount,
    revision,
    updatedAt: Date.now(),
    updatedByUserId: user._id,
  });
  if (input.previousProjectStorageId) {
    await deleteUnreferencedWorkspaceBlob(ctx, input.previousProjectStorageId);
  }
  return revision;
}
