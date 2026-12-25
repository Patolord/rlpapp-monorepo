import { v, type Infer, type ObjectType } from "convex/values";
import { saleMaterialCents } from "@rlpapp/shared/comercial/proposalValues";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";
import { requirePermission } from "../../lib/rbac";
import { notFound, ruleViolation } from "../../lib/domainErrors";
import { createContract } from "../contracts/mutations";
import { createProject } from "../engineering/projectMutations";
import { isProjectArchived } from "../engineering/projects";
import { createDiscipline, loadActiveDisciplines } from "../fieldServices/disciplines";
import { activeUsersWithRole, notify, plural } from "../notifications/notify";
import { markTakeoffApproved } from "../procurement/approvedTakeoff";
import { getShoppingList } from "../procurement/shoppingList";
import { addApprovedBudget, type ApprovedSheet } from "../results/disciplineBudget";
import { type BudgetTakeoff, findProposal, listBaseSales, requireBudgetTakeoff } from "./proposals";

/**
 * O cliente aprovou: numa transação só, o orçamento vira obra, contrato, custo
 * orçado por disciplina, serviços de campo e lista de compras. Se algo é
 * recusado, nada é criado.
 */

export const approvalTarget = v.union(
  v.object({
    kind: v.literal("new"),
    name: v.string(),
    legacyNumber: v.number(),
    customerId: v.id("customers"),
    address: v.optional(v.string()),
  }),
  v.object({ kind: v.literal("existing"), projectId: v.id("projects") })
);

/** `none`: a venda já está num contrato da obra. */
export const approvalContract = v.union(
  v.object({ kind: v.literal("base") }),
  v.object({ kind: v.literal("addendum"), parentContractId: v.id("contracts") }),
  v.object({ kind: v.literal("none") })
);

export const approveProposalArgs = {
  takeoffId: v.id("takeoffs"),
  target: approvalTarget,
  contract: approvalContract,
  /** Só as abas que o cliente aprovou, com o valor fechado de cada uma. */
  sheets: v.array(v.object({ name: v.string(), saleCents: v.number() })),
  /** Material dentro do contrato (teto das compras); padrão: a proporção do custo. */
  materialsValueCents: v.optional(v.number()),
  contractNumber: v.optional(v.string()),
  signedAt: v.optional(v.number()),
  retentionPercent: v.optional(v.number()),
};
type ApproveProposalInput = ObjectType<typeof approveProposalArgs>;

export const approveProposalResult = v.object({
  projectId: v.id("projects"),
  projectSlug: v.string(),
  contractId: v.union(v.id("contracts"), v.null()),
  /** Disciplinas de campo criadas a partir das abas. */
  disciplinesCreated: v.number(),
  /** Itens diferentes na lista de compras da obra. */
  shoppingItems: v.number(),
});

/** Nome de disciplina de campo tem até 60 caracteres. */
const MAX_DISCIPLINE_NAME = 60;

export async function approveProposal(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: ApproveProposalInput
): Promise<Infer<typeof approveProposalResult>> {
  // Cria ou muda a obra (serviços de campo, orçamento), além do contrato.
  requirePermission(user, "obras.gestao");
  const takeoff = await requireBudgetTakeoff(ctx, input.takeoffId);
  const proposal = await findProposal(ctx, takeoff._id);
  if (proposal?.approval) throw ruleViolation("Esta proposta já foi aprovada");
  if (takeoff.status === "archived") throw ruleViolation("Este orçamento está arquivado");

  const sheets = readSheets(takeoff, input.sheets);
  const project = await resolveProject(ctx, user, takeoff, input.target);
  const contractId = await writeContract(ctx, user, { takeoff, project, sheets, input });
  const budget = await addApprovedBudget(ctx, user, {
    project,
    takeoffId: takeoff._id,
    sheets,
    isAddendum: input.contract.kind === "addendum",
  });
  const disciplineIds = await openFieldDisciplines(ctx, user, project._id, sheets);
  await markTakeoffApproved(ctx, takeoff, project._id);

  const now = Date.now();
  const fields = {
    approval: {
      approvedAt: now,
      approvedByUserId: user._id,
      projectId: project._id,
      contractId: contractId ?? undefined,
      sheets: sheets.map(({ sheet, saleCents }) => ({ name: sheet, saleCents })),
      undo: {
        createdProject: input.target.kind === "new",
        takeoffProjectId: takeoff.projectId,
        takeoffStatus: takeoff.status,
        disciplineIds,
        budgetBefore: budget.before,
        budgetAfter: budget.after,
      },
    },
    updatedAt: now,
    updatedByUserId: user._id,
  };
  let proposalId = proposal?._id;
  if (proposal) await ctx.db.patch("clientProposals", proposal._id, fields);
  else {
    proposalId = await ctx.db.insert("clientProposals", {
      takeoffId: takeoff._id,
      terms: {},
      ...fields,
    });
  }
  await logAudit(ctx, user, {
    action: "approve",
    tableName: "clientProposals",
    recordId: proposalId!,
    entityLabel: takeoff.name,
    details: `Proposta aprovada pelo cliente: obra "${project.name}"`,
  });

  const shoppingItems = (await getShoppingList(ctx, project._id)).items.length;
  await notify(
    ctx,
    await activeUsersWithRole(ctx, "compras"),
    {
      kind: "N12",
      category: "compras_estoque",
      title: `Proposta aprovada · ${project.name}`,
      body: `A lista de compras da obra tem ${plural(shoppingItems, "item", "itens")}.`,
      target: "takeoff",
      params: { takeoffId: takeoff._id, projectId: project._id },
      projectId: project._id,
    },
    { actorId: user._id }
  );
  return {
    projectId: project._id,
    projectSlug: project.slug ?? project._id,
    contractId,
    disciplinesCreated: disciplineIds.length,
    shoppingItems,
  };
}

/** Confere as abas aprovadas com o orçamento e junta o custo de cada uma. */
function readSheets(
  takeoff: BudgetTakeoff,
  approved: ApproveProposalInput["sheets"]
): ApprovedSheet[] {
  if (approved.length === 0) throw ruleViolation("Marque pelo menos uma disciplina aprovada");
  const seen = new Set<string>();
  return approved.map(({ name, saleCents }) => {
    const sheet = takeoff.budget.sheets.find((candidate) => candidate.name === name);
    if (!sheet) {
      throw notFound(`O orçamento não tem mais a aba "${name}": recarregue a página`);
    }
    if (seen.has(name)) throw ruleViolation(`A aba "${name}" está repetida`);
    seen.add(name);
    if (!Number.isSafeInteger(saleCents) || saleCents <= 0) {
      throw ruleViolation(`Informe o valor fechado de "${name}"`);
    }
    return {
      sheet: name,
      saleCents,
      materialCents: sheet.materialCents,
      laborCents: sheet.laborCents,
      otherCents: 3 * sheet.extrasEachCents,
    };
  });
}

async function resolveProject(
  ctx: MutationCtx,
  user: Doc<"users">,
  takeoff: BudgetTakeoff,
  target: Infer<typeof approvalTarget>
): Promise<Doc<"projects">> {
  let projectId: Id<"projects">;
  if (target.kind === "existing") projectId = target.projectId;
  else {
    if (takeoff.projectId) {
      throw ruleViolation("Este orçamento já está numa obra: aprove nela em vez de criar outra");
    }
    projectId = await createProject(ctx, user, {
      name: target.name,
      legacyNumber: target.legacyNumber,
      customerId: target.customerId,
      address: target.address,
      prcNumber: takeoff.budget.proposalNumber,
    });
  }
  const project = await ctx.db.get("projects", projectId);
  if (!project) throw notFound("Obra não encontrada");
  if (isProjectArchived(project)) throw ruleViolation("Esta obra está arquivada");
  if (takeoff.projectId && takeoff.projectId !== project._id) {
    throw ruleViolation("Este orçamento já está em outra obra");
  }
  return project;
}

async function writeContract(
  ctx: MutationCtx,
  user: Doc<"users">,
  args: {
    takeoff: BudgetTakeoff;
    project: Doc<"projects">;
    sheets: ApprovedSheet[];
    input: ApproveProposalInput;
  }
): Promise<Id<"contracts"> | null> {
  const { takeoff, project, sheets, input } = args;
  if (input.contract.kind === "none") return null;
  if (!project.customerId) {
    throw ruleViolation("Informe o cliente no cadastro da obra antes de criar o contrato");
  }
  if (input.contract.kind === "base" && (await listBaseSales(ctx, project._id)).length > 0) {
    throw ruleViolation(
      "A obra já tem contrato com o cliente: registre esta venda como aditivo ou use o contrato existente"
    );
  }
  const saleCents = sheets.reduce((total, sheet) => total + sheet.saleCents, 0);
  const materialsValueCents =
    input.materialsValueCents ??
    sheets.reduce(
      (total, sheet) => total + saleMaterialCents(sheet.saleCents, { ...sheet, extrasEachCents: 0 }),
      0
    );
  if (materialsValueCents > saleCents) {
    throw ruleViolation("O material não pode passar do valor do contrato");
  }
  const number = takeoff.budget.proposalNumber?.trim();
  return await createContract(ctx, user, {
    title: number ? `Proposta ${number}` : takeoff.name,
    direction: "client_sale",
    kind: input.contract.kind,
    parentContractId: input.contract.kind === "addendum" ? input.contract.parentContractId : undefined,
    projectId: project._id,
    customerId: project.customerId,
    contractNumber: input.contractNumber,
    signedAt: input.signedAt,
    retentionPercent: input.retentionPercent,
    materialsValueCents,
    laborValueCents: saleCents - materialsValueCents,
    serviceItems: sheets.map((sheet) => ({
      description: sheet.sheet,
      valueCents: sheet.saleCents,
    })),
    // Só o contrato base: o aditivo pode sair com o número da mesma proposta.
    ...(number && input.contract.kind === "base"
      ? { externalSource: "PRC", externalId: number }
      : {}),
  });
}

/** Cada aba aprovada vira um serviço de campo ligado aos materiais previstos dela. */
async function openFieldDisciplines(
  ctx: MutationCtx,
  user: Doc<"users">,
  projectId: Id<"projects">,
  sheets: ApprovedSheet[]
): Promise<Id<"projectDisciplines">[]> {
  const names = new Set(
    (await loadActiveDisciplines(ctx, projectId)).map((discipline) => discipline.name.toLowerCase())
  );
  const created: Id<"projectDisciplines">[] = [];
  for (const { sheet } of sheets) {
    const name = sheet.trim().replace(/\s+/g, " ").slice(0, MAX_DISCIPLINE_NAME).trim();
    if (!name || names.has(name.toLowerCase())) continue;
    names.add(name.toLowerCase());
    created.push(
      await createDiscipline(ctx, user, { projectId, name, budgetSheet: sheet, fieldTeam: true })
    );
  }
  return created;
}
