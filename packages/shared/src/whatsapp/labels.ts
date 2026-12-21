export const CHATWOOT_CONVERSATION_STATUS = [
  "open",
  "pending",
  "snoozed",
  "resolved",
] as const;

export type ChatwootConversationStatus = (typeof CHATWOOT_CONVERSATION_STATUS)[number];

export const CHATWOOT_CONVERSATION_STATUS_LABELS: Record<ChatwootConversationStatus, string> = {
  open: "Aberta",
  pending: "Pendente",
  snoozed: "Adiada",
  resolved: "Resolvida",
};

export const PROJECT_STATUS_LABELS: Record<string, string> = {
  planning: "Planejamento",
  in_progress: "Em andamento",
  completed: "Concluída",
  paused: "Pausada",
  archived: "Arquivada",
};

export const TAKEOFF_STATUS_LABELS: Record<string, string> = {
  draft: "Rascunho",
  pricing: "Em precificação",
  quoted: "Cotado",
  approved: "Aprovado",
  archived: "Arquivado",
};

export const INVENTORY_REQUEST_STATUS_LABELS: Record<string, string> = {
  pending: "Pendente",
  approved: "Aprovado",
  rejected: "Recusado",
  cancelled: "Cancelado",
  fulfilled: "Enviado",
};

export const MEDICAO_STATUS_LABELS: Record<string, string> = {
  rascunho: "Rascunho",
  aprovada: "Aprovada",
  paga: "Paga",
};

export const CONTRACT_DIRECTION_LABELS: Record<string, string> = {
  client_sale: "Venda ao cliente",
  contractor_hire: "Contratação de empreiteiro",
};
