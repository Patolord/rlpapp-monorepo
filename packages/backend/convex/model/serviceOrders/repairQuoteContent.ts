import { v, type Infer, type ObjectType } from "convex/values";
import type { Doc } from "../../_generated/dataModel";
import { ruleViolation } from "../../lib/domainErrors";
import type {
  repairQuoteContent,
  repairQuoteCosts,
  repairQuoteItem,
} from "../../schema/serviceOrders";
import { cleanBlock, cleanLine } from "./input";

// O texto, o preço e as condições do orçamento de reparo: o que o escritório
// digita, conferido, e o que o cliente pode ler.

const MAX_ITEMS = 60;
/** Teto por valor (R$ 10 milhões): acima disso é erro de digitação. */
const MAX_CENTS = 1_000_000_000;

type ContentInput = ObjectType<typeof repairQuoteContent>;
type Item = Infer<typeof repairQuoteItem>;

const text = v.union(v.string(), v.null());

/** O que o cliente lê, no link e na prévia. O custo previsto não entra aqui. */
export const shownContentValidator = v.object({
  reference: text,
  equipment: text,
  service: text,
  pricing: v.union(v.literal("closed"), v.literal("items")),
  closedCents: v.union(v.number(), v.null()),
  payment: text,
  leadTime: text,
  warranty: text,
  clientProvides: text,
  terms: text,
});

export function shownContent(quote: Doc<"repairQuotes">): Infer<typeof shownContentValidator> {
  return {
    reference: quote.reference ?? null,
    equipment: quote.equipment ?? null,
    service: quote.service ?? null,
    pricing: quote.pricing ?? "items",
    closedCents: quote.closedCents ?? null,
    payment: quote.payment ?? null,
    leadTime: quote.leadTime ?? null,
    warranty: quote.warranty ?? null,
    clientProvides: quote.clientProvides ?? null,
    terms: quote.terms ?? null,
  };
}

const isPrice = (cents: number) => Number.isInteger(cents) && cents >= 0 && cents <= MAX_CENTS;

export function cleanItems(items: Item[]): Item[] {
  if (items.length > MAX_ITEMS) throw ruleViolation(`Use até ${MAX_ITEMS} itens`);
  return items.map((item) => {
    const description = cleanLine(item.description, 200, "Item");
    if (!description) throw ruleViolation("Descreva todos os itens");
    if (!(item.quantity > 0 && item.quantity <= 100_000)) {
      throw ruleViolation(`Quantidade inválida em "${description}"`);
    }
    const { unitCents, kind } = item;
    if (unitCents !== null && !isPrice(unitCents)) {
      throw ruleViolation(`Preço inválido em "${description}"`);
    }
    return {
      description,
      quantity: item.quantity,
      unit: cleanLine(item.unit, 12, "Unidade") || "un",
      unitCents,
      kind,
    };
  });
}

export function cleanContent(input: ContentInput): ContentInput {
  const { closedCents } = input;
  if (closedCents !== undefined && !isPrice(closedCents)) throw ruleViolation("Preço inválido");
  return {
    reference: cleanLine(input.reference, 40, "Número da proposta") || undefined,
    equipment: cleanLine(input.equipment, 200, "Equipamento") || undefined,
    service: cleanBlock(input.service, 8000, "O que vamos fazer") || undefined,
    pricing: input.pricing,
    closedCents: input.pricing === "closed" ? closedCents : undefined,
    payment: cleanBlock(input.payment, 1000, "Pagamento") || undefined,
    leadTime: cleanLine(input.leadTime, 200, "Prazo") || undefined,
    warranty: cleanBlock(input.warranty, 1000, "Garantia") || undefined,
    clientProvides: cleanBlock(input.clientProvides, 2000, "Por conta do cliente") || undefined,
    terms: cleanBlock(input.terms, 4000, "Outras condições") || undefined,
  };
}

export function cleanCosts(
  costs: Infer<typeof repairQuoteCosts> | undefined
): Infer<typeof repairQuoteCosts> | undefined {
  if (costs && !Object.values(costs).every(isPrice)) throw ruleViolation("Custo inválido");
  return costs;
}

/** De volta ao preparo: a aprovação interna cai e o link que saiu para de abrir. */
export const BACK_TO_DRAFT = {
  token: undefined,
  submitted: undefined,
  cleared: undefined,
  validUntil: undefined,
  sent: undefined,
};
