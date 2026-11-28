/**
 * Run-level diagnostic classification for the built-in Takeoff AI agent.
 * Shared between the Convex backend (`takeoffAgent.getDashboard` / `getRunDetail`)
 * and the web admin dashboard (`App Takeoff → IA`) so every run gets a consistent
 * diagnosis of whether it finished cleanly, hit a configurable limit, or errored.
 */

export const TAKEOFF_AGENT_DIAGNOSTIC_CODES = [
  "normal",
  "turn_limit",
  "max_tokens",
  "error",
  "refusal",
  "stalled",
  "aborted",
  "running",
  "empty_no_calls",
  "unknown",
] as const;

export type TakeoffAgentDiagnosticCode = (typeof TAKEOFF_AGENT_DIAGNOSTIC_CODES)[number];

export type TakeoffAgentDiagnosticSeverity = "ok" | "warning" | "error" | "muted";

/** A `running` run with no ledger update for 10 minutes is treated as stalled. */
export const STALLED_RUN_THRESHOLD_MS = 10 * 60 * 1000;

export interface TakeoffAgentDiagnosticMeta {
  label: string;
  shortLabel: string;
  severity: TakeoffAgentDiagnosticSeverity;
  explanation: string;
  recommendation: string;
}

export const TAKEOFF_AGENT_DIAGNOSTIC_META: Record<
  TakeoffAgentDiagnosticCode,
  TakeoffAgentDiagnosticMeta
> = {
  normal: {
    label: "Concluída normalmente",
    shortLabel: "Normal",
    severity: "ok",
    explanation: "O modelo encerrou a resposta naturalmente após concluir as chamadas.",
    recommendation: "Nenhuma ação necessária.",
  },
  turn_limit: {
    label: "Limite de turnos atingido",
    shortLabel: "Limite de turnos",
    severity: "warning",
    explanation:
      "O último turno terminou pedindo mais ferramentas (tool_use), mas o loop encerrou sem resposta final — sinal de que atingiu o máximo de turnos por execução.",
    recommendation:
      "Aumente o limite de turnos por execução nas configurações acima (ou peça ao usuário para dividir plantas grandes por sistema/pavimento).",
  },
  max_tokens: {
    label: "Limite de tokens por turno",
    shortLabel: "Max tokens",
    severity: "warning",
    explanation:
      "O turno atingiu o limite de tokens de saída (max_tokens). Com esforço Alto, o raciocínio adaptativo consome o mesmo teto e pode cortar a resposta ou a chamada de ferramenta no meio.",
    recommendation:
      "Aumente o máximo de tokens por turno (ex.: 16.384) ou reduza o nível de esforço de Alto para Médio.",
  },
  error: {
    label: "Erro na execução",
    shortLabel: "Erro",
    severity: "error",
    explanation:
      "Ocorreu erro no proxy, na API da Anthropic (ex.: 429, 529, 413) ou durante o streaming da resposta.",
    recommendation:
      "Inspecione a mensagem de erro no turno que falhou para diferenciar limite de payload/rate-limit de bug na ferramenta.",
  },
  refusal: {
    label: "Recusa ou contexto excedido",
    shortLabel: "Contexto/recusa",
    severity: "error",
    explanation:
      "A Anthropic interrompeu a geração por recusa do modelo ou por exceder a janela de contexto.",
    recommendation:
      "Inicie uma nova conversa no painel da IA para limpar o histórico acumulado e tente dividir a tarefa.",
  },
  stalled: {
    label: "Travada sem encerramento",
    shortLabel: "Travada",
    severity: "warning",
    explanation:
      "A execução permaneceu em andamento sem receber o sinal de conclusão (aba fechada, queda de rede ou erro no cliente).",
    recommendation:
      "Verifique o último turno gravado; se o último turno teve erro ou timeout, confira o log do navegador ou do proxy.",
  },
  aborted: {
    label: "Interrompida",
    shortLabel: "Interrompida",
    severity: "muted",
    explanation:
      "O usuário clicou em Parar, trocou de takeoff ou cancelou a conexão durante a resposta.",
    recommendation: "Ação esperada quando o usuário interrompe manualmente.",
  },
  running: {
    label: "Em andamento",
    shortLabel: "Rodando",
    severity: "muted",
    explanation: "Esta execução ainda está recebendo turnos da IA.",
    recommendation: "Aguarde a conclusão.",
  },
  empty_no_calls: {
    label: "Sem chamadas ao modelo",
    shortLabel: "Sem turnos",
    severity: "warning",
    explanation:
      "A execução foi iniciada e encerrada sem nenhum turno registrado no proxy (falha antes da primeira chamada ou bloqueio imediato).",
    recommendation:
      "Verifique se o usuário tinha orçamento/sessão válida ou se ocorreu falha de rede antes de alcançar o proxy.",
  },
  unknown: {
    label: "Encerramento atípico",
    shortLabel: "Atípico",
    severity: "warning",
    explanation: "A execução terminou com um motivo de parada fora do padrão esperado.",
    recommendation: "Abra os turnos da execução para conferir o stop_reason e as ferramentas chamadas.",
  },
};

export const STOP_REASON_LABELS: Record<string, string> = {
  end_turn: "Fim natural (end_turn)",
  tool_use: "Chamou ferramenta (tool_use)",
  max_tokens: "Cortado por max_tokens",
  stop_sequence: "Sequência de parada",
  refusal: "Recusado pelo modelo",
  model_context_window_exceeded: "Janela de contexto excedida",
  pause_turn: "Turno pausado (pause_turn)",
};

export function isTakeoffAgentDiagnosticIssue(code: TakeoffAgentDiagnosticCode): boolean {
  return (
    code === "turn_limit" ||
    code === "max_tokens" ||
    code === "error" ||
    code === "refusal" ||
    code === "stalled" ||
    code === "empty_no_calls" ||
    code === "unknown"
  );
}

export interface DiagnoseTakeoffAgentRunInput {
  status: "running" | "completed" | "aborted" | "error";
  turns: number;
  updatedAt: number;
  errorMessage?: string | null;
  lastCall?: {
    status: "ok" | "aborted" | "error";
    stopReason?: string | null;
    errorMessage?: string | null;
  } | null;
  now: number;
}

export function diagnoseTakeoffAgentRun(
  input: DiagnoseTakeoffAgentRunInput,
): TakeoffAgentDiagnosticCode {
  const { status, turns, updatedAt, errorMessage, lastCall, now } = input;
  const stopReason = lastCall?.stopReason ?? null;

  if (status === "error" || lastCall?.status === "error" || Boolean(errorMessage?.trim())) {
    return "error";
  }

  if (stopReason === "max_tokens") {
    return "max_tokens";
  }

  if (stopReason === "refusal" || stopReason === "model_context_window_exceeded") {
    return "refusal";
  }

  if (status === "aborted" || lastCall?.status === "aborted") {
    return "aborted";
  }

  if (status === "running") {
    if (now - updatedAt > STALLED_RUN_THRESHOLD_MS) {
      return stopReason === "tool_use" ? "turn_limit" : "stalled";
    }
    return "running";
  }

  if (stopReason === "tool_use") {
    return "turn_limit";
  }

  if (turns === 0 && !lastCall) {
    return "empty_no_calls";
  }

  if (stopReason === "end_turn" || stopReason === "stop_sequence") {
    return "normal";
  }

  return "unknown";
}
