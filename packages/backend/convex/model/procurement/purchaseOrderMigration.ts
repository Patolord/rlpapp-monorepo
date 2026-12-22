import { v, type Infer } from "convex/values";
import { ConvexError } from "convex/values";
import { errorMessage } from "@rlpapp/shared/errors";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";
import { notFound } from "../../lib/domainErrors";
import { MAX_PROPOSAL_LINES } from "./quoteProposalRules";
import {
  previewPurchaseOrderUpsert,
  upsertPurchaseOrder,
  type PurchaseOrderInput,
} from "./purchaseOrders";

/**
 * Migração de uso único: antes da tabela de OCs, as OCs de uma obra (a 1779)
 * foram gravadas como propostas de fornecedor (`quoteProposals`), cada uma com
 * um preço "vb" não revisado e com NF, entrega e autorização só no texto das
 * observações. Esta migração lê essas propostas e lança cada uma como OC
 * (`purchaseOrders`, upsert por número + obra, então pode rodar de novo).
 *
 * Por padrão só simula (`dryRun`). Com `deleteSource`, depois de lançar a OC
 * apaga a proposta e o preço "vb" dela, que não são cotação e poluem o
 * histórico de preços e a fila de revisão.
 */

/** Referência, origem e observações lidas da proposta (as da OC vão até 4.000). */
const MAX_PARSED_TEXT = 4600;
/** Propostas lidas por chamada da migração. */
const MIGRATION_PAGE_SIZE = 100;
const OC_NUMBER_RE = /\b(\d{2})\.(\d{5})\s*-?\s*CO\b/i;
const DATE_RE = String.raw`(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})`;
const INVOICE_RE = /\bN\.?\s*F\.?(?:-?e)?\s*(?:n[º°o.]?\s*)?[:#-]?\s*(\d[\d./-]*\d|\d)/i;
// `\p{L}` (com a flag u) em vez de `\w`, que não casa "ã" nem "ç":
// "Emissão", "Previsão", "Autorização".
// Entrega feita, não a prevista: "Previsão de entrega em" fica em EXPECTED_RE.
// "Recebido" sozinho não conta (o boleto também é recebido): só "material recebido".
const DELIVERED_RE = new RegExp(
  String.raw`(?:\bentregues?|\bentrega\s+(?:realizada|feita)|\bmaterial\s+recebido)\s*(?:em|:|-)?\s*${DATE_RE}`,
  "iu"
);
const ISSUED_RE = new RegExp(String.raw`emiss\p{L}{0,8}\s*(?:em|:|-)?\s*${DATE_RE}`, "iu");
const EXPECTED_RE = new RegExp(
  String.raw`previs\p{L}{0,8}(?:\s+de\s+entrega)?\s*(?:em|:|-|para)?\s*${DATE_RE}`,
  "iu"
);
const AUTHORIZED_RE = new RegExp(
  String.raw`autoriza\p{L}{0,8}\s*(?:em|:|-)?\s*${DATE_RE}(?:\s*(?:por|-|,)\s*([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ ]{1,60}))?`,
  "iu"
);
const AUTHORIZED_BY_RE = /autoriza\p{L}{0,8}\s+por\s*:?\s*([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ ]{1,60})/iu;

/** dd/mm/aaaa → meio-dia em Brasília (ms UTC); null se não for uma data. */
function parseBrDate(day: string, month: string, year: string): number | null {
  const y = year.length === 2 ? 2000 + Number(year) : Number(year);
  const m = Number(month);
  const d = Number(day);
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const at = Date.UTC(y, m - 1, d, 15);
  return new Date(at).getUTCDate() === d ? at : null;
}

function dateFrom(match: RegExpMatchArray | null): number | undefined {
  if (!match) return undefined;
  return parseBrDate(match[1]!, match[2]!, match[3]!) ?? undefined;
}

/** O que dá para ler das observações de uma proposta que era OC. */
export function parseLegacyOrderNotes(text: string): {
  number?: string;
  issuedAt?: number;
  invoiceNumber?: string;
  deliveredAt?: number;
  expectedDeliveryAt?: number;
  authorizedAt?: number;
  authorizedBy?: string;
} {
  const number = text.match(OC_NUMBER_RE);
  const authorized = text.match(AUTHORIZED_RE);
  const authorizedBy = (authorized?.[4] ?? text.match(AUTHORIZED_BY_RE)?.[1])
    ?.trim()
    .replace(/[ .]+$/, "");
  return {
    number: number ? `${number[1]}.${number[2]}CO` : undefined,
    issuedAt: dateFrom(text.match(ISSUED_RE)),
    invoiceNumber: text.match(INVOICE_RE)?.[1],
    deliveredAt: dateFrom(text.match(DELIVERED_RE)),
    expectedDeliveryAt: dateFrom(text.match(EXPECTED_RE)),
    authorizedAt: dateFrom(authorized),
    authorizedBy: authorizedBy || undefined,
  };
}

export const migrationItemValidator = v.object({
  proposalId: v.id("quoteProposals"),
  number: v.union(v.string(), v.null()),
  amountCents: v.union(v.number(), v.null()),
  invoiceNumber: v.union(v.string(), v.null()),
  authorizedAt: v.union(v.number(), v.null()),
  deliveredAt: v.union(v.number(), v.null()),
  outcome: v.union(
    v.literal("would_create"),
    v.literal("would_update"),
    v.literal("created"),
    v.literal("updated"),
    v.literal("unchanged"),
    v.literal("skipped"),
    v.literal("error")
  ),
  purchaseOrderId: v.union(v.id("purchaseOrders"), v.null()),
  message: v.union(v.string(), v.null()),
  warnings: v.array(v.string()),
  sourceDeleted: v.boolean(),
});
type MigrationItem = Infer<typeof migrationItemValidator>;

async function proposalLines(
  ctx: MutationCtx,
  proposalId: Id<"quoteProposals">
): Promise<Doc<"priceEvents">[]> {
  return await ctx.db
    .query("priceEvents")
    .withIndex("by_quote_proposal", (q) => q.eq("quoteProposalId", proposalId))
    .take(MAX_PROPOSAL_LINES + 1);
}

function orderFromProposal(
  proposal: Doc<"quoteProposals">,
  lines: Doc<"priceEvents">[],
  projectId: Id<"projects">
): { input: PurchaseOrderInput & { number: string }; parsed: ReturnType<typeof parseLegacyOrderNotes> } | { skip: string } {
  // A migração decide e apaga pela proposta inteira: com preços além dos que
  // lê, ou observações longas demais para a OC, fica para conferir à mão.
  if (lines.length > MAX_PROPOSAL_LINES) {
    return { skip: `Proposta com mais de ${MAX_PROPOSAL_LINES} preços: confira à mão` };
  }
  const text = [proposal.reference, proposal.externalId, proposal.notes]
    .filter(Boolean)
    .join("\n");
  if (text.length > MAX_PARSED_TEXT) {
    return { skip: "Observações longas demais para uma OC (até 4.000 caracteres): confira à mão" };
  }
  const parsed = parseLegacyOrderNotes(text);
  if (!parsed.number) return { skip: "Número de OC não encontrado na referência nem nas observações" };
  // Só o formato antigo, em que a OC entrava como proposta com um preço "vb"
  // pelo total, vira OC. Uma proposta com preços de material ligada a uma OC
  // alimenta o histórico de preços e fica como está.
  if (!isLegacyPlaceholder(lines)) {
    return { skip: "Proposta com preços de material: fica como proposta (só a linha vb vira OC)" };
  }
  const amountCents = Math.round(
    lines.reduce((total, line) => total + line.unitPriceCents * (line.quantity ?? 1), 0)
  );
  if (amountCents <= 0) return { skip: "Proposta sem valor" };
  return {
    parsed,
    input: {
      number: parsed.number,
      projectId,
      supplierId: proposal.supplierId,
      supplierNameRaw: proposal.supplierId ? undefined : proposal.supplierNameRaw,
      amountCents,
      issuedAt: parsed.issuedAt ?? proposal.receivedAt,
      authorizedAt: parsed.authorizedAt,
      authorizedBy: parsed.authorizedBy,
      expectedDeliveryAt: parsed.expectedDeliveryAt,
      deliveredAt: parsed.deliveredAt,
      invoiceNumber: parsed.invoiceNumber,
      pdfSharePointUrl: undefined,
      notes: proposal.notes,
      externalSource: "CO",
      externalId: parsed.number,
    },
  };
}

/** A proposta é o lançamento antigo de uma OC: só preços "vb", sem material. */
function isLegacyPlaceholder(lines: Doc<"priceEvents">[]): boolean {
  return (
    lines.length > 0 &&
    lines.every(
      (line) => !line.materialId && (line.rawDescription ?? "").trim().toLowerCase() === "vb"
    )
  );
}

async function deleteProposal(
  ctx: MutationCtx,
  user: Doc<"users">,
  proposal: Doc<"quoteProposals">,
  lines: Doc<"priceEvents">[],
  purchaseOrderNumber: string
): Promise<void> {
  for (const line of lines) await ctx.db.delete("priceEvents", line._id);
  await ctx.db.delete("quoteProposals", proposal._id);
  await logAudit(ctx, user, {
    action: "delete",
    tableName: "quoteProposals",
    recordId: proposal._id,
    details: `Migrada para a OC ${purchaseOrderNumber} (purchaseOrders)`,
    snapshotBefore: { proposal, lines },
  });
}

export async function migrateQuoteProposalsToPurchaseOrders(
  ctx: MutationCtx,
  user: Doc<"users">,
  args: { legacyNumber: number; dryRun: boolean; deleteSource: boolean; cursor: string | null }
): Promise<{
  projectId: Id<"projects">;
  items: MigrationItem[];
  continueCursor: string;
  isDone: boolean;
}> {
  const project = (
    await ctx.db
      .query("projects")
      .withIndex("by_legacy_number", (q) => q.eq("legacyNumber", args.legacyNumber))
      .take(1)
  )[0];
  if (!project) throw notFound(`Obra ${args.legacyNumber} não encontrada`);

  // Em páginas: as propostas puladas (sem OC, com preço de material) ficam no
  // lugar, então a próxima chamada segue do cursor, não do começo.
  const page = await ctx.db
    .query("quoteProposals")
    .withIndex("by_projectId_and_receivedAt", (q) => q.eq("projectId", project._id))
    .paginate({ numItems: MIGRATION_PAGE_SIZE, cursor: args.cursor });
  const items: MigrationItem[] = [];
  for (const proposal of page.page) {
    const lines = await proposalLines(ctx, proposal._id);
    const built = orderFromProposal(proposal, lines, project._id);
    const base = {
      proposalId: proposal._id,
      number: null,
      amountCents: null,
      invoiceNumber: null,
      authorizedAt: null,
      deliveredAt: null,
      purchaseOrderId: null,
      message: null,
      warnings: [],
      sourceDeleted: false,
    };
    if ("skip" in built) {
      items.push({ ...base, outcome: "skipped", message: built.skip });
      continue;
    }
    const described = {
      ...base,
      number: built.input.number,
      amountCents: built.input.amountCents ?? null,
      invoiceNumber: built.parsed.invoiceNumber ?? null,
      authorizedAt: built.parsed.authorizedAt ?? null,
      deliveredAt: built.parsed.deliveredAt ?? null,
    };
    try {
      if (args.dryRun) {
        const preview = await previewPurchaseOrderUpsert(ctx, built.input);
        items.push({
          ...described,
          outcome: preview.exists ? "would_update" : "would_create",
          warnings: preview.warnings,
        });
        continue;
      }
      const result = await upsertPurchaseOrder(ctx, user, built.input);
      if (args.deleteSource) {
        await deleteProposal(ctx, user, proposal, lines, built.input.number);
      }
      items.push({
        ...described,
        outcome: result.created ? "created" : result.changed ? "updated" : "unchanged",
        purchaseOrderId: result.purchaseOrderId,
        warnings: result.warnings,
        sourceDeleted: args.deleteSource,
      });
    } catch (error) {
      // Recusa de regra (data fora do intervalo, ano do número...): fica no
      // relatório para corrigir à mão. A validação vem antes de gravar.
      if (!(error instanceof ConvexError)) throw error;
      items.push({
        ...described,
        outcome: "error",
        message: errorMessage(error, "Erro ao migrar a proposta"),
      });
    }
  }
  return {
    projectId: project._id,
    items,
    continueCursor: page.continueCursor,
    isDone: page.isDone,
  };
}
