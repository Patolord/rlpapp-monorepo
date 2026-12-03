import { beforeEach, describe, expect, it, vi } from "vitest";
import { readingNotice, setReadingNotice } from "../lib/agent/pass/readingProgress";
import { PassServerError } from "../lib/agent/pass/serverDriver";
import type { ServerReadingDeps, ServerReadingOutcome } from "../lib/agent/pass/serverReading";
import { emptyProject, type Project } from "../lib/types";
import type { State } from "./index";

const mocks = vi.hoisted(() => ({
  web: { on: true },
  readOnServer: vi.fn(),
  saveWebWorkspace: vi.fn(),
}));

vi.mock("../lib/webHost", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/webHost")>();
  return { ...actual, isWebMode: () => mocks.web.on };
});
vi.mock("../lib/webWorkspace", () => ({
  getActiveWebWorkspace: () => ({ id: "ws1", revision: 1 }),
  saveWebWorkspace: mocks.saveWebWorkspace,
}));
// the app's own context and backend calls are not this test's: only what is done around them
vi.mock("../lib/agent/appContext", () => ({ appContext: {} }));
vi.mock("../lib/agent/pass/serverReadingApi", () => ({ serverReadingApi: {} }));
vi.mock("../lib/agent/pass/serverReading", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/agent/pass/serverReading")>();
  return { ...actual, readOnServer: mocks.readOnServer };
});

import {
  agentWantsServerReading,
  runAgentServerReading,
  serverReadingLine,
} from "./agentServerReading";

const project = (): Project => ({
  ...emptyProject(),
  drawings: [{ id: "d1", path: "a.pdf", name: "planta.pdf", pages: [] }],
  aiWorkflow: { inventory: [] },
});

function app(over: { serverReading?: boolean; dirty?: boolean } = {}) {
  const status: string[] = [];
  const state = {
    project: project(),
    dirty: over.dirty ?? true,
    agentStatus: { serverReading: over.serverReading ?? true },
    setStatus: (text: string) => status.push(text),
  };
  return { get: () => state as unknown as State, status };
}

const reads = (outcome: ServerReadingOutcome | Error) =>
  mocks.readOnServer.mockImplementation(async (deps: ServerReadingDeps) => {
    deps.onProgress?.({ stage: "uploading", done: 1, total: 3 });
    if (outcome instanceof Error) throw outcome;
    return outcome;
  });

describe("the reading on the server in the running app", () => {
  beforeEach(() => {
    mocks.web.on = true;
    mocks.readOnServer.mockReset();
    mocks.saveWebWorkspace.mockReset().mockResolvedValue(true);
    setReadingNotice(null);
  });

  it("is asked for only on the web, with the company's setting on", () => {
    expect(agentWantsServerReading(app().get)).toBe(true);
    expect(agentWantsServerReading(app({ serverReading: false }).get)).toBe(false);
    // the desktop app and the editor outside the dashboard never ask
    mocks.web.on = false;
    expect(agentWantsServerReading(app().get)).toBe(false);
  });

  it("says how the reading went, in the panel and the status bar, and saves the takeoff", async () => {
    const { get, status } = app();
    reads({ kind: "applied", read: 3, unread: 0, entries: 12, closed: true });
    await runAgentServerReading(get, "pass1", new AbortController().signal, () => true);
    const line =
      "Leitura concluída: 3 páginas lidas no servidor, 12 itens no inventário. O agente segue para o plano.";
    expect(status).toEqual([line]);
    expect(readingNotice()).toEqual({ stage: "ended", text: line, warning: false });
    expect(mocks.saveWebWorkspace).toHaveBeenCalledTimes(1);
  });

  it("says why the reading stayed in the browser", async () => {
    const { get, status } = app();
    reads({ kind: "not_used", reason: "o envio da página 2 de planta.pdf falhou" });
    await runAgentServerReading(get, "pass1", new AbortController().signal, () => true);
    expect(status).toEqual([
      "Leitura no servidor não usada: o envio da página 2 de planta.pdf falhou. O agente lê as plantas neste navegador.",
    ]);
    expect(readingNotice()).toMatchObject({ stage: "ended", warning: true });
  });

  it("says what is left for the browser when the server read part of the sheets", () => {
    expect(
      serverReadingLine({ kind: "applied", read: 1, unread: 2, entries: 1, closed: false }),
    ).toBe(
      "Leitura no servidor: 1 página lida no servidor, 1 item no inventário. O agente lê neste navegador 2 páginas que faltaram.",
    );
    expect(
      serverReadingLine({ kind: "applied", read: 4, unread: 0, entries: 0, closed: false }),
    ).toContain("O agente confere e fecha a leitura neste navegador.");
  });

  it("says nothing for a pass that does not read on the server", async () => {
    const { get, status } = app({ dirty: false });
    reads({ kind: "not_asked" });
    await runAgentServerReading(get, "pass1", new AbortController().signal, () => true);
    expect(status).toEqual([]);
    expect(readingNotice()).toBeNull();
    expect(mocks.saveWebWorkspace).not.toHaveBeenCalled();
  });

  it("clears the progress when the reading ends the pass, keeping what it left on the takeoff", async () => {
    const { get } = app();
    reads(new PassServerError("A leitura no servidor não terminou a tempo."));
    await expect(
      runAgentServerReading(get, "pass1", new AbortController().signal, () => true),
    ).rejects.toBeInstanceOf(PassServerError);
    expect(readingNotice()).toBeNull();
    // the takeoff now says the server was tried: saved, a reload does not send the sheets again
    expect(mocks.saveWebWorkspace).toHaveBeenCalledTimes(1);

    // stopped by the user: nothing to save, the pass is ended by the store
    const stop = new AbortController();
    stop.abort();
    mocks.saveWebWorkspace.mockClear();
    await expect(runAgentServerReading(get, "pass1", stop.signal, () => true)).rejects.toThrow();
    expect(mocks.saveWebWorkspace).not.toHaveBeenCalled();
  });
});
