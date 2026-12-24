import type { Doc } from "../../_generated/dataModel";
import { derivedTable } from "../../lib/derivedTable";
import { missingPriceEventData } from "./pricing";

type ReviewStatus = NonNullable<Doc<"priceEvents">["reviewStatus"]>;

/** Preço marcado como revisado ainda na fila porque falta dado: não foi revisado. */
function reviewStatusOf(event: Doc<"priceEvents">): ReviewStatus {
  if (!event.reviewStatus) return event.needsReview ? "unreviewed" : "reviewed";
  const incomplete = event.needsReview && missingPriceEventData(event).length > 0;
  return event.reviewStatus === "reviewed" && incomplete ? "unreviewed" : event.reviewStatus;
}

/** O fato é `reviewStatus`; a fila de Compras (`needsReview`) é quem ainda não foi revisado. */
export const priceEventRecords = derivedTable<"priceEvents", "needsReview">("priceEvents", {
  factsOf: (stored) => ({ reviewStatus: reviewStatusOf(stored) }),
  derive: ({ reviewStatus }) => ({ needsReview: (reviewStatus ?? "unreviewed") === "unreviewed" }),
});
