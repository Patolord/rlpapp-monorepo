import {
  findTakeoffAgentModel,
  isTakeoffAgentEffort,
  isTakeoffAgentModelId,
  MAX_AGENT_TURNS_PER_RUN,
  MIN_AGENT_TURNS_PER_RUN,
  TAKEOFF_AGENT_EFFORTS,
  TAKEOFF_AGENT_MODELS,
  type TakeoffAgentEffort,
} from "@rlpapp/shared/takeoff/agentModels";
import { TAKEOFF_PASS_PHASES, type TakeoffPassPhaseId } from "@rlpapp/shared/takeoff/agentPass";
import type {
  TakeoffAgentPhaseOverride,
  TakeoffAgentPhaseOverrides,
  TakeoffAgentPhaseOverridesInput,
} from "@rlpapp/shared/takeoff/agentPhaseSettings";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

/** One phase in the form; an empty string means "padrão da empresa". */
export interface AiPhaseDraft {
  model: string;
  effort: string;
  maxTurnsPerRun: string;
}

export type AiPhaseDrafts = Record<TakeoffPassPhaseId, AiPhaseDraft>;

/** The Select cannot hold an empty value, so the company default gets a name of its own. */
const COMPANY_DEFAULT = "default";

const EFFORT_SHORT_LABELS: Record<TakeoffAgentEffort, string> = {
  low: "Baixo",
  medium: "Médio",
  high: "Alto",
};

/** What each phase does, to help choose what it needs. */
const PHASE_HINTS: Record<TakeoffPassPhaseId, string> = {
  reading: "Lê todas as pranchas e anota o inventário: muitas imagens e pouco raciocínio.",
  planning:
    "Confere a escala e define locais, disciplinas e kits: um erro aqui compromete o orçamento inteiro.",
  marking: "Marca contagens e trechos até o inventário fechar: a fase mais longa e mecânica.",
  checking: "Revê o que foi marcado e escreve o relatório: uma auditoria focada.",
};

export function phaseOverridesToDraft(
  overrides: TakeoffAgentPhaseOverridesInput | undefined,
): AiPhaseDrafts {
  const draft = {} as AiPhaseDrafts;
  for (const phase of TAKEOFF_PASS_PHASES) {
    const o = overrides?.[phase.id];
    draft[phase.id] = {
      model: o?.model && isTakeoffAgentModelId(o.model) ? o.model : "",
      effort: o?.effort && isTakeoffAgentEffort(o.effort) ? o.effort : "",
      maxTurnsPerRun: o?.maxTurnsPerRun !== undefined ? String(o.maxTurnsPerRun) : "",
    };
  }
  return draft;
}

/**
 * The overrides to publish: only what a phase really sets. Returns undefined
 * when every phase follows the company, so nothing is stored for it.
 */
export function draftToPhaseOverrides(drafts: AiPhaseDrafts): TakeoffAgentPhaseOverrides | undefined {
  const out: TakeoffAgentPhaseOverrides = {};
  for (const phase of TAKEOFF_PASS_PHASES) {
    const d = drafts[phase.id];
    const override: TakeoffAgentPhaseOverride = {};
    if (isTakeoffAgentModelId(d.model)) override.model = d.model;
    if (isTakeoffAgentEffort(d.effort)) override.effort = d.effort;
    const turnsRaw = d.maxTurnsPerRun.trim();
    if (turnsRaw) {
      const turns = Math.round(Number(turnsRaw));
      if (Number.isFinite(turns)) {
        override.maxTurnsPerRun = Math.min(
          MAX_AGENT_TURNS_PER_RUN,
          Math.max(MIN_AGENT_TURNS_PER_RUN, turns),
        );
      }
    }
    if (Object.keys(override).length > 0) out[phase.id] = override;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function AiPhaseSettingsSection({
  phases,
  company,
  canWrite,
  onChange,
}: {
  phases: AiPhaseDrafts;
  /** The company's values, shown as what "padrão da empresa" stands for. */
  company: { model: string; effort: TakeoffAgentEffort; maxTurnsPerRun: string };
  canWrite: boolean;
  onChange: (next: AiPhaseDrafts) => void;
}) {
  const patch = (id: TakeoffPassPhaseId, partial: Partial<AiPhaseDraft>) =>
    onChange({ ...phases, [id]: { ...phases[id], ...partial } });

  const companyModelLabel = findTakeoffAgentModel(company.model)?.label ?? company.model;
  const companyTurns = company.maxTurnsPerRun.trim();

  return (
    <div className="space-y-3 border-t border-control-border pt-5">
      <div className="space-y-1">
        <h3 className="text-sm font-medium">Por fase da passada</h3>
        <p className="text-xs text-muted-foreground">
          Modelo, esforço e limite de turnos de cada fase do levantamento completo. O que ficar em
          "Padrão da empresa" (ou vazio, nos turnos) segue os valores acima, e o chat fora da
          passada sempre usa os valores acima. Preços dos modelos em US$ de entrada/saída por 1M
          tokens.
        </p>
      </div>

      <div className="hidden gap-3 text-xs font-medium text-muted-foreground sm:grid sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1.4fr)_minmax(0,1fr)_8.5rem]">
        <span>Fase</span>
        <span>Modelo</span>
        <span>Esforço</span>
        <span>Máx. turnos</span>
      </div>

      <div className="space-y-4 sm:space-y-3">
        {TAKEOFF_PASS_PHASES.map((phase) => {
          const d = phases[phase.id];
          const modelId = `ai-phase-${phase.id}-model`;
          const effortId = `ai-phase-${phase.id}-effort`;
          const turnsId = `ai-phase-${phase.id}-turns`;
          return (
            <div
              key={phase.id}
              className="grid gap-3 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1.4fr)_minmax(0,1fr)_8.5rem] sm:items-start"
            >
              <div className="space-y-0.5">
                <p className="text-sm font-medium">{phase.label}</p>
                <p className="text-xs text-muted-foreground">{PHASE_HINTS[phase.id]}</p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor={modelId} className="sm:sr-only">
                  Modelo da fase {phase.label}
                </Label>
                <Select
                  value={d.model || COMPANY_DEFAULT}
                  disabled={!canWrite}
                  onValueChange={(value) =>
                    patch(phase.id, { model: value === COMPANY_DEFAULT ? "" : value })
                  }
                >
                  <SelectTrigger id={modelId}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={COMPANY_DEFAULT}>
                      Padrão da empresa ({companyModelLabel})
                    </SelectItem>
                    {TAKEOFF_AGENT_MODELS.map((m) => (
                      <SelectItem key={m.id} value={m.id}>
                        {m.label} · US$ {m.inputUsdPerMillion.toLocaleString("pt-BR")}/
                        {m.outputUsdPerMillion.toLocaleString("pt-BR")}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor={effortId} className="sm:sr-only">
                  Esforço da fase {phase.label}
                </Label>
                <Select
                  value={d.effort || COMPANY_DEFAULT}
                  disabled={!canWrite}
                  onValueChange={(value) =>
                    patch(phase.id, { effort: value === COMPANY_DEFAULT ? "" : value })
                  }
                >
                  <SelectTrigger id={effortId}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={COMPANY_DEFAULT}>
                      Padrão da empresa ({EFFORT_SHORT_LABELS[company.effort]})
                    </SelectItem>
                    {TAKEOFF_AGENT_EFFORTS.map((e) => (
                      <SelectItem key={e} value={e}>
                        {EFFORT_SHORT_LABELS[e]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor={turnsId} className="sm:sr-only">
                  Máximo de turnos da fase {phase.label}
                </Label>
                <Input
                  id={turnsId}
                  type="number"
                  min={MIN_AGENT_TURNS_PER_RUN}
                  max={MAX_AGENT_TURNS_PER_RUN}
                  step={1}
                  disabled={!canWrite}
                  value={d.maxTurnsPerRun}
                  onChange={(e) => patch(phase.id, { maxTurnsPerRun: e.target.value })}
                  placeholder={companyTurns ? `Padrão (${companyTurns})` : "Padrão"}
                  className="text-right font-mono"
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
