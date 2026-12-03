/**
 * The reading phase of a pass run on the server, bound to the running app: the open takeoff and
 * its PDFs, the signed-in user's backend calls, the line the agent panel shows and the takeoff
 * saved once the server's reading is on it. The steps themselves are in
 * lib/agent/pass/serverReading.ts; `runAgentPass` calls this between starting the backend's
 * pass and running its phases.
 */
import { appContext } from "../lib/agent/appContext";
import { setReadingNotice } from "../lib/agent/pass/readingProgress";
import {
  readOnServer,
  type ServerReadingOutcome,
  wantsServerReading,
} from "../lib/agent/pass/serverReading";
import { serverReadingApi } from "../lib/agent/pass/serverReadingApi";
import { isWebMode } from "../lib/webHost";
import { getActiveWebWorkspace, saveWebWorkspace } from "../lib/webWorkspace";
import type { State } from "./index";

/**
 * Whether the pass about to start asks for the reading on the server: only on the web, with the
 * company's setting on (it comes with the agent's status) and the reading not begun yet. The
 * desktop app, the editor outside the dashboard and a pass that goes on never ask.
 */
export function agentWantsServerReading(get: () => State): boolean {
  return (
    isWebMode() && wantsServerReading(get().project, get().agentStatus?.serverReading === true)
  );
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** How the server's reading went, in one line for the user. */
export function serverReadingLine(outcome: Exclude<ServerReadingOutcome, { kind: "not_asked" }>) {
  if (outcome.kind === "not_used") {
    return `Leitura no servidor não usada: ${outcome.reason}. O agente lê as plantas neste navegador.`;
  }
  const done = `${count(outcome.read, "página lida", "páginas lidas")} no servidor, ${count(outcome.entries, "item", "itens")} no inventário`;
  if (outcome.closed) return `Leitura concluída: ${done}. O agente segue para o plano.`;
  return outcome.unread > 0
    ? `Leitura no servidor: ${done}. O agente lê neste navegador ${count(outcome.unread, "página que faltou", "páginas que faltaram")}.`
    : `Leitura no servidor: ${done}. O agente confere e fecha a leitura neste navegador.`;
}

/**
 * Send the sheets, wait for the server and apply what it read; whatever is left is the reading
 * conversation's. Throws what ends the pass: the user's Stop (`PassAbortedError`) and a backend
 * that does not answer.
 */
export async function runAgentServerReading(
  get: () => State,
  passId: string,
  signal: AbortSignal,
  sameTakeoff: () => boolean,
): Promise<void> {
  // On the web the takeoff is what a reloaded page comes back to: saved here, a reload does
  // not send the sheets (and pay for them) a second time.
  const save = async () => {
    if (isWebMode() && sameTakeoff() && getActiveWebWorkspace() && get().dirty) {
      await saveWebWorkspace({ silent: true }).catch(() => false);
    }
  };
  setReadingNotice(null);
  let outcome: ServerReadingOutcome;
  try {
    outcome = await readOnServer({
      api: serverReadingApi,
      passId,
      ctx: appContext,
      signal,
      sameTakeoff,
      onProgress: setReadingNotice,
    });
  } catch (e) {
    setReadingNotice(null);
    if (!signal.aborted) await save();
    throw e;
  }
  if (outcome.kind === "not_asked") {
    setReadingNotice(null);
    return;
  }
  const text = serverReadingLine(outcome);
  setReadingNotice({ stage: "ended", text, warning: outcome.kind === "not_used" });
  get().setStatus(text);
  await save();
}
