/**
 * Ductwork (Rede de Dutos — NBR 16401) tools for the AI agent: inspect networks and calculated
 * bills, create duct networks, draw/batch rectangular sheet-metal duct runs, edit run specs and
 * configure NBR 16401 parameters.
 */
import {
  DEFAULT_DUCT_SETTINGS,
  type DuctFlange,
  type DuctInner,
  type DuctInsulation,
  type DuctNorma,
  type DuctSettings,
  type DuctSpec,
  ductLabel,
  FLANGE_LABELS,
  gaugeName,
  INNER_LABELS,
  INSULATION_LABELS,
  NORMA_LABELS,
  settingsForNorma,
} from "@rlpapp/shared/engenharia/ducts";
import { stageAiProposal } from "../aiProposals";
import { mergeCatalog } from "../catalog";
import { ductBillFor, ductNetworks, ductRunsByNetwork, newDuctNetwork } from "../ductItems";
import { locationIdOf, measurementQty, NO_LOCATION, pageScale } from "../quantities";
import { foldName } from "../text";
import { DISCIPLINE_SUGGESTIONS, locationOf, type Measurement, newId } from "../types";
import { toBaseUnit } from "../units";
import {
  DRAWING_SCHEMA,
  num,
  oneOf,
  optBool,
  optNum,
  optStr,
  PAGE_SCHEMA,
  POINT_SCHEMA,
  points,
  str,
  stringList,
} from "./args";
import { centreDuct, SnapTally, snapSource } from "./drawnLines";
import { disciplineFor, disciplineOptions } from "./edits";
import { assertLocationKept, assertOnPage, editOnDrawing, resolvePage } from "./target";
import { type AgentTool, json, r1, ToolError } from "./toolTypes";
import {
  LOCATION_ID_CREATE_SCHEMA,
  LOCATION_ID_UPDATE_SCHEMA,
  parseLocationOverrideForCreate,
  parseLocationOverrideForUpdate,
  REASON_SCHEMA,
} from "./updateTools";

const NO_SCALE_TO_CENTRE =
  "off: this page has no scale, so the duct's drawn width is unknown and the runs are where you put them";
const NOT_CENTRED =
  "No pair of drawn sides one section side apart runs beside these legs: they stay where you put them. Check them on view_page (is the section right, is the run inside the duct's two lines?).";

const INSULATIONS: readonly DuctInsulation[] = ["S", "L", "I", "P", "T"];
const INNERS: readonly DuctInner[] = ["S", "B", "F"];
const FLANGES: readonly DuctFlange[] = ["S", "P", "C"];
const NORMAS: readonly DuctNorma[] = [1, 2, 3];

function normalizeDuctSpec(spec: DuctSpec): DuctSpec {
  return {
    a: Math.max(spec.a, spec.b),
    b: Math.min(spec.a, spec.b),
    insulation: spec.insulation,
    inner: spec.inner,
    flange: spec.flange,
    rechapeado: spec.rechapeado,
    paintRechap: spec.rechapeado && spec.paintRechap,
  };
}

function parseDuctNorma(args: Record<string, unknown>, key: string): DuctNorma | undefined {
  const v = args[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "number" || !NORMAS.includes(v as DuctNorma)) {
    throw new ToolError(`"${key}" must be 1 (ABNT), 2 (ABNT v.2008) or 3 (ABNT c/ reforço TR)`);
  }
  return v as DuctNorma;
}

const getDuctSummary: AgentTool = {
  name: "get_duct_summary",
  title: "Resumo de dutos",
  description:
    "Inspect rectangular sheet-metal ductwork (NBR 16401): current norma and allowances, every duct network (Rede de dutos) with its measured runs (section, gauge, insulation, lining, flange, length), and the computed sheet-metal bill of materials (kg per gauge, insulation, flanges, supports, material and labour totals).",
  inputSchema: { type: "object", properties: {} },
  readOnly: true,
  async run(_args, ctx) {
    const project = ctx.project();
    const catalog = ctx.catalog();
    const merged = mergeCatalog(catalog);
    const settings: DuctSettings = project.duct ?? DEFAULT_DUCT_SETTINGS;
    const byNetwork = ductRunsByNetwork(project);
    const networks = ductNetworks(project).map((net) => {
      const calcRuns = byNetwork.get(net.id) ?? [];
      const bill = ductBillFor(
        project,
        merged,
        net,
        calcRuns,
        catalog.gaugeWeights,
        catalog.labor.ductPerKg,
      );
      const runs = project.measurements
        .filter((m) => m.itemId === net.id && m.duct)
        .map((m) => {
          const spec = m.duct as DuctSpec;
          const scale = pageScale(project, m.drawingId, m.page);
          const planLen = measurementQty(m, "linear", scale);
          const totalLen =
            planLen === null ? null : r1((planLen + (m.vertical ?? 0)) * (m.repeat ?? 1));
          const locId = locationIdOf(project, m, "linear");
          return {
            id: m.id,
            drawing: m.drawingId,
            page: m.page + 1,
            location_id: locId || null,
            location: locId === NO_LOCATION ? null : (locationOf(project, locId)?.name ?? null),
            ...(m.locationId !== undefined ? { location_override: true } : {}),
            section: ductLabel(spec),
            a: spec.a,
            b: spec.b,
            gauge: gaugeName(spec.a, settings.norma, settings.gaugeLimits),
            insulation: spec.insulation,
            inner: spec.inner,
            flange: spec.flange,
            rechapeado: spec.rechapeado,
            paint_rechap: spec.paintRechap,
            length: totalLen,
            ...(m.vertical ? { vertical: r1(m.vertical) } : {}),
            ...(m.repeat ? { repeat: m.repeat } : {}),
            ...(m.label ? { label: m.label } : {}),
            ...(m.ai ? { ai: m.ai } : {}),
          };
        });
      return {
        id: net.id,
        name: net.name,
        discipline: net.system || project.system,
        run_count: runs.length,
        total_length_m: r1(calcRuns.reduce((sum, r) => sum + r.length, 0)),
        material_total: bill.totals.material,
        labor_total: bill.totals.labor,
        bill_rows: bill.rows.map((r) => ({
          name: r.name,
          group: r.group,
          unit: r.unit,
          qty: r.qty,
        })),
        runs,
      };
    });

    return json({
      settings: {
        norma: settings.norma,
        norma_label: NORMA_LABELS[settings.norma],
        insul_thickness_mm: settings.insulThickness,
        flange_spacing_m: settings.flangeSpacing,
        rechap_thickness_mm: settings.rechapThickness,
        sheet_slack_pct: settings.sheetSlackPct,
        insul_slack_pct: settings.insulSlackPct,
        supports_pct: settings.supportsPct,
      },
      legend: {
        insulation: INSULATION_LABELS,
        inner: INNER_LABELS,
        flange: FLANGE_LABELS,
      },
      networks,
    });
  },
};

const createDuctNetwork: AgentTool = {
  name: "create_duct_network",
  title: "Criar rede de dutos",
  description:
    'Create a rectangular sheet-metal duct network ("Rede de dutos", NBR 16401) as a budget item (1 cj, priced automatically from its duct runs). Use one network per duct system (e.g. "Rede de dutos — Insuflamento" on "Pressurização de Escadas", "Rede de dutos — Exaustão" on "Exaustão"). Calling again with the same name returns the existing network. Use add_duct_runs next to trace its sections. Flexible round ducts remain regular catalog items via create_item.',
  inputSchema: {
    type: "object",
    properties: {
      name: {
        type: "string",
        description: 'Network name in Portuguese, e.g. "Rede de dutos — Exaustão".',
      },
      discipline: {
        type: "string",
        description: `Budget tab: ${DISCIPLINE_SUGGESTIONS.map((d) => `"${d}"`).join(", ")}, or a tab the takeoff already has.`,
      },
    },
  },
  readOnly: false,
  async run(args, ctx) {
    const project = ctx.project();
    const askedName = optStr(args, "name");
    const existing = askedName
      ? ductNetworks(project).find((n) => foldName(n.name) === foldName(askedName))
      : undefined;
    if (existing) {
      return json({
        network_id: existing.id,
        name: existing.name,
        discipline: existing.system || project.system,
        created: false,
      });
    }
    const system = disciplineFor(project, optStr(args, "discipline"), undefined, undefined);
    if (system === null) {
      throw new ToolError(
        `Pass "discipline": the budget tab this duct network goes on. Options: ${disciplineOptions(project).join(", ")}.`,
      );
    }
    let createdItem = newDuctNetwork(project, askedName, system);
    ctx.commit((p) => {
      createdItem = { ...newDuctNetwork(p, askedName, system), byAgent: true };
      return { ...p, items: [...p.items, createdItem] };
    });
    ctx.notify(`IA: rede de dutos criada: ${createdItem.name}`);
    return json({
      network_id: createdItem.id,
      name: createdItem.name,
      discipline: createdItem.system || project.system,
      created: true,
    });
  },
};

const addDuctRuns: AgentTool = {
  name: "add_duct_runs",
  title: "Marcar dutos retangulares",
  description:
    'Trace one or more rectangular sheet-metal duct runs on a page as suggestions for review, computing NBR 16401 sheet gauges, insulation, flanges, supports and labour automatically. Each run has a polyline (points, min 2), section sides a and b in cm (e.g. 40×25), external insulation ("S" none, "L" manta lã de vidro, "I" isopor, "P" placa lã de vidro, "T" pintura), internal lining ("S" none, "B" bidim, "F" flexiliner), flange ("S" none, "P" Powermatic, "C" cantoneira), optional rechapeado/paint_rechap, and optional vertical rise/drop in metres. A duct is drawn as its two sides: when the page has a scale, each leg of your polyline is moved sideways onto the middle of the two drawn lines one section side apart (a or b) around it, so put the points inside the duct, near its middle; centring in the result lists the legs that found no such pair, to check.',
  inputSchema: {
    type: "object",
    properties: {
      network_id: {
        type: "string",
        description: "Duct network id from create_duct_network, get_duct_summary or get_takeoff.",
      },
      drawing: DRAWING_SCHEMA,
      page: PAGE_SCHEMA,
      snap: {
        type: "boolean",
        description:
          "Centre each leg between the duct's two drawn sides (default true). Pass false only for a duct the sheet does not draw.",
      },
      runs: {
        type: "array",
        minItems: 1,
        description: "Rectangular duct segments to add on this page.",
        items: {
          type: "object",
          properties: {
            points: {
              type: "array",
              items: POINT_SCHEMA,
              minItems: 2,
              description: "Polyline along the duct centreline in page points.",
            },
            a: { type: "number", minimum: 1, description: "Width / side 1 in cm (e.g. 40)." },
            b: { type: "number", minimum: 1, description: "Height / side 2 in cm (e.g. 25)." },
            insulation: {
              type: "string",
              enum: INSULATIONS,
              description:
                'External insulation: "S" sem (default), "L" manta lã de vidro, "I" isopor, "P" placa lã de vidro, "T" pintura.',
            },
            inner: {
              type: "string",
              enum: INNERS,
              description: 'Internal lining: "S" sem (default), "B" bidim, "F" flexiliner.',
            },
            flange: {
              type: "string",
              enum: FLANGES,
              description: 'Flange: "P" Powermatic (default), "C" cantoneira, "S" sem flange.',
            },
            rechapeado: {
              type: "boolean",
              description: "External sheet-metal jacketing over insulation (default false).",
            },
            paint_rechap: {
              type: "boolean",
              description: "Paint on the rechapeamento (only when rechapeado is true).",
            },
            vertical: {
              type: "number",
              minimum: 0,
              description: "Extra vertical length (riser/drop) in project units (m).",
            },
            repeat: {
              type: "integer",
              minimum: 1,
              description: "Multiplier for identical floors/wings (default 1).",
            },
            label: { type: "string", description: "Optional short label shown on the drawing." },
            location_id: LOCATION_ID_CREATE_SCHEMA,
          },
          required: ["points", "a", "b"],
        },
      },
    },
    required: ["network_id", "runs"],
  },
  readOnly: false,
  async run(args, ctx) {
    const networkId = str(args, "network_id");
    const target = await resolvePage(args, ctx);
    const project = ctx.project();
    const network = project.items.find((i) => i.id === networkId && i.derived === "duct");
    if (!network) {
      throw new ToolError(
        `No duct network with id "${networkId}". Call create_duct_network or get_duct_summary.`,
      );
    }
    const rawRuns = args.runs;
    if (!Array.isArray(rawRuns) || rawRuns.length === 0) {
      throw new ToolError('"runs" must be a non-empty list of duct runs.');
    }
    const parsed = rawRuns.map((entry, idx) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        throw new ToolError(`runs[${idx}] must be an object.`);
      }
      const r = entry as Record<string, unknown>;
      const pts = points(r, "points", 2);
      assertOnPage(pts, target.size);
      const a = num(r, "a", { min: 1, max: 1000 });
      const b = num(r, "b", { min: 1, max: 1000 });
      const insulation = r.insulation === undefined ? "S" : oneOf(r, "insulation", INSULATIONS);
      const inner = r.inner === undefined ? "S" : oneOf(r, "inner", INNERS);
      const flange = r.flange === undefined ? "P" : oneOf(r, "flange", FLANGES);
      const rechapeado = optBool(r, "rechapeado") ?? false;
      const paintRechap = optBool(r, "paint_rechap") ?? false;
      const vertical = optNum(r, "vertical", { min: 0 });
      const repeat = optNum(r, "repeat", { min: 1, max: 10_000 });
      const label = optStr(r, "label");
      const locationId = parseLocationOverrideForCreate(r, project);
      const spec = normalizeDuctSpec({
        a,
        b,
        insulation,
        inner,
        flange,
        rechapeado,
        paintRechap,
      });
      return { pts, spec, vertical, repeat, label, locationId };
    });

    // a duct is drawn as its two sides: each leg goes midway between them, not onto one
    const src = await snapSource(args, target.doc, target.page);

    // the scale (the duct's drawn width) and the location are read from the takeoff this edit
    // changes, which may not be the one before the page's lines were read
    const made = editOnDrawing(ctx, target.drawingId, (p) => {
      if (!p.items.some((i) => i.id === networkId && i.derived === "duct")) {
        throw new ToolError(`Duct network "${networkId}" is no longer in the open takeoff.`);
      }
      for (const run of parsed) assertLocationKept(p, run.locationId);
      const drawnScale = pageScale(p, target.drawingId, target.page);
      const centring = src.idx && !drawnScale ? new SnapTally(NO_SCALE_TO_CENTRE) : src.tally;
      const placed = parsed.map((run, i) => {
        if (!src.idx || !drawnScale) return run.pts;
        const sides = [run.spec.a, run.spec.b].map(
          (cm) => toBaseUnit(cm, "cm", drawnScale.unit) * drawnScale.pointsPerUnit,
        );
        const out = centreDuct(src.idx, run.pts, sides);
        out.centred.forEach((ok, j) => {
          centring.add(`runs[${i}] leg ${j + 1}`, ok);
        });
        return out.points;
      });
      const added: Measurement[] = parsed.map((item, k) => ({
        id: newId(),
        itemId: networkId,
        drawingId: target.drawingId,
        page: target.page,
        points: placed[k],
        duct: item.spec,
        ...(item.vertical && item.vertical > 0 ? { vertical: item.vertical } : {}),
        ...(item.repeat && item.repeat > 1 ? { repeat: Math.round(item.repeat) } : {}),
        ...(item.label ? { label: item.label } : {}),
        ...(item.locationId !== undefined ? { locationId: item.locationId } : {}),
        ai: "suggested",
      }));
      return {
        project: { ...p, measurements: [...p.measurements, ...added] },
        added,
        centring,
      };
    });

    ctx.notify(`IA: ${made.added.length} trecho(s) de duto em ${network.name}`);
    const after = ctx.project();
    const settings = after.duct ?? DEFAULT_DUCT_SETTINGS;
    const scale = pageScale(after, target.drawingId, target.page);
    return json({
      network_id: networkId,
      network: network.name,
      created: made.added.length,
      runs: made.added.map((m) => {
        const spec = m.duct as DuctSpec;
        const plan = measurementQty(m, "linear", scale);
        return {
          id: m.id,
          section: ductLabel(spec),
          gauge: gaugeName(spec.a, settings.norma, settings.gaugeLimits),
          length: plan === null ? null : r1((plan + (m.vertical ?? 0)) * (m.repeat ?? 1)),
        };
      }),
      centring: made.centring.report("legs", NOT_CENTRED),
      ...(!scale
        ? { warning: "This page has no scale: duct runs have no length until set_scale." }
        : {}),
    });
  },
};

const updateDuctRuns: AgentTool = {
  name: "update_duct_runs",
  title: "Alterar dutos",
  description:
    "Update the section (a, b in cm), insulation, internal lining, flange, rechapeado, vertical length, repeat, label or target duct network of existing duct runs (by measurement id from list_markings or get_duct_summary). Unspecified fields keep their current value. Single undoable step.",
  inputSchema: {
    type: "object",
    properties: {
      ids: {
        type: "array",
        items: { type: "string" },
        minItems: 1,
        description: "Measurement ids of duct runs to update.",
      },
      network_id: { type: "string", description: "Move runs to this duct network id." },
      a: { type: "number", minimum: 1, description: "New side 1 in cm." },
      b: { type: "number", minimum: 1, description: "New side 2 in cm." },
      insulation: { type: "string", enum: INSULATIONS },
      inner: { type: "string", enum: INNERS },
      flange: { type: "string", enum: FLANGES },
      rechapeado: { type: "boolean" },
      paint_rechap: { type: "boolean" },
      vertical: {
        type: "number",
        minimum: 0,
        description: "Extra vertical length in m (0 clears).",
      },
      repeat: { type: "integer", minimum: 1, description: "Multiplier (1 clears)." },
      label: { type: "string", description: "Short label (empty string clears)." },
      location_id: LOCATION_ID_UPDATE_SCHEMA,
      reason: REASON_SCHEMA,
    },
    required: ["ids"],
  },
  readOnly: false,
  async run(args, ctx) {
    const ids = stringList(args, "ids");
    const networkId = optStr(args, "network_id");
    if (networkId && !ctx.project().items.some((i) => i.id === networkId && i.derived === "duct")) {
      throw new ToolError(`No duct network with id "${networkId}".`);
    }
    const locArg = parseLocationOverrideForUpdate(args, ctx.project());
    const reason = optStr(args, "reason");
    const a = optNum(args, "a", { min: 1, max: 1000 });
    const b = optNum(args, "b", { min: 1, max: 1000 });
    const insulation =
      args.insulation === undefined ? undefined : oneOf(args, "insulation", INSULATIONS);
    const inner = args.inner === undefined ? undefined : oneOf(args, "inner", INNERS);
    const flange = args.flange === undefined ? undefined : oneOf(args, "flange", FLANGES);
    const rechapeado = optBool(args, "rechapeado");
    const paintRechap = optBool(args, "paint_rechap");
    const vertical = optNum(args, "vertical", { min: 0 });
    const repeat = optNum(args, "repeat", { min: 1, max: 10_000 });
    const hasLabel = args.label !== undefined;
    const label = hasLabel
      ? typeof args.label === "string"
        ? args.label.trim() || undefined
        : (() => {
            throw new ToolError('"label" must be a string');
          })()
      : undefined;

    const hasOtherFields =
      networkId !== undefined ||
      a !== undefined ||
      b !== undefined ||
      insulation !== undefined ||
      inner !== undefined ||
      flange !== undefined ||
      rechapeado !== undefined ||
      paintRechap !== undefined ||
      vertical !== undefined ||
      repeat !== undefined ||
      hasLabel;

    if (!hasOtherFields && !locArg.present) {
      throw new ToolError("Pass at least one field to update on the duct runs.");
    }

    const want = new Set(ids);
    const matched = new Set<string>();
    const updated: string[] = [];
    const stagedLocationIds: string[] = [];
    let proposalId: string | undefined;
    ctx.commit((p) => {
      let changed = false;
      const measurements = p.measurements.map((m) => {
        if (!want.has(m.id) || !m.duct) return m;
        matched.add(m.id);
        const stageLocation = locArg.present && m.ai !== "suggested";
        if (stageLocation) stagedLocationIds.push(m.id);
        if (!hasOtherFields && stageLocation) return m;

        changed = true;
        updated.push(m.id);
        const nextSpec = normalizeDuctSpec({
          a: a ?? m.duct.a,
          b: b ?? m.duct.b,
          insulation: insulation ?? m.duct.insulation,
          inner: inner ?? m.duct.inner,
          flange: flange ?? m.duct.flange,
          rechapeado: rechapeado ?? m.duct.rechapeado,
          paintRechap: paintRechap ?? m.duct.paintRechap,
        });
        const next: Measurement = {
          ...m,
          itemId: networkId ?? m.itemId,
          duct: nextSpec,
        };
        if (vertical !== undefined) {
          if (vertical > 0) next.vertical = vertical;
          else delete next.vertical;
        }
        if (repeat !== undefined) {
          if (repeat > 1) next.repeat = Math.round(repeat);
          else delete next.repeat;
        }
        if (hasLabel) {
          if (label) next.label = label;
          else delete next.label;
        }
        if (locArg.present && !stageLocation) {
          if (locArg.value === null || locArg.value === undefined) delete next.locationId;
          else next.locationId = locArg.value;
        }
        return next;
      });
      let next = changed ? { ...p, measurements } : p;
      if (stagedLocationIds.length > 0 && locArg.present) {
        const staged = stageAiProposal(next, {
          id: newId(),
          kind: "update_markings",
          ids: stagedLocationIds,
          patch: { locationId: locArg.value },
          ...(reason ? { reason } : {}),
        });
        next = staged.project;
        proposalId = staged.proposal.id;
      }
      return next;
    });

    const notFound = [...new Set(ids)].filter((id) => !matched.has(id));
    if (proposalId) {
      ctx.notify(
        `IA propôs alterar o local de ${stagedLocationIds.length} trecho(s) de duto — aguarda aprovação na revisão`,
      );
    } else if (updated.length > 0) {
      ctx.notify(`IA: ${updated.length} trecho(s) de duto alterado(s)`);
    }
    return json({
      ...(proposalId
        ? {
            status: "pending_approval",
            proposal_id: proposalId,
            pending_markings: stagedLocationIds,
          }
        : {}),
      updated,
      ...(notFound.length > 0 ? { not_found: notFound } : {}),
    });
  },
};

const setDuctSettingsTool: AgentTool = {
  name: "set_duct_settings",
  title: "Configurar parâmetros de dutos",
  description:
    "Configure the takeoff's NBR 16401 ductwork parameters (norma 1=ABNT, 2=ABNT v.2008, 3=ABNT c/ reforço TR; insulation thickness mm; flange spacing m; rechapeamento thickness mm; sheet/insulation/supports allowances %). Switching norma loads the company's defaults for that norma first, then applies any explicit overrides in the same call. Labour prices are left untouched.",
  inputSchema: {
    type: "object",
    properties: {
      norma: {
        type: "integer",
        enum: NORMAS,
        description: "1 = ABNT, 2 = ABNT v.2008, 3 = ABNT (c/ reforço TR).",
      },
      insul_thickness: { type: "number", minimum: 1, description: "Insulation thickness, mm." },
      flange_spacing: { type: "number", minimum: 0.1, description: "Flange spacing, m." },
      rechap_thickness: { type: "number", minimum: 1, description: "Rechapeamento thickness, mm." },
      sheet_slack_pct: {
        type: "number",
        minimum: 0,
        description: "Fixed sheet-metal allowance %.",
      },
      auto_sheet_slack: {
        type: "boolean",
        description:
          "True to use the workbook's automatic sheet allowance rule (20 %, or 15 % above 10 000 kg).",
      },
      insul_slack_pct: { type: "number", minimum: 0, description: "Insulation allowance %." },
      supports_pct: { type: "number", minimum: 0, description: "Supports % of sheet weight." },
    },
  },
  readOnly: false,
  async run(args, ctx) {
    const norma = parseDuctNorma(args, "norma");
    const insulThickness = optNum(args, "insul_thickness", { min: 1, max: 500 });
    const flangeSpacing = optNum(args, "flange_spacing", { min: 0.1, max: 20 });
    const rechapThickness = optNum(args, "rechap_thickness", { min: 1, max: 500 });
    const autoSheetSlack = optBool(args, "auto_sheet_slack");
    const hasSheetSlack =
      autoSheetSlack === true || ("sheet_slack_pct" in args && args.sheet_slack_pct !== undefined);
    const sheetSlackPct =
      autoSheetSlack === true || args.sheet_slack_pct === null
        ? null
        : optNum(args, "sheet_slack_pct", { min: 0, max: 200 });
    const insulSlackPct = optNum(args, "insul_slack_pct", { min: 0, max: 200 });
    const supportsPct = optNum(args, "supports_pct", { min: 0, max: 200 });

    if (
      norma === undefined &&
      insulThickness === undefined &&
      flangeSpacing === undefined &&
      rechapThickness === undefined &&
      !hasSheetSlack &&
      insulSlackPct === undefined &&
      supportsPct === undefined
    ) {
      throw new ToolError("Pass at least one ductwork setting to change.");
    }

    let finalSettings: DuctSettings = ctx.project().duct ?? DEFAULT_DUCT_SETTINGS;
    ctx.commit((p) => {
      const base = p.duct ?? DEFAULT_DUCT_SETTINGS;
      const switched =
        norma !== undefined ? settingsForNorma(base, norma, ctx.catalog().ductNormas) : base;
      finalSettings = {
        ...switched,
        ...(insulThickness !== undefined ? { insulThickness } : {}),
        ...(flangeSpacing !== undefined ? { flangeSpacing } : {}),
        ...(rechapThickness !== undefined ? { rechapThickness } : {}),
        ...(hasSheetSlack ? { sheetSlackPct: sheetSlackPct ?? null } : {}),
        ...(insulSlackPct !== undefined ? { insulSlackPct } : {}),
        ...(supportsPct !== undefined ? { supportsPct } : {}),
      };
      return { ...p, duct: finalSettings };
    });

    ctx.notify(`IA: parâmetros de dutos atualizados (${NORMA_LABELS[finalSettings.norma]})`);
    return json({
      norma: finalSettings.norma,
      norma_label: NORMA_LABELS[finalSettings.norma],
      insul_thickness_mm: finalSettings.insulThickness,
      flange_spacing_m: finalSettings.flangeSpacing,
      rechap_thickness_mm: finalSettings.rechapThickness,
      sheet_slack_pct: finalSettings.sheetSlackPct,
      insul_slack_pct: finalSettings.insulSlackPct,
      supports_pct: finalSettings.supportsPct,
    });
  },
};

export const DUCT_TOOLS: AgentTool[] = [
  getDuctSummary,
  createDuctNetwork,
  addDuctRuns,
  updateDuctRuns,
  setDuctSettingsTool,
];
