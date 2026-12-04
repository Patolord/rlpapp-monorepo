import type { AgentContext } from "../lib/agent/context";
import { ToolError } from "../lib/agent/toolTypes";

/**
 * Wraps an `AgentContext` so every read, PDF render, and project mutation fails
 * with `ToolError` if the user switches or replaces the open takeoff mid-run.
 */
export function bindAgentContextToProject(
  base: AgentContext,
  isStillOriginProject: () => boolean,
): AgentContext {
  const assertOrigin = () => {
    if (!isStillOriginProject()) {
      throw new ToolError(
        "O takeoff foi trocado durante a execução do agente; a operação foi cancelada para evitar alterar outro projeto.",
      );
    }
  };
  return {
    seen: base.seen,
    project: () => {
      assertOrigin();
      return base.project();
    },
    commit: (mutate) => {
      assertOrigin();
      base.commit((p) => {
        assertOrigin();
        return mutate(p);
      });
    },
    catalog: () => {
      assertOrigin();
      return base.catalog();
    },
    async doc(drawing) {
      assertOrigin();
      const d = await base.doc(drawing);
      assertOrigin();
      return {
        sizes: d.sizes,
        text: async (page) => {
          assertOrigin();
          const res = await d.text(page);
          assertOrigin();
          return res;
        },
        view: async (page, region, opts) => {
          assertOrigin();
          const res = await d.view(page, region, opts);
          assertOrigin();
          return res;
        },
        detectRoom: async (page, seed, opts) => {
          assertOrigin();
          const res = await d.detectRoom(page, seed, opts);
          assertOrigin();
          return res;
        },
        findSimilar: async (page, box, minScore) => {
          assertOrigin();
          const res = await d.findSimilar(page, box, minScore);
          assertOrigin();
          return res;
        },
        lines: async (page) => {
          assertOrigin();
          const res = await d.lines(page);
          assertOrigin();
          return res;
        },
      };
    },
    async documentText(document) {
      assertOrigin();
      const text = await base.documentText(document);
      assertOrigin();
      return text;
    },
    activePage: () => {
      assertOrigin();
      return base.activePage();
    },
    memory: () => {
      assertOrigin();
      return base.memory();
    },
    proposeMemory: (input) => {
      assertOrigin();
      return base.proposeMemory(input);
    },
    notify: (message) => {
      if (isStillOriginProject()) base.notify?.(message);
    },
    autoApprovePlan: () => base.autoApprovePlan(),
    // only the built-in agent's run is bound to a project this way
    origin: "builtin",
  };
}
