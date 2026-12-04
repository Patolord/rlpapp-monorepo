import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptyProject, type Project } from "../lib/types";

const mocks = vi.hoisted(() => ({
  startAgentRunAsUser: vi.fn(),
  finishAgentRunAsUser: vi.fn(),
  runTakeoffAgentTurn: vi.fn(),
}));

vi.mock("../lib/account/convex", () => ({
  fetchAgentStatusAsUser: vi.fn().mockResolvedValue(null),
  startAgentRunAsUser: mocks.startAgentRunAsUser,
  finishAgentRunAsUser: mocks.finishAgentRunAsUser,
  reportAgentReviewStatsAsUser: vi.fn().mockResolvedValue(undefined),
  refusalMessage: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));

vi.mock("../lib/agent/llm/transcript", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/agent/llm/transcript")>();
  return {
    ...actual,
    loadAgentTranscript: vi.fn(async (key: string) => actual.emptyTranscript(key)),
    saveAgentTranscript: vi.fn().mockResolvedValue(undefined),
  };
});

vi.mock("../lib/agent/llm/run", () => ({
  runTakeoffAgentTurn: mocks.runTakeoffAgentTurn,
  createProxyAnthropicModel: vi.fn(),
}));

import { appContext, saveAgentViews } from "../lib/agent/appContext";
import type { AgentContext } from "../lib/agent/context";
import { useStore } from "./index";

const PAGE = { w: 1000, h: 800 };
const WHOLE = { x: 0, y: 0, w: 1000, h: 800 };
const LEFT = { x: 0, y: 0, w: 450, h: 800 };

/** A takeoff of two drawings with a pass under way. */
function open(patch: Partial<Project> = {}) {
  useStore.getState().resetProject({
    ...emptyProject(),
    id: "proj-a",
    name: "Obra A",
    drawings: [
      { id: "d1", path: "cloud://a", name: "planta.pdf", pages: [{ scale: null }] },
      { id: "d2", path: "cloud://b", name: "corte.pdf", pages: [{ scale: null }] },
    ],
    activeDrawingId: "d1",
    aiWorkflow: { inventory: [] },
    ...patch,
  });
}

const seen = (drawingId: string) => appContext.seen.coverage(drawingId, 0, PAGE).seen;
const viewed = () => Object.keys(useStore.getState().project.aiWorkflow?.viewed ?? {});

/** Both drawings read whole, and the reading written into the takeoff. */
function readBoth() {
  appContext.seen.record("d1", 0, WHOLE, 2, PAGE);
  appContext.seen.record("d2", 0, WHOLE, 2, PAGE);
  saveAgentViews();
}

describe("what the agent read, in the open takeoff", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    open();
  });

  it("is written at the end of a turn with no undo step, and marks the takeoff unsaved", () => {
    appContext.seen.record("d1", 0, LEFT, 2, PAGE);
    expect(useStore.getState().dirty).toBe(false);
    saveAgentViews();
    const s = useStore.getState();
    expect(viewed()).toEqual(["d1"]);
    expect(s.past).toHaveLength(0);
    expect(s.dirty).toBe(true);
    // nothing new seen: the takeoff is left alone
    s.markSaved();
    saveAgentViews();
    expect(useStore.getState().project).toBe(s.project);
    expect(useStore.getState().dirty).toBe(false);
  });

  it("waits in memory while no pass is under way", () => {
    open({ aiWorkflow: undefined });
    appContext.seen.record("d1", 0, WHOLE, 2, PAGE);
    saveAgentViews();
    expect(useStore.getState().project.aiWorkflow).toBeUndefined();
    expect(useStore.getState().dirty).toBe(false);
    expect(seen("d1")).toBe(1);
  });

  it("is another takeoff's once another is opened, and this one's again when it comes back", () => {
    readBoth();
    const first = useStore.getState().project;
    // seen and not written yet when the takeoff is replaced
    appContext.seen.record("d1", 0, WHOLE, 2, PAGE);
    open({ id: "proj-b", aiWorkflow: { inventory: [] } });
    expect(seen("d1")).toBe(0);
    saveAgentViews();
    expect(useStore.getState().project.aiWorkflow).toEqual({ inventory: [] });

    useStore.getState().resetProject(JSON.parse(JSON.stringify(first)));
    expect(seen("d1")).toBe(1);
    expect(seen("d2")).toBe(1);
  });

  it("leaves with a removed drawing, in the same undo step", () => {
    readBoth();
    useStore.getState().removeDrawing("d1");
    expect(viewed()).toEqual(["d2"]);
    expect(seen("d2")).toBe(1);
    useStore.getState().undo();
    expect(viewed()).toEqual(["d1", "d2"]);
    expect(seen("d1")).toBe(1);
  });

  it("leaves when the drawing's PDF is replaced by a revision", () => {
    readBoth();
    // seen on the old PDF and not written yet
    appContext.seen.record("d1", 0, LEFT, 2, PAGE);
    useStore.getState().replaceDrawing("d1", "cloud://a-rev-b", [0], [null], 1);
    expect(viewed()).toEqual(["d2"]);
    expect(seen("d1")).toBe(0);
    saveAgentViews();
    expect(viewed()).toEqual(["d2"]);
  });

  it("leaves when the drawing is pointed at another file", () => {
    readBoth();
    useStore.getState().updateDrawing("d2", { path: "cloud://other" });
    expect(viewed()).toEqual(["d1"]);
  });

  it("leaves when the pass is closed", () => {
    readBoth();
    useStore.getState().endAgentPass();
    expect(useStore.getState().project.aiWorkflow).toBeUndefined();
    expect(seen("d1")).toBe(0);
  });
});

describe("a turn of the built-in agent", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    open();
    useStore.setState({
      account: {
        status: "signedIn",
        offline: false,
        user: { id: "u1", name: "Ana", email: "ana@rlp.com", roles: ["takeoff"], permissions: [] },
      } as never,
      agentRunning: false,
      agentError: null,
    });
    mocks.startAgentRunAsUser.mockResolvedValue({
      runId: "run_1",
      model: "claude-opus-5-5",
      effort: "high",
      maxTurnsPerRun: 10,
      maxTokensPerTurn: 4096,
      promptVersion: "v1",
    });
    mocks.finishAgentRunAsUser.mockResolvedValue(undefined);
  });

  it("ends with what the agent saw in the takeoff, ready to be saved", async () => {
    // a model that looks at the sheet and stops, with no pass tool to carry the pictures
    mocks.runTakeoffAgentTurn.mockImplementation(async ({ ctx }: { ctx: AgentContext }) => {
      ctx.seen.record("d1", 0, WHOLE, 2, PAGE);
      return { text: "Li a planta.", steps: 1, aborted: false };
    });
    await useStore.getState().sendAgentMessage("Leia a planta");
    const s = useStore.getState();
    expect(viewed()).toEqual(["d1"]);
    expect(s.dirty).toBe(true);
    expect(s.past).toHaveLength(0);
    // what a reloaded page gets back
    s.resetProject(JSON.parse(JSON.stringify(s.project)));
    expect(seen("d1")).toBe(1);
  });
});
