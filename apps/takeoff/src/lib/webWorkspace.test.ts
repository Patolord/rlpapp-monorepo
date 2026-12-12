import { describe, expect, test } from "vitest";

import {
  overlayWorkspaceIdentity,
  overlayWorkspaceText,
  WORKSPACE_TEXT_LIMITS,
} from "./webWorkspace";

describe("overlayWorkspaceText", () => {
  test("preserva o valor salvo quando o workspace só tem a versão truncada", () => {
    const saved = "P".repeat(81);
    const fromWorkspace = saved.slice(0, WORKSPACE_TEXT_LIMITS.proposalNumber);
    expect(overlayWorkspaceText(saved, fromWorkspace, WORKSPACE_TEXT_LIMITS.proposalNumber)).toBe(
      saved,
    );
  });

  test("aplica uma edição real do workspace", () => {
    expect(overlayWorkspaceText("PROP-001", "PROP-002", 80)).toBe("PROP-002");
  });
});

describe("overlayWorkspaceIdentity", () => {
  const workspace = {
    externalId: "ws-id",
    name: "Obra",
    client: "Cliente",
    site: "Site",
    proposalNumber: "PROP",
    estimator: "Ana",
    system: "VRF",
  };

  test("não troca o id salvo pelo externalId do workspace", () => {
    const overlaid = overlayWorkspaceIdentity({ ...workspace, id: "saved-id" }, workspace);
    expect(overlaid.id).toBe("saved-id");
    expect(overlaid.name).toBe("Obra");
  });

  test("usa o externalId só quando o JSON ainda não tem id", () => {
    const overlaid = overlayWorkspaceIdentity({ ...workspace, id: "", name: "" }, workspace);
    expect(overlaid.id).toBe("ws-id");
    expect(overlaid.name).toBe("Obra");
  });
});
