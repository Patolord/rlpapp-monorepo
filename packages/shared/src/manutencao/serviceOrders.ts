/**
 * Ordem de serviço (OS) de manutenção: tipos, situações e formulários, com os
 * rótulos e as regras que o backend, o web e o app mobile usam iguais.
 */

export const SERVICE_ORDER_TYPES = [
  "preventive",
  "corrective",
  "call",
  "pmoc",
  "installation",
  "technical_visit",
  "equipment_analysis",
] as const;
export type ServiceOrderType = (typeof SERVICE_ORDER_TYPES)[number];

export const SERVICE_ORDER_TYPE_LABELS: Record<ServiceOrderType, string> = {
  preventive: "Manutenção preventiva",
  corrective: "Manutenção corretiva",
  call: "Chamado",
  pmoc: "PMOC",
  installation: "Instalação",
  technical_visit: "Visita técnica",
  equipment_analysis: "Análise de equipamento",
};

/** Tipos que se escolhem ao abrir uma OS avulsa; a de PMOC nasce do plano. */
export const MANUAL_SERVICE_ORDER_TYPES = SERVICE_ORDER_TYPES.filter((type) => type !== "pmoc");

export type ServiceOrderStatus = "scheduled" | "in_progress" | "completed" | "canceled";

export const SERVICE_ORDER_STATUS_LABELS: Record<ServiceOrderStatus, string> = {
  scheduled: "Agendada",
  in_progress: "Em atendimento",
  completed: "Concluída",
  canceled: "Cancelada",
};

/** Como a visita terminou. */
export type ServiceOrderOutcome = "done" | "pending" | "return_needed";

export const SERVICE_ORDER_OUTCOME_LABELS: Record<ServiceOrderOutcome, string> = {
  done: "Concluído",
  pending: "Pendente",
  return_needed: "Necessário retorno",
};

export function formatServiceOrderNumber(number: number): string {
  return `OS ${String(number).padStart(4, "0")}`;
}

// ---------------------------------------------------------------------------
// Formulários
// ---------------------------------------------------------------------------

export type FormQuestionKind = "text" | "long_text" | "number" | "yes_no" | "choice" | "multi_choice" | "photo";

export const FORM_QUESTION_KIND_LABELS: Record<FormQuestionKind, string> = {
  text: "Texto curto",
  long_text: "Texto longo",
  number: "Medição",
  yes_no: "Sim ou não",
  choice: "Uma opção",
  multi_choice: "Várias opções",
  photo: "Fotos",
};

export type FormQuestion = {
  id: string;
  label: string;
  kind: FormQuestionKind;
  required: boolean;
  options?: string[];
};

/** Resposta de uma pergunta. `text` serve a texto, medição e sim/não ("yes"/"no"). */
export type FormAnswer<PhotoId extends string = string> = {
  questionId: string;
  text?: string;
  options?: string[];
  photoIds?: PhotoId[];
};

export function questionHasOptions(kind: FormQuestionKind): boolean {
  return kind === "choice" || kind === "multi_choice";
}

export function isAnswered(question: FormQuestion, answer: FormAnswer | undefined): boolean {
  if (!answer) return false;
  if (question.kind === "photo") return (answer.photoIds?.length ?? 0) > 0;
  if (questionHasOptions(question.kind)) return (answer.options?.length ?? 0) > 0;
  return (answer.text ?? "").trim() !== "";
}

/** Perguntas obrigatórias ainda sem resposta. */
export function missingAnswers(questions: readonly FormQuestion[], answers: readonly FormAnswer[]): FormQuestion[] {
  const byId = new Map(answers.map((answer) => [answer.questionId, answer]));
  return questions.filter((question) => question.required && !isAnswered(question, byId.get(question.id)));
}

/** Resposta em uma linha, para listas e impressão. Fotos saem à parte. */
export function formatAnswer(question: FormQuestion, answer: FormAnswer | undefined): string {
  if (!answer || !isAnswered(question, answer)) return "Sem resposta";
  if (question.kind === "photo") return `${answer.photoIds?.length ?? 0} foto(s)`;
  if (questionHasOptions(question.kind)) return (answer.options ?? []).join(", ");
  if (question.kind === "yes_no") return answer.text === "yes" ? "Sim" : "Não";
  return (answer.text ?? "").trim();
}

export type DefaultForm = {
  name: string;
  /** Tipos de OS em que o formulário já vem escolhido. */
  defaultForTypes: ServiceOrderType[];
  questions: FormQuestion[];
};

const yesNo = (id: string, label: string): FormQuestion => ({ id, label, kind: "yes_no", required: true });

/** Os formulários que a RLP já usa em campo, prontos para instalar e editar. */
export const DEFAULT_FORMS: DefaultForm[] = [
  {
    name: "Preventiva mensal",
    defaultForTypes: ["preventive"],
    questions: [
      yesNo("limpeza", "Limpeza interna e externa"),
      yesNo("filtros", "Limpeza dos filtros de ar"),
      yesNo("motores", "Verificar o aquecimento dos motores"),
      yesNo("fechos", "Verificar fechos das tampas e painéis"),
      { id: "tensao", label: "Tensão elétrica", kind: "number", required: true },
      {
        id: "temperaturas",
        label: "Temperaturas de insuflamento, retorno, ambiente e ar externo",
        kind: "number",
        required: true,
      },
      yesNo("termostato", "Conferir a regulagem do termostato do ambiente"),
      yesNo("contatos", "Verificar terminais e contatos elétricos"),
      yesNo("parafusos", "Reapertar parafusos dos mancais e suportes"),
      yesNo("frigorigeno", "Vistoriar o circuito frigorígeno"),
      { id: "diagnostico", label: "Diagnóstico da visita", kind: "long_text", required: true },
      { id: "servico_extra", label: "Houve solicitação de serviço extra?", kind: "yes_no", required: true },
      { id: "fotos", label: "Fotos do atendimento", kind: "photo", required: false },
    ],
  },
  {
    name: "Relatório do atendimento",
    defaultForTypes: ["corrective", "call", "installation", "technical_visit", "equipment_analysis"],
    questions: [
      { id: "diagnostico", label: "Diagnóstico técnico da visita", kind: "long_text", required: true },
      { id: "executado", label: "Serviço executado", kind: "long_text", required: true },
      { id: "servico_extra", label: "Houve solicitação de serviço extra?", kind: "yes_no", required: true },
      { id: "fotos", label: "Fotos do atendimento", kind: "photo", required: false },
    ],
  },
];
