import { MonitorSmartphone } from "lucide-react";
import { useEffect, useState } from "react";
import {
  type PassElsewhere,
  passElsewhere,
  passElsewhereNotice,
} from "../lib/agent/pass/elsewhere";
import type { ServerPass } from "../lib/agent/pass/serverDriver";
import { getWebHost } from "../lib/webHost";
import { useStore } from "../store";

/**
 * The pass of the open takeoff that another tab or session is driving or left waiting for the
 * plan's approval, followed through the host's subscription (the web only; null elsewhere and
 * while this tab drives a pass itself). The rule is in `lib/agent/pass/elsewhere.ts`.
 */
export function useAgentPassElsewhere(enabled: boolean): PassElsewhere | null {
  const takeoffId = useStore((s) => s.project.id);
  const passActive = useStore((s) => s.agentPassActive);
  // the query needs the agent's permission: do not follow it for who would only be refused
  const allowed = useStore(
    (s) =>
      s.account.status === "signedIn" &&
      !s.account.offline &&
      Boolean(s.agentStatus?.hasPermission && s.agentStatus.enabled),
  );
  const [seen, setSeen] = useState<{ takeoffId: string; pass: ServerPass | null } | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const watch = getWebHost()?.watchActiveAgentPass;
    // nor while this tab drives a pass: there is nothing to tell, and every model call of the
    // pass would come through here
    if (!enabled || !allowed || passActive || !takeoffId || !watch) return;
    const unsubscribe = watch(
      takeoffId,
      (pass) => {
        setSeen({ takeoffId, pass });
        setNow(Date.now());
      },
      () => setSeen(null),
    );
    return () => {
      unsubscribe();
      setSeen(null);
    };
  }, [enabled, allowed, passActive, takeoffId]);

  const pass = seen && seen.takeoffId === takeoffId ? seen.pass : null;
  const elsewhere = passActive ? null : passElsewhere(pass, now);
  const until = elsewhere?.kind === "running" ? elsewhere.until : null;

  // nothing arrives when a pass is simply left there: look again when it would count as abandoned
  useEffect(() => {
    if (until === null) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, until - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [until]);

  return elsewhere;
}

/** One line in the agent panel saying that the pass of this takeoff is somewhere else. */
export function AgentPassElsewhereNotice({ elsewhere }: { elsewhere: PassElsewhere | null }) {
  if (!elsewhere) return null;
  return (
    <div
      role="status"
      className="flex items-start gap-1.5 border-b border-amber-400/70 bg-amber-500/10 px-3 py-1.5 text-[11px] leading-snug text-amber-800"
    >
      <MonitorSmartphone size={12} className="mt-0.5 shrink-0" />
      <span>{passElsewhereNotice(elsewhere)}</span>
    </div>
  );
}
