import clsx from "clsx";
import { CloudUpload, Loader2, TriangleAlert } from "lucide-react";
import { useEffect, useSyncExternalStore } from "react";
import {
  readingNotice,
  readingNoticeText,
  setReadingNotice,
  subscribeReadingNotice,
} from "../lib/agent/pass/readingProgress";
import { useStore } from "../store";

/**
 * One line in the agent panel for the reading run on the server: the sheets being sent, the
 * server reading them, and how it went (or why the reading stayed in the browser). Shown only
 * while a pass runs here; nothing is rendered where the server reading is not used.
 */
export function AgentReadingNotice() {
  const notice = useSyncExternalStore(subscribeReadingNotice, readingNotice, readingNotice);
  const passActive = useStore((s) => s.agentPassActive);

  // the line is about the pass that just ran: it leaves with it
  useEffect(() => {
    if (!passActive) setReadingNotice(null);
  }, [passActive]);

  if (!notice || !passActive) return null;
  const waiting = notice.stage !== "ended";
  const warning = notice.stage === "ended" && notice.warning;
  return (
    <div
      role="status"
      className={clsx(
        "flex items-start gap-1.5 border-b px-3 py-1.5 text-[11px] leading-snug",
        warning
          ? "border-amber-400/70 bg-amber-500/10 text-amber-800"
          : "border-neutral-700 bg-neutral-800/60 text-neutral-300",
      )}
    >
      {warning ? (
        <TriangleAlert size={12} className="mt-0.5 shrink-0" />
      ) : waiting ? (
        <Loader2 size={12} className="mt-0.5 shrink-0 animate-spin" />
      ) : (
        <CloudUpload size={12} className="mt-0.5 shrink-0" />
      )}
      <span>{readingNoticeText(notice)}</span>
    </div>
  );
}
