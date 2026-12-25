import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import type { api } from "@rlpapp/backend/convex/_generated/api";
import { distributeCents, saleMaterialCents, type SheetCost } from "@rlpapp/shared/comercial/proposalValues";
import type { FunctionArgs } from "convex/server";

import { civilDateFromInput } from "@/lib/civil-date";
import { centsToAmountInput, parseAmountInput } from "@/lib/compras/purchase-order-form";

/**
 * Formulário de "Cliente aprovou": o que a pessoa vê e corrige antes de o
 * orçamento virar obra. Tudo já vem preenchido com o que o orçamento diz.
 */

export type ApprovalSheet = SheetCost & { name: string; proposalCents: number };

export type ApprovalForm = {
  target: "new" | "existing";
  name: string;
  legacyNumber: string;
  customerId: string;
  address: string;
  projectId: Id<"projects"> | null;
  /** Por aba: se o cliente aprovou e o valor fechado, como digitado. */
  sheets: Record<string, { approved: boolean; sale: string }>;
  /** Vazio: a proporção do custo. */
  materials: string;
  contractNumber: string;
  signedAt: string;
  retention: string;
  /** Contrato base que recebe o aditivo; vazio quando a venda já está na obra. */
  parentContractId: string;
};

export function initialApprovalForm(input: {
  sheets: readonly ApprovalSheet[];
  projectId: Id<"projects"> | null;
  name: string;
  legacyNumber: number;
  customerId: string | null;
}): ApprovalForm {
  return {
    target: input.projectId ? "existing" : "new",
    name: input.name,
    legacyNumber: String(input.legacyNumber),
    customerId: input.customerId ?? "",
    address: "",
    projectId: input.projectId,
    sheets: Object.fromEntries(
      input.sheets.map((sheet) => [
        sheet.name,
        { approved: sheet.proposalCents > 0, sale: centsToAmountInput(sheet.proposalCents) },
      ])
    ),
    materials: "",
    contractNumber: "",
    signedAt: "",
    retention: "",
    parentContractId: "",
  };
}

export type ApprovalTotals = {
  approvedCount: number;
  /** null quando algum valor não dá para ler. */
  saleCents: number | null;
  materialsCents: number | null;
};

/** O que o contrato vai ter, para mostrar enquanto a pessoa digita. */
export function approvalTotals(
  form: ApprovalForm,
  sheets: readonly ApprovalSheet[]
): ApprovalTotals {
  const approved = sheets.filter((sheet) => form.sheets[sheet.name]?.approved);
  let saleCents: number | null = 0;
  let materialsCents: number | null = 0;
  for (const sheet of approved) {
    const sale = parseAmountInput(form.sheets[sheet.name]!.sale);
    if (sale === null || saleCents === null || materialsCents === null) {
      saleCents = materialsCents = null;
      break;
    }
    saleCents += sale;
    materialsCents += saleMaterialCents(sale, sheet);
  }
  if (form.materials.trim()) materialsCents = parseAmountInput(form.materials);
  return { approvedCount: approved.length, saleCents, materialsCents };
}

/** Divide o valor fechado entre as abas aprovadas, na proporção do orçamento. */
export function applyClosedValue(
  form: ApprovalForm,
  sheets: readonly ApprovalSheet[],
  totalCents: number
): ApprovalForm {
  const approved = sheets.filter((sheet) => form.sheets[sheet.name]?.approved);
  const values = distributeCents(
    totalCents,
    approved.map((sheet) => sheet.proposalCents)
  );
  const next = { ...form.sheets };
  approved.forEach((sheet, index) => {
    next[sheet.name] = { approved: true, sale: centsToAmountInput(values[index]!) };
  });
  return { ...form, sheets: next };
}

type ApproveArgs = FunctionArgs<typeof api.clientProposals.approve>;
export type ParsedApproval = { ok: true; args: ApproveArgs } | { ok: false; error: string };

export function parseApprovalForm(
  form: ApprovalForm,
  sheets: readonly ApprovalSheet[],
  context: { takeoffId: Id<"takeoffs">; hasBaseContract: boolean }
): ParsedApproval {
  const fail = (error: string): ParsedApproval => ({ ok: false, error });

  let target: ApproveArgs["target"];
  if (form.target === "existing") {
    if (!form.projectId) return fail("Escolha a obra");
    target = { kind: "existing", projectId: form.projectId };
  } else {
    const legacyNumber = Number(form.legacyNumber);
    if (!form.name.trim()) return fail("Informe o nome da obra");
    if (!Number.isSafeInteger(legacyNumber) || legacyNumber <= 0) {
      return fail("Informe o número da obra");
    }
    if (!form.customerId) return fail("Escolha o cliente");
    target = {
      kind: "new",
      name: form.name.trim(),
      legacyNumber,
      customerId: form.customerId as Id<"customers">,
      address: form.address.trim() || undefined,
    };
  }

  const approved: ApproveArgs["sheets"] = [];
  for (const { name } of sheets) {
    const line = form.sheets[name];
    if (!line?.approved) continue;
    const saleCents = parseAmountInput(line.sale);
    if (!saleCents) return fail(`Informe o valor fechado de "${name}"`);
    approved.push({ name, saleCents });
  }
  if (approved.length === 0) return fail("Marque o que o cliente aprovou");

  let contract: ApproveArgs["contract"] = { kind: "base" };
  if (form.target === "existing" && context.hasBaseContract) {
    contract = form.parentContractId
      ? { kind: "addendum", parentContractId: form.parentContractId as Id<"contracts"> }
      : { kind: "none" };
  }
  const args: ApproveArgs = { takeoffId: context.takeoffId, target, contract, sheets: approved };
  if (contract.kind === "none") return { ok: true, args };

  if (form.materials.trim()) {
    const materials = parseAmountInput(form.materials);
    if (materials === null) return fail("Material no formato 1.234,56");
    if (materials > approved.reduce((total, sheet) => total + sheet.saleCents, 0)) {
      return fail("O material não pode passar do valor do contrato");
    }
    args.materialsValueCents = materials;
  }
  if (form.retention.trim()) {
    const retention = Number(form.retention.trim().replace("%", "").replace(",", "."));
    if (!Number.isFinite(retention) || retention < 0 || retention > 100) {
      return fail("Retenção entre 0 e 100%");
    }
    args.retentionPercent = retention;
  }
  args.contractNumber = form.contractNumber.trim() || undefined;
  args.signedAt = (form.signedAt && civilDateFromInput(form.signedAt)) || undefined;
  return { ok: true, args };
}
