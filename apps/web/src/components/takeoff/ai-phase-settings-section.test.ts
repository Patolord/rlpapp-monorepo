import { DEFAULT_TAKEOFF_AGENT_SETTINGS } from "@rlpapp/shared/takeoff/agentModels";
import { TAKEOFF_PASS_PHASE_IDS, TAKEOFF_PASS_PHASES } from "@rlpapp/shared/takeoff/agentPass";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import { draftToPhaseOverrides, phaseOverridesToDraft } from "./ai-phase-settings-section";
import { AiSettingsCard, settingsToDraft, validateAiSettingsDraft } from "./ai-settings-card";

describe("ai-phase-settings-section draft", () => {
  test("no overrides: every phase starts on the company default and nothing is published", () => {
    const draft = phaseOverridesToDraft(undefined);
    expect(Object.keys(draft)).toEqual([...TAKEOFF_PASS_PHASE_IDS]);
    for (const id of TAKEOFF_PASS_PHASE_IDS) {
      expect(draft[id]).toEqual({ model: "", effort: "", maxTurnsPerRun: "" });
    }
    expect(draftToPhaseOverrides(draft)).toBeUndefined();

    // the settings the page publishes for a company that touched nothing carry no overrides
    const checked = validateAiSettingsDraft(settingsToDraft(DEFAULT_TAKEOFF_AGENT_SETTINGS));
    expect(checked.ok).toBe(true);
    if (checked.ok) expect("phaseOverrides" in checked.settings).toBe(false);
  });

  test("overrides round-trip through the form", () => {
    const overrides = {
      reading: { model: "claude-haiku-5-5", effort: "low", maxTurnsPerRun: 40 },
      marking: { maxTurnsPerRun: 120 },
    } as const;
    const draft = phaseOverridesToDraft(overrides);
    expect(draft.reading).toEqual({
      model: "claude-haiku-5-5",
      effort: "low",
      maxTurnsPerRun: "40",
    });
    expect(draft.marking).toEqual({ model: "", effort: "", maxTurnsPerRun: "120" });
    expect(draft.planning).toEqual({ model: "", effort: "", maxTurnsPerRun: "" });
    expect(draftToPhaseOverrides(draft)).toEqual(overrides);

    const checked = validateAiSettingsDraft(
      settingsToDraft({ ...DEFAULT_TAKEOFF_AGENT_SETTINGS, phaseOverrides: overrides }),
    );
    expect(checked.ok).toBe(true);
    if (checked.ok) expect(checked.settings.phaseOverrides).toEqual(overrides);
  });

  test("a stored model or effort that left the catalog shows as the company default", () => {
    const draft = phaseOverridesToDraft({
      planning: { model: "modelo-aposentado", effort: "extreme", maxTurnsPerRun: 30 },
    });
    expect(draft.planning).toEqual({ model: "", effort: "", maxTurnsPerRun: "30" });
  });

  test("the turn limit is clamped to the allowed range, and an empty field means the default", () => {
    const base = phaseOverridesToDraft(undefined);
    const turns = (raw: string) =>
      draftToPhaseOverrides({ ...base, checking: { ...base.checking, maxTurnsPerRun: raw } })
        ?.checking?.maxTurnsPerRun;
    expect(turns("")).toBeUndefined();
    expect(turns("   ")).toBeUndefined();
    expect(turns("abc")).toBeUndefined();
    expect(turns("25")).toBe(25);
    expect(turns("25.4")).toBe(25);
    expect(turns("0")).toBe(1);
    expect(turns("9999")).toBe(200);
  });
});

describe("AiSettingsCard: Por fase da passada", () => {
  const render = (canWrite: boolean) =>
    renderToStaticMarkup(
      createElement(AiSettingsCard, {
        draft: settingsToDraft({
          ...DEFAULT_TAKEOFF_AGENT_SETTINGS,
          maxTurnsPerRun: 60,
          phaseOverrides: { marking: { maxTurnsPerRun: 120 } },
        }),
        meta: null,
        canWrite,
        onChange: () => undefined,
      }),
    );

  test("shows one row per phase, with its hint and the company's turn limit as the default", () => {
    const html = render(true);
    expect(html).toContain("Por fase da passada");
    for (const phase of TAKEOFF_PASS_PHASES) {
      expect(html).toContain(`Modelo da fase ${phase.label}`);
      expect(html).toContain(`Esforço da fase ${phase.label}`);
      expect(html).toContain(`Máximo de turnos da fase ${phase.label}`);
    }
    expect(html).toContain("muitas imagens e pouco raciocínio");
    expect(html).toContain("uma auditoria focada");
    // every phase offers the company's 60 turns as the default; marking has its own 120
    expect(html.split('placeholder="Padrão (60)"')).toHaveLength(TAKEOFF_PASS_PHASES.length + 1);
    expect(html).toMatch(/id="ai-phase-marking-turns"[^>]*value="120"/);
    expect(html).toMatch(/id="ai-phase-reading-turns"[^>]*value=""/);
  });

  test("is read-only for who cannot publish the settings", () => {
    // the tag of the field itself: its class names also say "disabled:"
    const turnsField = (html: string) =>
      /<input[^>]*id="ai-phase-reading-turns"[^>]*>/.exec(html)?.[0] ?? "";
    expect(turnsField(render(true))).toContain("ai-phase-reading-turns");
    expect(turnsField(render(true))).not.toMatch(/\sdisabled=""/);
    expect(turnsField(render(false))).toMatch(/\sdisabled=""/);
  });
});
