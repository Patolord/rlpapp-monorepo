import type { api } from "@rlpapp/backend/convex/_generated/api";
import {
  formatAnswer,
  formatServiceOrderNumber,
  SERVICE_ORDER_OUTCOME_LABELS,
  SERVICE_ORDER_TYPE_LABELS,
} from "@rlpapp/shared/manutencao/serviceOrders";
import { visitTitle } from "@rlpapp/shared/manutencao/sites";
import type { FunctionReturnType } from "convex/server";

import { dateTimeLabel, durationLabel, hourLabel } from "@/lib/service-order-agenda";

export type ServiceOrderDetail = NonNullable<FunctionReturnType<typeof api.serviceOrders.get>>;

/** O relatório da visita em texto, para o técnico mandar ao cliente pelo WhatsApp. */
export function orderReportText(order: ServiceOrderDetail): string {
  const { checkIn, checkOut, form } = order;
  const answers = new Map(order.answers.map((answer) => [answer.questionId, answer]));
  const head = [
    `*${formatServiceOrderNumber(order.number)} · ${SERVICE_ORDER_TYPE_LABELS[order.type]}*`,
    visitTitle(order),
    order.address,
    checkIn && checkOut
      ? `${dateTimeLabel(checkIn.at)} às ${hourLabel(checkOut.at)} (${durationLabel(checkOut.at - checkIn.at)})`
      : null,
    order.technicianName ? `Técnico: ${order.technicianName}` : null,
  ];
  const equipment = order.equipmentChecks.flatMap((check) => {
    const refused = check.results.filter((item) => item.result === "no").map((item) => item.label);
    const notes = [refused.length > 0 ? `não feito: ${refused.join(", ")}` : null, check.note].filter(Boolean);
    const place = check.environment ? `${check.equipmentLabel} (${check.environment})` : check.equipmentLabel;
    return `- ${place}${notes.length > 0 ? `: ${notes.join(". ")}` : ""}`;
  });
  const questions = (form?.questions ?? [])
    .filter((question) => question.kind !== "photo" && answers.has(question.id))
    .map((question) => `- ${question.label}: ${formatAnswer(question, answers.get(question.id))}`);
  const problems = order.problems.map(
    ({ equipment: machine, description }) => `- ${machine ? `${machine}: ` : ""}${description}`
  );
  const outcome = order.outcome ? `Situação: ${SERVICE_ORDER_OUTCOME_LABELS[order.outcome]}` : null;
  const pending = order.pendingOpen && order.pendingNote ? `Pendência: ${order.pendingNote}` : null;
  const signed = order.customerSignature?.name ? `Assinado por ${order.customerSignature.name}` : null;

  return [
    head,
    equipment.length > 0 ? ["*Equipamentos conferidos*", ...equipment] : [],
    form && questions.length > 0 ? [`*${form.name}*`, ...questions] : [],
    order.report ? ["*Relatório*", order.report] : [],
    problems.length > 0 ? ["*Problemas encontrados*", ...problems] : [],
    [outcome, pending, signed],
  ]
    .map((block) => block.filter(Boolean).join("\n"))
    .filter(Boolean)
    .join("\n\n");
}
