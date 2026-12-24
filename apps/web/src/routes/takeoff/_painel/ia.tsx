import { api } from "@rlpapp/backend/convex/_generated/api";
import { agentMonthKey } from "@rlpapp/shared/takeoff/agentModels";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation } from "convex/react";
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
import { useStableQuery } from "@/hooks/use-stable-query";

export const Route = createFileRoute("/takeoff/_painel/ia")({
  component: () => (
    <AuthShell>
      <PermissionGate permissions={["takeoff.config"]}>
        <TakeoffIaPage />
      </PermissionGate>
    </AuthShell>
  ),
});

const DIAGNOSTIC_CLOCK_REFRESH_MS = 60_000;

function TakeoffIaPage() {
  const [now, setNow] = useState(() => Date.now());
  const currentMonth = useMemo(() => agentMonthKey(now), [now]);
  const [selectedMonth, setSelectedMonth] = useState(currentMonth);
  const currentMonthRef = useRef(currentMonth);
  currentMonthRef.current = currentMonth;
  const lastClockSyncRef = useRef(now);
  const hasRunning = useRef(false);

  // Advance the diagnostic clock every minute while visible so `running` runs
  // transition to `stalled` without reloading, and keep the Brasília month
  // anchor synchronized separately across month rollovers. Each new `now`
  // downloads the whole dashboard again, so it only moves with runs in progress.
  useEffect(() => {
    const syncClock = (force: boolean) => {
      const liveNow = Date.now();
      const liveMonth = agentMonthKey(liveNow);
      const monthChanged = liveMonth !== currentMonthRef.current;
      const clockStale = liveNow - lastClockSyncRef.current >= DIAGNOSTIC_CLOCK_REFRESH_MS;
      if (!force && !monthChanged && !clockStale) return;
      if (!monthChanged && !hasRunning.current) return;

      lastClockSyncRef.current = liveNow;
      setNow(liveNow);
      if (monthChanged) {
        const prevMonth = currentMonthRef.current;
        setSelectedMonth((prev) => (prev === prevMonth ? liveMonth : prev));
      }
    };
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === "visible") syncClock(true);
    }, DIAGNOSTIC_CLOCK_REFRESH_MS);
    const onFocusOrVisibility = () => {
      if (document.visibilityState === "visible") syncClock(false);
    };
    window.addEventListener("focus", onFocusOrVisibility);
    document.addEventListener("visibilitychange", onFocusOrVisibility);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener("focus", onFocusOrVisibility);
      document.removeEventListener("visibilitychange", onFocusOrVisibility);
    };
  }, []);

  const monthOptions = useMemo(() => recentMonthOptions(currentMonth), [currentMonth]);

  const dashboard = useStableQuery(api.takeoffAgent.getDashboard, {
    month: selectedMonth,
    now,
  });
  hasRunning.current = (dashboard?.diagnostics.running ?? 0) > 0;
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
