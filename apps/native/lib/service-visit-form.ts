import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import type { api } from "@rlpapp/backend/convex/_generated/api";
import type { PmocActivity } from "@rlpapp/shared/manutencao/pmoc";
import {
  missingAnswers,
  type FormAnswer,
  type ServiceOrderType,
} from "@rlpapp/shared/manutencao/serviceOrders";
import type { FunctionArgs, FunctionReturnType } from "convex/server";

import {
  visitPhotos,
  type ServiceVisit,
  type VisitEquipmentCheck,
  type VisitForm,
  type VisitPhoto,
  type VisitPoint,
} from "@/lib/service-visits";

// Regras do preenchimento da visita no aparelho: que formulário abre, o que
// falta responder e o que vai para o servidor.

type CatalogForm = FunctionReturnType<typeof api.serviceOrdersField.catalog>["forms"][number];

/** Mesmo limite do servidor. */
export const MAX_VISIT_PHOTOS = 60;

/** O formulário da OS; sem um definido, o padrão do tipo. PMOC usa o plano. */
export function formForOrder(
  forms: readonly CatalogForm[],
  type: ServiceOrderType,
  formId: Id<"serviceOrderForms"> | undefined
): VisitForm | undefined {
  const form = formId
    ? forms.find((item) => item._id === formId)
    : type === "pmoc"
      ? undefined
      : forms.find((item) => item.defaultForTypes.includes(type));
  return form ? { _id: form._id, name: form.name, questions: form.questions } : undefined;
}

const photoKeys = (photos: readonly VisitPhoto[] | undefined): string[] =>
  (photos ?? []).map((photo) => photo.file);

export function answeredCount(check: VisitEquipmentCheck | undefined, activities: readonly PmocActivity[]): number {
  return check ? activities.filter((activity) => check.results[activity.id]).length : 0;
}

export type VisitProblems = {
  questions: Record<string, string>;
  report?: string;
  equipment?: string;
  outcome?: string;
  pendingNote?: string;
  photos?: string;
};

/** O que impede o check-out, com a mensagem no campo certo. */
export function visitProblems(visit: ServiceVisit): VisitProblems {
  const problems: VisitProblems = { questions: {} };
  if (visit.form) {
    const answers: FormAnswer[] = Object.entries(visit.answers).map(([questionId, answer]) => ({
      questionId,
      text: answer.text,
      options: answer.options,
      photoIds: photoKeys(answer.photos),
    }));
    for (const question of missingAnswers(visit.form.questions, answers)) {
      problems.questions[question.id] = question.kind === "photo" ? "Tire ao menos uma foto" : "Falta responder";
    }
  }
  if (!visit.outcome) problems.outcome = "Escolha como a visita terminou";
  const pending = visit.outcome === "pending" || visit.outcome === "return_needed";
  if (pending && !visit.pendingNote?.trim()) problems.pendingNote = "Diga o que ficou pendente";

  if (visit.pmoc) {
    const { activities, equipment } = visit.pmoc;
    const counts = equipment.map((item) => ({ item, count: answeredCount(visit.equipment[item._id], activities) }));
    const partial = counts.find(({ count }) => count > 0 && count < activities.length);
    if (partial) {
      problems.equipment = `Termine o ${partial.item.tag}: ${partial.count} de ${activities.length} atividades`;
    } else if (!pending && counts.every(({ count }) => count === 0)) {
      problems.equipment = "Confira ao menos um equipamento";
    }
  } else if (!visit.form && !visit.report?.trim()) {
    problems.report = "Escreva o que foi feito";
  }
  if (visitPhotos(visit).length > MAX_VISIT_PHOTOS) {
    problems.photos = `Use até ${MAX_VISIT_PHOTOS} fotos por visita`;
  }
  return problems;
}

export function hasProblems({ questions, ...others }: VisitProblems): boolean {
  return Object.keys(questions).length > 0 || Object.values(others).some(Boolean);
}

/** Equipamentos do plano sem nenhuma conferência, para avisar antes do check-out. */
export function uncheckedEquipment(visit: ServiceVisit): number {
  if (!visit.pmoc) return 0;
  const { activities, equipment } = visit.pmoc;
  return equipment.filter((item) => answeredCount(visit.equipment[item._id], activities) === 0).length;
}

function visitIdentity(visit: ServiceVisit) {
  return {
    clientId: visit.clientId,
    orderId: visit.orderId,
    type: visit.type,
    customerId: visit.customerId,
    customerName: visit.customerName,
    address: visit.address,
  };
}

export function checkInPayload(visit: ServiceVisit): FunctionArgs<typeof api.serviceOrdersField.checkIn> {
  return { ...visitIdentity(visit), checkIn: visit.checkIn };
}

const storageIds = (photos: readonly VisitPhoto[]): Id<"_storage">[] =>
  photos.flatMap((photo) => (photo.storageId ? [photo.storageId as Id<"_storage">] : []));

/** A visita inteira; as fotos que têm `storageId` já subiram. */
export function completePayload(
  visit: ServiceVisit,
  checkOut: VisitPoint
): FunctionArgs<typeof api.serviceOrdersField.complete> {
  const activities = visit.pmoc?.activities ?? [];
  return {
    ...visitIdentity(visit),
    checkIn: visit.checkIn,
    checkOut,
    formId: visit.form?._id,
    answers: Object.entries(visit.answers).map(([questionId, answer]) => ({
      questionId,
      text: answer.text,
      options: answer.options,
      photoIds: answer.photos ? storageIds(answer.photos) : undefined,
    })),
    equipmentChecks: (visit.pmoc?.equipment ?? []).flatMap((item) => {
      const check = visit.equipment[item._id];
      if (!check || answeredCount(check, activities) === 0) return [];
      return [
        {
          equipmentId: item._id,
          results: activities.flatMap(({ id, label }) =>
            check.results[id] ? [{ activityId: id, label, result: check.results[id] }] : []
          ),
          note: check.note,
          photoIds: storageIds(check.photos),
        },
      ];
    }),
    report: visit.report,
    outcome: visit.outcome ?? "done",
    pendingNote: visit.pendingNote,
    technicianSignature: visit.technicianSignature,
    customerSignature: visit.customerSignature,
  };
}
