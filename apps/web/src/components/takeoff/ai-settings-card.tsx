import {
  DEFAULT_TAKEOFF_AGENT_MODEL,
  isTakeoffAgentModelId,
  MAX_AGENT_BUDGET_USD_CENTS,
  MAX_AGENT_INSTRUCTIONS_EXTRA_LEN,
  MAX_AGENT_TOKENS_PER_TURN,
  MAX_AGENT_TURNS_PER_RUN,
  MIN_AGENT_TOKENS_PER_TURN,
  MIN_AGENT_TURNS_PER_RUN,
  TAKEOFF_AGENT_EFFORTS,
  TAKEOFF_AGENT_MODELS,
  type TakeoffAgentEffort,
  type TakeoffAgentSettings,
} from "@rlpapp/shared/takeoff/agentModels";
import type { TakeoffAgentPhaseOverridesInput } from "@rlpapp/shared/takeoff/agentPhaseSettings";

import {
  type AiPhaseDrafts,
  AiPhaseSettingsSection,
  draftToPhaseOverrides,
  phaseOverridesToDraft,
} from "@/components/takeoff/ai-phase-settings-section";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

const EFFORT_LABELS: Record<TakeoffAgentEffort, string> = {
  low: "Baixo (mais rápido e econômico)",
  medium: "Médio (equilibrado)",
  high: "Alto (melhor leitura de plantas complexas)",
};

export interface AiSettingsDraft {
  enabled: boolean;
  model: string;
  effort: TakeoffAgentEffort;
  companyBudgetUsd: string;
  userBudgetUsd: string;
  maxTurnsPerRun: string;
  maxTokensPerTurn: string;
  promptVersion: string;
  instructionsExtra: string;
  /** Model, effort and turn limit per phase of the pass ("" = padrão da empresa). */
  phases: AiPhaseDrafts;
  /** The editor runs the lessons of a review by itself when the review is completed. */
  autoReviewLessons: boolean;
  /** The reading phase of a pass runs on the server (off unless turned on). */
  serverReading: boolean;
}

export function settingsToDraft(s: {
  enabled: boolean;
  model: string;
  effort: TakeoffAgentEffort;
  monthlyCompanyBudgetUsdCents: number;
  monthlyUserBudgetUsdCents: number;
  maxTurnsPerRun: number;
  maxTokensPerTurn: number;
  promptVersion: string;
  instructionsExtra?: string;
  phaseOverrides?: TakeoffAgentPhaseOverridesInput;
  autoReviewLessons?: boolean;
  serverReading?: boolean;
}): AiSettingsDraft {
  return {
    enabled: s.enabled,
    model: isTakeoffAgentModelId(s.model) ? s.model : DEFAULT_TAKEOFF_AGENT_MODEL,
    effort: s.effort,
    companyBudgetUsd: (s.monthlyCompanyBudgetUsdCents / 100).toFixed(2),
    userBudgetUsd: (s.monthlyUserBudgetUsdCents / 100).toFixed(2),
    maxTurnsPerRun: String(s.maxTurnsPerRun),
    maxTokensPerTurn: String(s.maxTokensPerTurn),
    promptVersion: s.promptVersion,
    instructionsExtra: s.instructionsExtra ?? "",
    phases: phaseOverridesToDraft(s.phaseOverrides),
    autoReviewLessons: s.autoReviewLessons === true,
    serverReading: s.serverReading === true,
  };
}

export interface AiSettingsValidationErrors {
  companyBudgetUsd?: string;
  userBudgetUsd?: string;
}

/**
 * Parses a USD budget input string into integer cents.
 * Rejects empty, non-finite, negative, or oversized values instead of coercing
 * them to `0` (which means unlimited spending). Explicit `"0"` stays valid.
 */
export function parseBudgetUsdCents(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const n = Number(trimmed.replace(",", "."));
  if (!Number.isFinite(n) || n < 0) return null;
  const cents = Math.round(n * 100);
  if (cents > MAX_AGENT_BUDGET_USD_CENTS) return null;
  return cents;
}

export function validateAiSettingsDraft(
  d: AiSettingsDraft,
):
  | { ok: true; settings: TakeoffAgentSettings; errors: AiSettingsValidationErrors }
  | { ok: false; errors: AiSettingsValidationErrors } {
  const companyCents = parseBudgetUsdCents(d.companyBudgetUsd);
  const userCents = parseBudgetUsdCents(d.userBudgetUsd);
  const errors: AiSettingsValidationErrors = {};
  if (companyCents === null) {
    errors.companyBudgetUsd = "Informe um valor válido ≥ 0 (use 0 para sem limite).";
  }
  if (userCents === null) {
    errors.userBudgetUsd = "Informe um valor válido ≥ 0 (use 0 para sem limite).";
  }
  if (companyCents === null || userCents === null) {
    return { ok: false, errors };
  }

  const parseIntClamped = (raw: string, min: number, max: number, fallback: number) => {
    const trimmed = raw.trim();
    if (!trimmed) return fallback;
    const n = Math.round(Number(trimmed));
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  };
  const extra = d.instructionsExtra.trim();
  const phaseOverrides = draftToPhaseOverrides(d.phases);
  return {
    ok: true,
    errors,
    settings: {
      enabled: d.enabled,
      model: isTakeoffAgentModelId(d.model) ? d.model : DEFAULT_TAKEOFF_AGENT_MODEL,
      effort: d.effort,
      monthlyCompanyBudgetUsdCents: companyCents,
      monthlyUserBudgetUsdCents: userCents,
      maxTurnsPerRun: parseIntClamped(
        d.maxTurnsPerRun,
        MIN_AGENT_TURNS_PER_RUN,
        MAX_AGENT_TURNS_PER_RUN,
        60,
      ),
      maxTokensPerTurn: parseIntClamped(
        d.maxTokensPerTurn,
        MIN_AGENT_TOKENS_PER_TURN,
        MAX_AGENT_TOKENS_PER_TURN,
        8192,
      ),
      promptVersion: d.promptVersion.trim() || "v1",
      ...(extra ? { instructionsExtra: extra } : {}),
      ...(phaseOverrides ? { phaseOverrides } : {}),
      // off is the absence of the field, as the backend stores it
      ...(d.autoReviewLessons ? { autoReviewLessons: true } : {}),
      ...(d.serverReading ? { serverReading: true } : {}),
    },
  };
}

export function draftToSettings(d: AiSettingsDraft): TakeoffAgentSettings {
  const validated = validateAiSettingsDraft(d);
  if (!validated.ok) {
    throw new Error(
      validated.errors.companyBudgetUsd ??
        validated.errors.userBudgetUsd ??
        "Configurações inválidas.",
    );
  }
  return validated.settings;
}

function formatUpdatedAt(ts: number): string {
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "America/Sao_Paulo",
  }).format(new Date(ts));
}

export function AiSettingsCard({
  draft,
  meta,
  canWrite,
  errors,
  onChange,
}: {
  draft: AiSettingsDraft;
  meta: { updatedAt: number; updatedBy: string | null } | null;
  canWrite: boolean;
  errors?: AiSettingsValidationErrors;
  onChange: (next: AiSettingsDraft) => void;
}) {
  const patch = (partial: Partial<AiSettingsDraft>) => onChange({ ...draft, ...partial });

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <CardTitle>Política e limites do agente</CardTitle>
            <Badge variant={draft.enabled ? "default" : "secondary"}>
              {draft.enabled ? "Ativo" : "Desativado"}
            </Badge>
          </div>
          <CardDescription>
            As alterações valem imediatamente no proxy da empresa para todos os usuários com a
            permissão <code className="font-mono text-xs">takeoff.agente</code>. Uma execução em
            andamento termina com o modelo e o esforço com que começou.
          </CardDescription>
        </div>
        {meta && (
          <p className="text-xs text-muted-foreground">
            Atualizado em {formatUpdatedAt(meta.updatedAt)}
            {meta.updatedBy ? ` por ${meta.updatedBy}` : ""}
          </p>
        )}
      </CardHeader>

      <CardContent className="space-y-6">
        <div className="flex items-start gap-3 rounded-lg border border-control-border bg-muted/30 p-3.5">
          <Checkbox
            id="ai-enabled"
            checked={draft.enabled}
            disabled={!canWrite}
            onCheckedChange={(checked) => patch({ enabled: checked === true })}
            className="mt-0.5"
          />
          <div className="space-y-0.5">
            <Label htmlFor="ai-enabled" className="cursor-pointer font-medium">
              Permitir uso do agente de IA embutido no RLP Takeoff
            </Label>
            <p className="text-xs text-muted-foreground">
              Desmarcar interrompe imediatamente novas chamadas no proxy (kill switch global).
            </p>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="ai-model">Modelo Anthropic</Label>
            <Select
              value={draft.model}
              disabled={!canWrite}
              onValueChange={(model) => patch({ model })}
            >
              <SelectTrigger id="ai-model">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TAKEOFF_AGENT_MODELS.map((m) => {
                  const hasLongContext = "longContextPricing" in m;
                  return (
                    <SelectItem key={m.id} value={m.id}>
                      {m.label} — {hasLongContext ? "a partir de " : ""}US${" "}
                      {m.inputUsdPerMillion.toLocaleString("pt-BR")}/
                      {m.outputUsdPerMillion.toLocaleString("pt-BR")} por 1M tokens
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="ai-effort">Nível de raciocínio (effort)</Label>
            <Select
              value={draft.effort}
              disabled={!canWrite}
              onValueChange={(effort) => patch({ effort: effort as TakeoffAgentEffort })}
            >
              <SelectTrigger id="ai-effort">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TAKEOFF_AGENT_EFFORTS.map((e) => (
                  <SelectItem key={e} value={e}>
                    {EFFORT_LABELS[e]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5">
            <Label htmlFor="ai-company-budget">Orçamento mensal da empresa (US$)</Label>
            <Input
              id="ai-company-budget"
              type="number"
              min={0}
              step="1"
              disabled={!canWrite}
              aria-invalid={Boolean(errors?.companyBudgetUsd)}
              value={draft.companyBudgetUsd}
              onChange={(e) => patch({ companyBudgetUsd: e.target.value })}
              className="text-right font-mono"
            />
            {errors?.companyBudgetUsd ? (
              <p className="text-xs text-destructive">{errors.companyBudgetUsd}</p>
            ) : (
              <p className="text-xs text-muted-foreground">0 = sem limite.</p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="ai-user-budget">Orçamento mensal por usuário (US$)</Label>
            <Input
              id="ai-user-budget"
              type="number"
              min={0}
              step="1"
              disabled={!canWrite}
              aria-invalid={Boolean(errors?.userBudgetUsd)}
              value={draft.userBudgetUsd}
              onChange={(e) => patch({ userBudgetUsd: e.target.value })}
              className="text-right font-mono"
            />
            {errors?.userBudgetUsd ? (
              <p className="text-xs text-destructive">{errors.userBudgetUsd}</p>
            ) : (
              <p className="text-xs text-muted-foreground">0 = sem limite.</p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="ai-max-turns">Máx. turnos por execução</Label>
            <Input
              id="ai-max-turns"
              type="number"
              min={MIN_AGENT_TURNS_PER_RUN}
              max={MAX_AGENT_TURNS_PER_RUN}
              step={1}
              disabled={!canWrite}
              value={draft.maxTurnsPerRun}
              onChange={(e) => patch({ maxTurnsPerRun: e.target.value })}
              className="text-right font-mono"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="ai-max-tokens">Máx. tokens de saída / turno</Label>
            <Input
              id="ai-max-tokens"
              type="number"
              min={MIN_AGENT_TOKENS_PER_TURN}
              max={MAX_AGENT_TOKENS_PER_TURN}
              step={256}
              disabled={!canWrite}
              value={draft.maxTokensPerTurn}
              onChange={(e) => patch({ maxTokensPerTurn: e.target.value })}
              className="text-right font-mono"
            />
          </div>
        </div>

        <AiPhaseSettingsSection
          phases={draft.phases}
          company={{
            model: draft.model,
            effort: draft.effort,
            maxTurnsPerRun: draft.maxTurnsPerRun,
          }}
          canWrite={canWrite}
          onChange={(phases) => patch({ phases })}
        />

        <div className="flex items-start gap-3 rounded-lg border border-control-border bg-muted/30 p-3.5">
          <Checkbox
            id="ai-auto-review-lessons"
            checked={draft.autoReviewLessons}
            disabled={!canWrite}
            onCheckedChange={(checked) => patch({ autoReviewLessons: checked === true })}
            className="mt-0.5"
          />
          <div className="space-y-0.5">
            <Label htmlFor="ai-auto-review-lessons" className="cursor-pointer font-medium">
              Aprender com a revisão automaticamente
            </Label>
            <p className="text-xs text-muted-foreground">
              Quando a pessoa termina de revisar as sugestões da IA num levantamento, o editor roda
              sozinho uma execução curta que lê o que foi aceito, corrigido e descartado e propõe
              lições para a memória da empresa. Nada passa a valer sem aprovação. Desmarcado, o
              editor só oferece o botão &ldquo;Aprender com esta revisão&rdquo;. A execução aparece
              no diagnóstico como &ldquo;Lições da revisão&rdquo; e conta no orçamento.
            </p>
          </div>
        </div>

        <div className="flex items-start gap-3 rounded-lg border border-control-border bg-muted/30 p-3.5">
          <Checkbox
            id="ai-server-reading"
            checked={draft.serverReading}
            disabled={!canWrite}
            onCheckedChange={(checked) => patch({ serverReading: checked === true })}
            className="mt-0.5"
          />
          <div className="space-y-0.5">
            <Label htmlFor="ai-server-reading" className="cursor-pointer font-medium">
              Leitura das plantas no servidor (Takeoff Web)
            </Label>
            <p className="text-xs text-muted-foreground">
              O editor envia as páginas uma vez e o servidor lê todas em paralelo, uma chamada ao
              modelo por página, contando nos orçamentos acima; se algo falhar, a leitura segue no
              navegador como hoje.
            </p>
          </div>
        </div>

        <div className="grid gap-4 border-t border-control-border pt-5 sm:grid-cols-4">
          <div className="space-y-1.5 sm:col-span-1">
            <Label htmlFor="ai-prompt-version">Versão do prompt</Label>
            <Input
              id="ai-prompt-version"
              disabled={!canWrite}
              value={draft.promptVersion}
              onChange={(e) => patch({ promptVersion: e.target.value })}
              placeholder="v1"
              className="font-mono"
            />
            <p className="text-xs text-muted-foreground">
              Registrada em cada execução para comparar taxa de aceite.
            </p>
          </div>

          <div className="space-y-1.5 sm:col-span-3">
            <Label htmlFor="ai-instructions-extra">Instruções adicionais da empresa (opcional)</Label>
            <Textarea
              id="ai-instructions-extra"
              rows={3}
              maxLength={MAX_AGENT_INSTRUCTIONS_EXTRA_LEN}
              disabled={!canWrite}
              value={draft.instructionsExtra}
              onChange={(e) => patch({ instructionsExtra: e.target.value })}
              placeholder="Ex.: Priorize nomear ambientes conforme a legenda do pavimento e agrupar splits por andar."
            />
            <p className="text-xs text-muted-foreground">
              Anexadas ao prompt padrão do agente sem precisar publicar uma nova versão do app desktop.
            </p>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
