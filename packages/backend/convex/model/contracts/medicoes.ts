import { activeAdmins, notify } from "../notifications/notify";
import { forbidden } from "../../lib/accessErrors";
import { diffFields, logAudit } from "../../lib/audit";
import { hasPermission } from "../../lib/rbac";
import { resolveCustomerLabel } from "../engineering/projects";
import {
  assertContractEligibleForMeasurement,
  isContractEligibleForMeasurement,
} from "./rules";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { alreadyExists, notFound, ruleViolation } from "../../lib/domainErrors";
import {
  externalRefLabel,
  externalRefOf,
  readExternalRef,
  requireExternalRef,
  type ExternalRef,
  type ExternalRefInput,
} from "../kernel/externalRef";
import {
  assertCoherentBilling,
  medicaoBillingOf,
  medicaoBillingPatch,
  type MedicaoBillingInput,
} from "./medicaoBilling";

// Medições de contratos de venda ao cliente: listagens por obra, criação,
// edição em rascunho, fluxo de status (rascunho → aprovada → paga) e a visão
// consolidada de todas as obras.

function sumCents(medicoes: Doc<"medicoes">[]): {
  medidoCents: number;
  aprovadoCents: number;
  pagoCents: number;
} {
  let medidoCents = 0;
  let aprovadoCents = 0;
  let pagoCents = 0;
  for (const m of medicoes) {
    medidoCents += m.amountCents;
    if (m.status === "aprovada") aprovadoCents += m.amountCents;
    if (m.status === "paga") pagoCents += m.amountCents;
  }
  return { medidoCents, aprovadoCents, pagoCents };
}

async function getMedicoesByContract(
  ctx: QueryCtx,
  contractId: Id<"contracts">
): Promise<Doc<"medicoes">[]> {
  return await ctx.db
    .query("medicoes")
    .withIndex("by_contract", (q) => q.eq("contractId", contractId))
    .collect();
}

/** Lista contratos elegíveis para medições nesta obra, com os totais medidos. */
export async function listMeasurableContracts(
  ctx: QueryCtx,
  projectId: Id<"projects">
) {
  const contracts = await ctx.db
    .query("contracts")
    .withIndex("by_project", (q) => q.eq("projectId", projectId))
    .collect();

  const eligible = contracts.filter(isContractEligibleForMeasurement);

  return await Promise.all(
    eligible.map(async (contract) => {
      const medicoes = await getMedicoesByContract(ctx, contract._id);
      const { medidoCents, aprovadoCents, pagoCents } = sumCents(medicoes);
      return {
        _id: contract._id,
        projectId: projectId,
        title: contract.title,
        valueCents: contract.valueCents,
        notes: contract.notes ?? null,
        signedAt: contract.signedAt ?? null,
        createdAt: contract.createdAt,
        medicaoCount: medicoes.length,
        medidoCents,
        aprovadoCents,
        pagoCents,
        saldoCents: contract.valueCents - medidoCents,
      };
    })
  );
}

/** Medições da obra, da mais recente (maior sequência) para a mais antiga. */
export async function listProjectMedicoes(
  ctx: QueryCtx,
  projectId: Id<"projects">
) {
  const medicoes = await ctx.db
    .query("medicoes")
    .withIndex("by_project", (q) => q.eq("projectId", projectId))
    .collect();

  const contractTitles = new Map<Id<"contracts">, string>();
  const userNames = new Map<Id<"users">, string | null>();

  const result = await Promise.all(
    medicoes.map(async (m) => {
      if (!contractTitles.has(m.contractId)) {
        const contract = await ctx.db.get("contracts", m.contractId);
        contractTitles.set(m.contractId, contract?.title ?? "Contrato");
      }
      if (!userNames.has(m.createdBy)) {
        const user = await ctx.db.get("users", m.createdBy);
        userNames.set(m.createdBy, user?.name ?? null);
      }
      return {
        _id: m._id,
        projectId: m.projectId,
        contractId: m.contractId,
        contractTitle: contractTitles.get(m.contractId) ?? "Contrato",
        sequence: m.sequence,
        description: m.description ?? null,
        basis: m.basis,
        percent: m.percent ?? null,
        amountCents: m.amountCents,
        status: m.status,
        referenceDate: m.referenceDate,
        approvedAt: m.approvedAt ?? null,
        paidAt: m.paidAt ?? null,
        ...medicaoBillingOf(m),
        ...externalRefOf(m),
        createdByName: userNames.get(m.createdBy) ?? null,
        createdAt: m.createdAt,
      };
    })
  );

  result.sort((a, b) => b.sequence - a.sequence);
  return result;
}

export type CreateMedicaoInput = MedicaoBillingInput &
  ExternalRefInput & {
    contractId: Id<"contracts">;
    description?: string;
    basis: Doc<"medicoes">["basis"];
    percent?: number;
    amountCents?: number;
    referenceDate: number;
  };

async function findMedicaoByExternalRef(
  ctx: QueryCtx,
  ref: ExternalRef
): Promise<Doc<"medicoes"> | null> {
  return await ctx.db
    .query("medicoes")
    .withIndex("by_externalSource_and_externalId", (q) =>
      q.eq("externalSource", ref.externalSource).eq("externalId", ref.externalId)
    )
    .unique();
}

/** Uma medição por referência externa: é o que deixa uma carga rodar de novo. */
async function assertExternalRefFree(
  ctx: QueryCtx,
  ref: ExternalRef,
  excludeId?: Id<"medicoes">
): Promise<void> {
  const existing = await findMedicaoByExternalRef(ctx, ref);
  if (existing && existing._id !== excludeId) {
    throw alreadyExists(
      `Já existe uma medição com a origem ${externalRefLabel(ref)}: nº ${existing.sequence} (${existing._id})`
    );
  }
}

export async function createContractMedicao(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: CreateMedicaoInput
): Promise<Id<"medicoes">> {
  const contract = await ctx.db.get("contracts", input.contractId);
  if (!contract) throw notFound("Contrato não encontrado");
  assertContractEligibleForMeasurement(contract);
  const projectId = contract.projectId!;

  let amountCents: number;
  let percent: number | undefined;

  if (input.basis === "valor_fixo") {
    if (input.amountCents === undefined || input.amountCents <= 0) {
      throw ruleViolation("Informe o valor da medição");
    }
    amountCents = Math.round(input.amountCents);
    percent = undefined;
  } else {
    // percentual ou progresso_equipamentos: valor derivado do % do contrato.
    if (input.percent === undefined || input.percent <= 0) {
      throw ruleViolation("Informe o percentual da medição");
    }
    percent = input.percent;
    amountCents = Math.round((contract.valueCents * input.percent) / 100);
  }

  const billing = medicaoBillingPatch(input);
  assertCoherentBilling(billing);
  if (billing.receivedAt !== undefined || billing.receivedCents !== undefined) {
    throw ruleViolation(
      "A medição nova entra em rascunho: registre o recebimento depois de aprová-la"
    );
  }
  const externalRef = readExternalRef(input);
  if (externalRef) await assertExternalRefFree(ctx, externalRef);

  const existing = await getMedicoesByContract(ctx, input.contractId);
  const sequence =
    existing.reduce((max, m) => Math.max(max, m.sequence), 0) + 1;

  const medicaoId = await ctx.db.insert("medicoes", {
    projectId,
    contractId: input.contractId,
    sequence,
    description: input.description?.trim() || undefined,
    basis: input.basis,
    percent,
    amountCents,
    status: "rascunho",
    referenceDate: input.referenceDate,
    ...billing,
    ...externalRef,
    createdBy: user._id,
    createdAt: Date.now(),
  });

  await logAudit(ctx, user, {
    action: "create",
    tableName: "medicoes",
    recordId: medicaoId,
    details: `Medição nº ${sequence} do contrato "${contract.title}"`,
    source: externalRef ? externalRefLabel(externalRef) : undefined,
  });

  return medicaoId;
}

export type UpdateMedicaoInput = {
  medicaoId: Id<"medicoes">;
  description?: string;
  basis?: Doc<"medicoes">["basis"];
  percent?: number;
  amountCents?: number;
  referenceDate?: number;
};

/**
 * Edita uma medição em rascunho, recalculando o valor pelo % do contrato.
 * `source` é a origem que vai para a auditoria quando a edição vem de uma
 * carga por referência externa.
 */
export async function updateDraftMedicao(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: UpdateMedicaoInput,
  options: { source?: string } = {}
): Promise<void> {
  const medicao = await ctx.db.get("medicoes", input.medicaoId);
  if (!medicao) throw notFound("Medição não encontrada");
  if (medicao.status !== "rascunho") {
    throw ruleViolation("Apenas medições em rascunho podem ser editadas");
  }
  const contract = await ctx.db.get("contracts", medicao.contractId);
  if (!contract) throw notFound("Contrato não encontrado");

  const basis = input.basis ?? medicao.basis;
  const patch: Partial<Doc<"medicoes">> = { basis };

  if (basis === "valor_fixo") {
    const amountCents = input.amountCents ?? medicao.amountCents;
    if (amountCents <= 0) throw ruleViolation("Informe o valor da medição");
    patch.amountCents = Math.round(amountCents);
    patch.percent = undefined;
  } else {
    const percent = input.percent ?? medicao.percent;
    if (percent === undefined || percent <= 0) {
      throw ruleViolation("Informe o percentual da medição");
    }
    patch.percent = percent;
    patch.amountCents = Math.round((contract.valueCents * percent) / 100);
  }

  if (input.description !== undefined) {
    patch.description = input.description.trim() || undefined;
  }
  if (input.referenceDate !== undefined) {
    patch.referenceDate = input.referenceDate;
  }

  await ctx.db.patch("medicoes", input.medicaoId, patch);

  await logAudit(ctx, user, {
    action: "update",
    tableName: "medicoes",
    recordId: input.medicaoId,
    source: options.source,
  });
}

const BILLING_AUDIT_FIELDS = [
  "invoiceNumber",
  "invoiceIssuedAt",
  "dueDate",
  "receivedAt",
  "receivedCents",
  "retentionCents",
  "directBillingCents",
  "externalSource",
  "externalId",
] as const;

/**
 * Recebimento e status "paga" contam a mesma coisa: os totais da obra somam as
 * pagas. Por isso o recebimento só entra numa medição já aprovada, e nela é o
 * que a marca como paga, o que pede a permissão de quem aprova.
 */
function assertMayReceive(user: Doc<"users">, medicao: Doc<"medicoes">): void {
  if (medicao.status === "rascunho") {
    throw ruleViolation(
      `A medição nº ${medicao.sequence} ainda está em rascunho: aprove-a antes de registrar o recebimento`
    );
  }
  if (medicao.status === "aprovada" && !hasPermission(user, "medicoes.aprovar")) {
    throw forbidden(
      `Registrar o recebimento marca a medição nº ${medicao.sequence} como paga. Peça a quem tem a permissão de aprovar medições.`,
      "medicoes.aprovar"
    );
  }
}

/**
 * Nota fiscal, vencimento e retenção de uma medição, em qualquer status, e o
 * recebimento, que marca como paga a que estava aprovada. Também é por aqui que uma medição já lançada ganha a referência
 * externa que uma automação passa a reconhecer.
 */
export async function setMedicaoBilling(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: MedicaoBillingInput & ExternalRefInput & { medicaoId: Id<"medicoes"> }
): Promise<void> {
  const medicao = await ctx.db.get("medicoes", input.medicaoId);
  if (!medicao) throw notFound("Medição não encontrada");

  const patch: Partial<Doc<"medicoes">> = medicaoBillingPatch(input);
  assertCoherentBilling({ ...medicao, ...patch });
  const externalRef = readExternalRef(input);
  if (externalRef) {
    await assertExternalRefFree(ctx, externalRef, input.medicaoId);
    Object.assign(patch, externalRef);
  }

  const next = { ...medicao, ...patch };
  const changes = diffFields(medicao, next, [...BILLING_AUDIT_FIELDS]);
  if (changes.length === 0) return;
  // Só o que esta escrita traz de novo: repetir uma carga não é receber de novo.
  const receives =
    (next.receivedAt !== undefined && next.receivedAt !== medicao.receivedAt) ||
    (next.receivedCents !== undefined && next.receivedCents !== medicao.receivedCents);
  if (receives) assertMayReceive(user, medicao);

  await ctx.db.patch("medicoes", input.medicaoId, patch);
  await logAudit(ctx, user, {
    action: "update",
    tableName: "medicoes",
    recordId: input.medicaoId,
    details: `Medição nº ${medicao.sequence}: faturamento atualizado`,
    source: externalRef ? externalRefLabel(externalRef) : undefined,
    changes,
  });
  if (receives && medicao.status === "aprovada") {
    await changeMedicaoStatus(ctx, user, { medicaoId: medicao._id, status: "paga" });
  }
}

/**
 * Cria a medição desta referência externa ou atualiza a que já existe.
 * Enquanto ela está em rascunho, valor e data são regravados; depois de
 * aprovada só o faturamento muda, e um valor diferente é recusado (para
 * corrigir o valor, volte a medição para rascunho).
 */
export async function upsertMedicao(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: CreateMedicaoInput
): Promise<{ medicaoId: Id<"medicoes">; created: boolean }> {
  const ref = requireExternalRef(input);
  const existing = await findMedicaoByExternalRef(ctx, ref);
  if (!existing) {
    return {
      medicaoId: await createContractMedicao(ctx, user, input),
      created: true,
    };
  }
  if (existing.contractId !== input.contractId) {
    throw ruleViolation(
      `A medição ${externalRefLabel(ref)} já está lançada em outro contrato (${existing.contractId})`
    );
  }

  if (existing.status === "rascunho") {
    await updateDraftMedicao(
      ctx,
      user,
      {
        medicaoId: existing._id,
        description: input.description,
        basis: input.basis,
        percent: input.percent,
        amountCents: input.amountCents,
        referenceDate: input.referenceDate,
      },
      { source: externalRefLabel(ref) }
    );
  } else {
    const contract = await ctx.db.get("contracts", existing.contractId);
    if (!contract) throw notFound("Contrato não encontrado");
    const amountCents =
      input.basis === "valor_fixo"
        ? Math.round(input.amountCents ?? 0)
        : Math.round((contract.valueCents * (input.percent ?? 0)) / 100);
    if (amountCents !== existing.amountCents) {
      throw ruleViolation(
        `A medição nº ${existing.sequence} já está ${existing.status} com outro valor; volte-a para rascunho para corrigir`
      );
    }
  }

  await setMedicaoBilling(ctx, user, { ...input, medicaoId: existing._id });
  return { medicaoId: existing._id, created: false };
}

const STATUS_ORDER: Record<Doc<"medicoes">["status"], number> = {
  rascunho: 0,
  aprovada: 1,
  paga: 2,
};

/**
 * Muda o status de uma medição, um passo por vez (avançar ou corrigir),
 * mantendo as datas de aprovação e pagamento coerentes.
 */
export async function changeMedicaoStatus(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: { medicaoId: Id<"medicoes">; status: Doc<"medicoes">["status"] }
): Promise<void> {
  const medicao = await ctx.db.get("medicoes", input.medicaoId);
  if (!medicao) throw notFound("Medição não encontrada");
  if (medicao.status === input.status) return;

  const from = STATUS_ORDER[medicao.status];
  const to = STATUS_ORDER[input.status];
  // Permite avançar/retroceder apenas um passo por vez (correções incluídas).
  if (Math.abs(to - from) !== 1) {
    throw ruleViolation(
      `Transição inválida: ${medicao.status} → ${input.status}`
    );
  }

  const now = Date.now();
  const patch: Partial<Doc<"medicoes">> = { status: input.status };
  if (input.status === "aprovada" && to > from) patch.approvedAt = now;
  if (input.status === "paga") patch.paidAt = now;
  if (input.status === "rascunho") patch.approvedAt = undefined;
  if (input.status === "aprovada" && to < from) {
    // Desfazer o pagamento desfaz também o recebimento que o registrou.
    patch.paidAt = undefined;
    patch.receivedAt = undefined;
    patch.receivedCents = undefined;
  }

  await ctx.db.patch("medicoes", input.medicaoId, patch);

  await logAudit(ctx, user, {
    action: "status_change",
    tableName: "medicoes",
    recordId: input.medicaoId,
    details: `Medição nº ${medicao.sequence}: ${medicao.status} → ${input.status}`,
    changes: diffFields(medicao, { ...medicao, ...patch }, [
      "status",
      "receivedAt",
      "receivedCents",
    ]),
  });

  // N16: só no sino da diretoria, sem push.
  if (to > from && (input.status === "aprovada" || input.status === "paga")) {
    const project = await ctx.db.get("projects", medicao.projectId);
    const projectName = project?.name ?? "obra";
    const verb = input.status === "aprovada" ? "aprovada" : "marcada como paga";
    await notify(
      ctx,
      await activeAdmins(ctx),
      {
        kind: "N16",
        category: "medicoes",
        title: `Medição ${verb}`,
        body: `Medição ${medicao.sequence} da obra ${projectName} ${verb} por ${user.name}.`,
        target: "medicao",
        params: { medicaoId: input.medicaoId, projectId: medicao.projectId },
        projectId: medicao.projectId,
        push: false,
      },
      { actorId: user._id }
    );
  }
}

/** Totais de contratos e medições por obra (visão global). */
export async function getMedicoesOverview(ctx: QueryCtx) {
  const projects = await ctx.db.query("projects").order("desc").collect();
  const customerLabelCache = new Map<string, string | null>();

  return await Promise.all(
    projects.map(async (project) => {
      const contracts = await ctx.db
        .query("contracts")
        .withIndex("by_project", (q) => q.eq("projectId", project._id))
        .collect();
      const eligible = contracts.filter(isContractEligibleForMeasurement);
      const medicoes = await ctx.db
        .query("medicoes")
        .withIndex("by_project", (q) => q.eq("projectId", project._id))
        .collect();

      const contractTotalCents = eligible.reduce(
        (sum, c) => sum + c.valueCents,
        0
      );
      const { medidoCents, aprovadoCents, pagoCents } = sumCents(medicoes);

      return {
        projectId: project._id,
        projectName: project.name,
        projectSlug: project.slug ?? project._id,
        legacyNumber: project.legacyNumber ?? null,
        client: await resolveCustomerLabel(ctx, project, customerLabelCache),
        status: project.status ?? null,
        contractCount: eligible.length,
        contractTotalCents,
        medidoCents,
        aprovadoCents,
        pagoCents,
        saldoCents: contractTotalCents - medidoCents,
      };
    })
  );
}

/** Itens planejados da obra instalados (status "operational"), em % com uma casa. */
export async function getProjectInstallProgress(
  ctx: QueryCtx,
  projectId: Id<"projects">
) {
  const items = await ctx.db
    .query("projectEquipment")
    .withIndex("by_project", (q) => q.eq("projectId", projectId))
    .collect();
  const installedItems = items.filter((i) => i.status === "operational").length;
  const percent =
    items.length > 0 ? Math.round((installedItems / items.length) * 1000) / 10 : 0;
  return { totalItems: items.length, installedItems, percent };
}
