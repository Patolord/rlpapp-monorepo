import { api } from "@rlpapp/backend/convex/_generated/api";
import { agentMonthKey } from "@rlpapp/shared/takeoff/agentModels";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery } from "convex/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { AuthShell } from "@/components/auth-shell";
import { PermissionGate } from "@/components/role-area-gate";
import { AiDiagnosticsSection } from "@/components/takeoff/ai-diagnostics-section";
import {
  AiSettingsCard,
  type AiSettingsDraft,
  settingsToDraft,
  validateAiSettingsDraft,
} from "@/components/takeoff/ai-settings-card";
import { AiUsageSection, recentMonthOptions } from "@/components/takeoff/ai-usage-section";
import { PublishBar, TakeoffPageHeader, usePublisher } from "@/components/takeoff/painel";
import { Skeleton } from "@/components/ui/skeleton";
import { useCan } from "@/hooks/use-can";

export const Route = createFileRoute("/takeoff/_painel/ia")({
  component: () => (
    <AuthShell>
      <PermissionGate permissions={["takeoff.config"]}>
        <TakeoffIaPage />
      </PermissionGate>
    </AuthShell>
  ),
});

const MONTH_BOUNDARY_CHECK_MS = 60_000;

function TakeoffIaPage() {
  const [now, setNow] = useState(() => Date.now());
  const currentMonth = useMemo(() => agentMonthKey(now), [now]);
  const [selectedMonth, setSelectedMonth] = useState(currentMonth);
  const currentMonthRef = useRef(currentMonth);
  currentMonthRef.current = currentMonth;

  // Keep the Brasília month anchor fresh across month rollovers while
  // preserving an explicitly selected historical month.
  useEffect(() => {
    const syncMonthAnchor = () => {
      const liveNow = Date.now();
      const liveMonth = agentMonthKey(liveNow);
      if (liveMonth !== currentMonthRef.current) {
        const prevMonth = currentMonthRef.current;
        setNow(liveNow);
        setSelectedMonth((prev) => (prev === prevMonth ? liveMonth : prev));
      }
    };
    const intervalId = window.setInterval(syncMonthAnchor, MONTH_BOUNDARY_CHECK_MS);
    const onVisibility = () => {
      if (document.visibilityState === "visible") syncMonthAnchor();
    };
    window.addEventListener("focus", syncMonthAnchor);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener("focus", syncMonthAnchor);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  const monthOptions = useMemo(() => recentMonthOptions(currentMonth), [currentMonth]);

  const dashboard = useQuery(api.takeoffAgent.getDashboard, {
    month: selectedMonth,
    now,
  });
  const saveSettings = useMutation(api.takeoffAgent.saveSettings);
  const canWrite = useCan("takeoff.config");
  const { busy, run } = usePublisher();

  const [draft, setDraft] = useState<AiSettingsDraft | null>(null);
  const [dirty, setDirty] = useState(false);
  const latest = useRef<AiSettingsDraft | null>(null);
  latest.current = draft;

  useEffect(() => {
    if (!dashboard) return;
    if (!dirty) {
      setDraft(settingsToDraft(dashboard.settings));
    }
  }, [dashboard, dirty]);

  const validation = useMemo(
    () => (draft ? validateAiSettingsDraft(draft) : null),
    [draft],
  );

  const handleEdit = (next: AiSettingsDraft) => {
    setDirty(true);
    setDraft(next);
  };

  const handlePublish = () => {
    if (!draft) return;
    const checked = validateAiSettingsDraft(draft);
    if (!checked.ok) {
      toast.error(
        checked.errors.companyBudgetUsd ??
          checked.errors.userBudgetUsd ??
          "Corrija os orçamentos antes de publicar.",
      );
      return;
    }
    return run(async () => {
      const sent = JSON.stringify(draft);
      await saveSettings(checked.settings);
      if (JSON.stringify(latest.current) === sent) {
        setDirty(false);
      }
    }, "Configurações da IA publicadas");
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <TakeoffPageHeader
        title="IA do RLP Takeoff"
        description="Modelo, orçamentos mensais, instruções adicionais e acompanhamento de uso do agente embutido."
      />

      {!dashboard || !draft ? (
        <div className="space-y-4">
          <Skeleton className="h-72 w-full rounded-xl" />
          <div className="grid gap-4 sm:grid-cols-4">
            <Skeleton className="h-28 w-full rounded-xl" />
            <Skeleton className="h-28 w-full rounded-xl" />
            <Skeleton className="h-28 w-full rounded-xl" />
            <Skeleton className="h-28 w-full rounded-xl" />
          </div>
        </div>
      ) : (
        <>
          <AiSettingsCard
            draft={draft}
            meta={dashboard.meta}
            canWrite={canWrite}
            errors={validation?.errors}
            onChange={handleEdit}
          />
          <AiUsageSection
            data={dashboard}
            selectedMonth={selectedMonth}
            monthOptions={monthOptions}
            onSelectMonth={setSelectedMonth}
          />
          <AiDiagnosticsSection
            data={dashboard}
            now={now}
            canWrite={canWrite}
            onSuggestLimits={(patch) => {
              handleEdit({
                ...draft,
                ...(patch.maxTurnsPerRun !== undefined
                  ? { maxTurnsPerRun: String(patch.maxTurnsPerRun) }
                  : {}),
                ...(patch.maxTokensPerTurn !== undefined
                  ? { maxTokensPerTurn: String(patch.maxTokensPerTurn) }
                  : {}),
              });
              toast.info("Limite sugerido aplicado no rascunho. Revise e clique em Publicar.");
            }}
          />
        </>
      )}

      {canWrite && (
        <PublishBar
          dirty={dirty}
          busy={busy}
          disabled={!dashboard || !draft || !validation?.ok}
          onPublish={() => void handlePublish()}
          onDiscard={() => {
            if (dashboard) setDraft(settingsToDraft(dashboard.settings));
            setDirty(false);
          }}
        />
      )}
    </div>
  );
}
