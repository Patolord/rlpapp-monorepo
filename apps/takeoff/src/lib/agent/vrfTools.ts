/**
 * VRF refrigerant piping tools for the AI agent: inspect available brand rules and systems,
 * create/update VRF systems, trace connected main/trunk/branch runs (forming the VRF tree for
 * automatic downstream HP sizing and Y-kit selection), edit runs and configure VRF allowances.
 */
import {
  DIAMETERS,
  type Diameter,
  VRF_ROLES,
  type VrfBrand,
  type VrfRole,
} from "@rlpapp/shared/takeoff/vrfBrands";
import { stageAiProposal } from "../aiProposals";
import { locationIdOf, measurementQty, NO_LOCATION, pageScale } from "../quantities";
import { foldName } from "../text";
import { DISCIPLINE_SUGGESTIONS, locationOf, type Measurement, newId } from "../types";
import {
  brandOf,
  DEFAULT_VRF_SETTINGS,
  ROLE_LABELS,
  sizeRun,
  type VrfSettings,
  type VrfSpec,
} from "../vrf";
import { newVrfSystem, vrfBillFor, vrfPricingOf, vrfSystems } from "../vrfItems";
import { JOIN_TOLERANCE } from "../vrfTree";
import {
  DRAWING_SCHEMA,
  num,
  oneOf,
  optNum,
  optStr,
  PAGE_SCHEMA,
  POINT_SCHEMA,
  points,
  str,
  stringList,
} from "./args";
import { keepJoined, SNAP_SCHEMA, snapShape, snapSource } from "./drawnLines";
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

function resolveVrfBrand(brands: readonly VrfBrand[], asked: string | undefined): VrfBrand {
  if (!asked) return brandOf(brands, undefined);
  const key = foldName(asked);
  const exact = brands.find((b) => foldName(b.id) === key || foldName(b.name) === key);
  if (exact) return exact;
  const partial = brands.filter(
    (b) => foldName(b.id).includes(key) || foldName(b.name).includes(key),
  );
  if (partial.length === 1) return partial[0];
  const options = brands.map((b) => `${b.name} (id: "${b.id}")`).join(", ");
  throw new ToolError(`Unknown VRF brand "${asked}". Available brands: ${options}.`);
}

const getVrfSummary: AgentTool = {
  name: "get_vrf_summary",
  title: "Resumo de VRF",
  description:
    "Inspect VRF systems in this takeoff and the company's VRF brand rules (tube sizing tables and Y-kit models): returns available brands, VRF settings (slack, elbow threshold, insulation mm), and every VRF system with its topology tree status, loose (disconnected) runs, computed gas/liquid diameters, Y-kits, evaporator count and bill of materials.",
  inputSchema: { type: "object", properties: {} },
  readOnly: true,
  async run(_args, ctx) {
    const project = ctx.project();
    const catalog = ctx.catalog();
    const pricing = vrfPricingOf(catalog);
    const settings: VrfSettings = project.vrfSettings ?? DEFAULT_VRF_SETTINGS;
    const systems = vrfSystems(project).map((sys) => {
      const bill = vrfBillFor(project, pricing, catalog.vrfBrands, sys);
      const sizedById = new Map(bill.sized.filter((r) => r.id).map((r) => [r.id as string, r]));
      const runs = project.measurements
        .filter((m) => m.itemId === sys.id && m.vrf)
        .map((m) => {
          const spec = m.vrf as VrfSpec;
          const sized = sizedById.get(m.id);
          const scale = pageScale(project, m.drawingId, m.page);
          const planLen = measurementQty(m, "linear", scale);
          const fallbackHp = spec.role === "main" ? bill.hp : spec.hp;
          const pair = sized ?? sizeRun(bill.brand, spec.role, fallbackHp);
          const locId = locationIdOf(project, m, "linear");
          return {
            id: m.id,
            drawing: m.drawingId,
            page: m.page + 1,
            location_id: locId || null,
            location: locId === NO_LOCATION ? null : (locationOf(project, locId)?.name ?? null),
            ...(m.locationId !== undefined ? { location_override: true } : {}),
            role: spec.role,
            hp: sized ? sized.hp : fallbackHp,
            derived_hp: Boolean(sized?.derivedHp),
            gas: pair.gas,
            liquid: pair.liquid,
            curves: spec.curves,
            length: planLen === null ? null : r1((planLen + (m.vertical ?? 0)) * (m.repeat ?? 1)),
            ...(m.vertical ? { vertical: r1(m.vertical) } : {}),
            ...(m.repeat ? { repeat: m.repeat } : {}),
            ...(spec.parent ? { parent: spec.parent } : {}),
            ...(m.label ? { label: m.label } : {}),
            ...(m.ai ? { ai: m.ai } : {}),
          };
        });
      return {
        id: sys.id,
        name: sys.name,
        discipline: sys.system || project.system,
        brand_id: bill.brand.id,
        brand_name: bill.brand.name,
        hp: bill.hp,
        count: sys.manualQty ?? 1,
        evaporators: bill.summary.evaporators,
        total_line_length_m: r1(bill.summary.lineLength),
        tree_has_root: bill.tree.root !== null,
        ykits_from_tree: bill.summary.ykitsFromTree,
        loose_runs: bill.tree.loose.map((r) => r.id).filter(Boolean),
        ykits: bill.summary.ykits,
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
        slack_pct: settings.slackPct,
        elbows_from: settings.elbowsFrom,
        insulation_mm: settings.insulationMm,
      },
      roles: ROLE_LABELS,
      brands: catalog.vrfBrands.map((b) => ({
        id: b.id,
        name: b.name,
        ykit_models: b.ykit.map((y) => ({ from_hp: y.hp, model: y.model })),
      })),
      systems,
    });
  },
};

const createVrfSystem: AgentTool = {
  name: "create_vrf_system",
  title: "Criar sistema VRF",
  description:
    'Create a VRF refrigerant system ("Sistema VRF") as a budget item (priced automatically from its refrigerant runs using the brand\'s copper tube and Y-kit tables). Call get_vrf_summary first to see available brands. Calling again with the same name returns the existing system. Use add_vrf_runs next to trace main, trunk and branch runs.',
  inputSchema: {
    type: "object",
    properties: {
      name: {
        type: "string",
        description: 'System name in Portuguese, e.g. "VRF 01 — Térreo".',
      },
      brand: {
        type: "string",
        description: "Brand id or name from get_vrf_summary (defaults to the first company brand).",
      },
      hp: {
        type: "number",
        minimum: 0.5,
        description: "Condenser nominal capacity in HP (e.g. 8, 12, 16, 24).",
      },
      count: {
        type: "integer",
        minimum: 1,
        description: "Number of identical systems (default 1).",
      },
      discipline: {
        type: "string",
        description: `Budget tab: ${DISCIPLINE_SUGGESTIONS.map((d) => `"${d}"`).join(", ")}, or a tab the takeoff already has.`,
      },
    },
    required: ["hp"],
  },
  readOnly: false,
  async run(args, ctx) {
    const project = ctx.project();
    const catalog = ctx.catalog();
    const askedName = optStr(args, "name");
    const existing = askedName
      ? vrfSystems(project).find((s) => foldName(s.name) === foldName(askedName))
      : undefined;
    if (existing) {
      const b = brandOf(catalog.vrfBrands, existing.vrf?.brand);
      return json({
        system_id: existing.id,
        name: existing.name,
        brand_id: b.id,
        brand_name: b.name,
        hp: existing.vrf?.hp ?? 0,
        count: existing.manualQty ?? 1,
        discipline: existing.system || project.system,
        created: false,
      });
    }
    const hp = num(args, "hp", { min: 0.5, max: 200 });
    const count = Math.round(optNum(args, "count", { min: 1, max: 1000 }) ?? 1);
    const brand = resolveVrfBrand(catalog.vrfBrands, optStr(args, "brand"));
    const system = disciplineFor(project, optStr(args, "discipline"), undefined, undefined);
    if (system === null) {
      throw new ToolError(
        `Pass "discipline": the budget tab this VRF system goes on. Options: ${disciplineOptions(project).join(", ")}.`,
      );
    }
    let createdItem = newVrfSystem(project, brand.id, { name: askedName, system, hp });
    ctx.commit((p) => {
      createdItem = {
        ...newVrfSystem(p, brand.id, { name: askedName, system, hp }),
        manualQty: count,
        byAgent: true,
      };
      return { ...p, items: [...p.items, createdItem] };
    });
    ctx.notify(`IA: sistema VRF criado: ${createdItem.name} (${brand.name} ${hp} HP)`);
    return json({
      system_id: createdItem.id,
      name: createdItem.name,
      brand_id: brand.id,
      brand_name: brand.name,
      hp,
      count,
      discipline: createdItem.system || project.system,
      created: true,
    });
  },
};

const updateVrfSystemTool: AgentTool = {
  name: "update_vrf_system",
  title: "Atualizar sistema VRF",
  description:
    "Update an existing VRF system's brand, condenser HP, system count (identical systems), name or discipline. Recomputes all copper tube diameters, Y-kits and totals automatically in one undoable step.",
  inputSchema: {
    type: "object",
    properties: {
      system_id: {
        type: "string",
        description: "VRF system id from get_vrf_summary or get_takeoff.",
      },
      name: { type: "string" },
      brand: { type: "string", description: "Brand id or name from get_vrf_summary." },
      hp: { type: "number", minimum: 0.5, description: "Condenser capacity in HP." },
      count: { type: "integer", minimum: 1, description: "Number of identical systems." },
      discipline: { type: "string" },
    },
    required: ["system_id"],
  },
  readOnly: false,
  async run(args, ctx) {
    const systemId = str(args, "system_id");
    const project = ctx.project();
    const current = project.items.find((i) => i.id === systemId && i.derived === "vrf");
    if (!current) {
      throw new ToolError(`No VRF system with id "${systemId}". Call get_vrf_summary.`);
    }
    const name = optStr(args, "name");
    const brandArg = optStr(args, "brand");
    const brand = brandArg ? resolveVrfBrand(ctx.catalog().vrfBrands, brandArg) : undefined;
    const hp = optNum(args, "hp", { min: 0.5, max: 200 });
    const count = optNum(args, "count", { min: 1, max: 1000 });
    const askedDiscipline = optStr(args, "discipline");
    const discipline = askedDiscipline
      ? (disciplineFor(project, askedDiscipline, undefined, current) ?? askedDiscipline)
      : undefined;

    if (
      name === undefined &&
      brand === undefined &&
      hp === undefined &&
      count === undefined &&
      discipline === undefined
    ) {
      throw new ToolError("Pass at least one field to update on the VRF system.");
    }

    ctx.commit((p) => ({
      ...p,
      items: p.items.map((i) => {
        if (i.id !== systemId || i.derived !== "vrf") return i;
        const curVrf = i.vrf ?? { brand: "", hp: 8 };
        return {
          ...i,
          ...(name !== undefined ? { name } : {}),
          ...(discipline !== undefined ? { system: discipline } : {}),
          ...(count !== undefined ? { manualQty: Math.max(1, Math.round(count)) } : {}),
          vrf: {
            brand: brand?.id ?? curVrf.brand,
            hp: hp ?? curVrf.hp,
          },
        };
      }),
    }));

    const updated = ctx.project().items.find((i) => i.id === systemId);
    const resolvedBrand = brandOf(ctx.catalog().vrfBrands, updated?.vrf?.brand);
    ctx.notify(`IA: sistema VRF atualizado: ${updated?.name ?? current.name}`);
    return json({
      system_id: systemId,
      name: updated?.name ?? current.name,
      brand_id: resolvedBrand.id,
      brand_name: resolvedBrand.name,
      hp: updated?.vrf?.hp ?? current.vrf?.hp ?? 0,
      count: updated?.manualQty ?? 1,
      discipline: updated?.system || ctx.project().system,
    });
  },
};

const addVrfRuns: AgentTool = {
  name: "add_vrf_runs",
  title: "Marcar trechos VRF",
  description:
    'Trace one or more VRF refrigerant runs on a page as suggestions for review. Roles: "main" (condenser outlet to first Y-kit, sized by system HP), "trunk" (intermediate run between Y-kits; downstream HP is derived automatically when connected in the tree), "branch" (Y-kit to one evaporator; requires evaporator hp and counts 1 evaporator). IMPORTANT: share exact endpoint coordinates (within 6 pt) between connected runs on the same page, or pass parent (upstream run id) for risers/cross-page runs so the VRF tree builds automatically and selects exact Y-kits and trunk diameters. Vertices are moved onto the drawn refrigerant line within 6 page points (its end or bend first), and an end you put on another run\'s end stays joined to it; vertex_snap in the result lists the vertices no line was near, to check. trace_line gives a drawn run\'s exact polyline.',
  inputSchema: {
    type: "object",
    properties: {
      system_id: {
        type: "string",
        description: "VRF system id from create_vrf_system, get_vrf_summary or get_takeoff.",
      },
      drawing: DRAWING_SCHEMA,
      page: PAGE_SCHEMA,
      snap: SNAP_SCHEMA,
      runs: {
        type: "array",
        minItems: 1,
        description: "VRF runs to add on this page.",
        items: {
          type: "object",
          properties: {
            role: {
              type: "string",
              enum: VRF_ROLES,
              description: '"main" (condenser), "trunk" (intermediate) or "branch" (evaporator).',
            },
            points: {
              type: "array",
              items: POINT_SCHEMA,
              minItems: 2,
              description: "Polyline along the refrigerant line in page points.",
            },
            hp: {
              type: "number",
              minimum: 0,
              description:
                'Evaporator HP (required > 0 for "branch"; fallback downstream HP for "trunk"; ignored for "main").',
            },
            curves: {
              type: "integer",
              minimum: 0,
              description: "Number of elbows (curvas) on this run (default 0).",
            },
            parent: {
              type: "string",
              description:
                "Optional upstream run id when this run continues a riser or a run on another page.",
            },
            vertical: {
              type: "number",
              minimum: 0,
              description: "Extra vertical length (riser/drop) in project units (m).",
            },
            repeat: {
              type: "integer",
              minimum: 1,
              description: "Multiplier for identical runs (default 1).",
            },
            label: { type: "string", description: 'Optional short tag, e.g. "EV-01".' },
            location_id: LOCATION_ID_CREATE_SCHEMA,
          },
          required: ["role", "points"],
        },
      },
    },
    required: ["system_id", "runs"],
  },
  readOnly: false,
  async run(args, ctx) {
    const systemId = str(args, "system_id");
    const target = await resolvePage(args, ctx);
    const project = ctx.project();
    const system = project.items.find((i) => i.id === systemId && i.derived === "vrf");
    if (!system) {
      throw new ToolError(
        `No VRF system with id "${systemId}". Call create_vrf_system or get_vrf_summary.`,
      );
    }
    const rawRuns = args.runs;
    if (!Array.isArray(rawRuns) || rawRuns.length === 0) {
      throw new ToolError('"runs" must be a non-empty list of VRF runs.');
    }
    const existingRunIds = new Set(
      project.measurements.filter((m) => m.itemId === systemId && m.vrf).map((m) => m.id),
    );
    const parsed = rawRuns.map((entry, idx) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        throw new ToolError(`runs[${idx}] must be an object.`);
      }
      const r = entry as Record<string, unknown>;
      const role = oneOf(r, "role", VRF_ROLES);
      const pts = points(r, "points", 2);
      assertOnPage(pts, target.size);
      const rawHp = optNum(r, "hp", { min: 0, max: 200 });
      if (role === "branch" && (rawHp === undefined || rawHp <= 0)) {
        throw new ToolError(`runs[${idx}] is a "branch" (evaporator): pass "hp" > 0.`);
      }
      const hp = role === "main" ? 0 : (rawHp ?? 0);
      const curves = Math.round(optNum(r, "curves", { min: 0, max: 500 }) ?? 0);
      const parent = optStr(r, "parent");
      if (parent && !existingRunIds.has(parent)) {
        throw new ToolError(
          `runs[${idx}].parent "${parent}" is not an existing run of VRF system "${system.name}".`,
        );
      }
      const vertical = optNum(r, "vertical", { min: 0 });
      const repeat = optNum(r, "repeat", { min: 1, max: 10_000 });
      const label = optStr(r, "label");
      const locationId = parseLocationOverrideForCreate(r, project);
      const spec: VrfSpec = {
        role,
        hp,
        curves,
        ...(parent ? { parent } : {}),
      };
      return { pts, spec, vertical, repeat, label, locationId };
    });

    const src = await snapSource(args, target.doc, target.page);
    const snapped = parsed.map((run) =>
      src.idx
        ? snapShape(src.idx, run.pts, 2)
        : { points: run.pts, snapped: run.pts.map(() => false) },
    );

    // the takeoff may have changed while the page's lines were read: what the runs join or
    // point at is taken from the takeoff this edit changes
    const made = editOnDrawing(ctx, target.drawingId, (p) => {
      if (!p.items.some((i) => i.id === systemId && i.derived === "vrf")) {
        throw new ToolError(`VRF system "${systemId}" is no longer in the open takeoff.`);
      }
      for (const run of parsed) {
        assertLocationKept(p, run.locationId);
        const parent = run.spec.parent;
        if (parent && !p.measurements.some((m) => m.id === parent && m.itemId === systemId)) {
          throw new ToolError(
            `The upstream run "${parent}" was removed while this call ran. Nothing was marked: call get_vrf_summary and start again.`,
          );
        }
      }
      const onPage = p.measurements.filter(
        (m) =>
          m.itemId === systemId &&
          m.vrf &&
          m.drawingId === target.drawingId &&
          m.page === target.page &&
          m.points.length > 0,
      );
      const joined = keepJoined(
        parsed.map((run, k) => ({ given: run.pts, snapped: snapped[k].points })),
        onPage.flatMap((m) => [m.points[0], m.points[m.points.length - 1]]),
        JOIN_TOLERANCE,
      );
      const added: Measurement[] = parsed.map((item, k) => ({
        id: newId(),
        itemId: systemId,
        drawingId: target.drawingId,
        page: target.page,
        points: joined[k].points,
        vrf: item.spec,
        ...(item.vertical && item.vertical > 0 ? { vertical: item.vertical } : {}),
        ...(item.repeat && item.repeat > 1 ? { repeat: Math.round(item.repeat) } : {}),
        ...(item.label ? { label: item.label } : {}),
        ...(item.locationId !== undefined ? { locationId: item.locationId } : {}),
        ai: "suggested",
      }));
      return {
        project: { ...p, measurements: [...p.measurements, ...added] },
        added,
        joined,
      };
    });

    // an end a join moved sits on another run's end, not on the line the snapping found
    parsed.forEach((run, i) => {
      const last = run.pts.length - 1;
      snapped[i].snapped.forEach((ok, j) => {
        const label = `runs[${i}].points[${j}]`;
        const r = made.joined[i];
        if ((j === 0 && r.movedStart) || (j === last && r.movedEnd)) src.tally.addJoined(label);
        else src.tally.add(label, ok);
      });
    });

    ctx.notify(`IA: ${made.added.length} trecho(s) VRF em ${system.name}`);
    const after = ctx.project();
    const afterSys = after.items.find((i) => i.id === systemId) ?? system;
    const catalog = ctx.catalog();
    const bill = vrfBillFor(after, vrfPricingOf(catalog), catalog.vrfBrands, afterSys);
    const sizedById = new Map(bill.sized.filter((r) => r.id).map((r) => [r.id as string, r]));
    const scale = pageScale(after, target.drawingId, target.page);
    return json({
      system_id: systemId,
      system: afterSys.name,
      created: made.added.length,
      tree_has_root: bill.tree.root !== null,
      ykits_from_tree: bill.summary.ykitsFromTree,
      loose_runs: bill.tree.loose.map((r) => r.id).filter(Boolean),
      runs: made.added.map((m) => {
        const spec = m.vrf as VrfSpec;
        const sized = sizedById.get(m.id);
        const plan = measurementQty(m, "linear", scale);
        const fallbackHp = spec.role === "main" ? bill.hp : spec.hp;
        const pair = sized ?? sizeRun(bill.brand, spec.role, fallbackHp);
        return {
          id: m.id,
          role: spec.role,
          hp: sized ? sized.hp : fallbackHp,
          derived_hp: Boolean(sized?.derivedHp),
          gas: pair.gas,
          liquid: pair.liquid,
          curves: spec.curves,
          length: plan === null ? null : r1((plan + (m.vertical ?? 0)) * (m.repeat ?? 1)),
        };
      }),
      vertex_snap: src.tally.report("vertices"),
      ...(!scale
        ? { warning: "This page has no scale: VRF runs have no length until set_scale." }
        : {}),
    });
  },
};

const updateVrfRuns: AgentTool = {
  name: "update_vrf_runs",
  title: "Alterar trechos VRF",
  description:
    "Update role, HP, curves (elbows), parent link (pass null to clear), vertical length, repeat, label or target VRF system of existing VRF runs (by measurement id from list_markings or get_vrf_summary). Unspecified fields keep their current value. Single undoable step.",
  inputSchema: {
    type: "object",
    properties: {
      ids: {
        type: "array",
        items: { type: "string" },
        minItems: 1,
        description: "Measurement ids of VRF runs to update.",
      },
      system_id: { type: "string", description: "Move runs to this VRF system id." },
      role: { type: "string", enum: VRF_ROLES },
      hp: { type: "number", minimum: 0 },
      curves: { type: "integer", minimum: 0 },
      parent: {
        type: "string",
        description: "Upstream run id to link to (pass empty string or null to clear).",
      },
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
    const systemId = optStr(args, "system_id");
    if (systemId && !ctx.project().items.some((i) => i.id === systemId && i.derived === "vrf")) {
      throw new ToolError(`No VRF system with id "${systemId}".`);
    }
    const locArg = parseLocationOverrideForUpdate(args, ctx.project());
    const role = args.role === undefined ? undefined : oneOf(args, "role", VRF_ROLES);
    const hp = optNum(args, "hp", { min: 0, max: 200 });
    const curves = optNum(args, "curves", { min: 0, max: 500 });
    const hasParent = "parent" in args && args.parent !== undefined;
    const parentVal =
      args.parent === null
        ? undefined
        : hasParent
          ? typeof args.parent === "string"
            ? args.parent.trim() || undefined
            : (() => {
                throw new ToolError('"parent" must be a run id string or null');
              })()
          : undefined;
    const want = new Set(ids);
    if (parentVal) {
      if (want.has(parentVal)) {
        throw new ToolError(`A run cannot be its own parent ("${parentVal}").`);
      }
      const parentRun = ctx.project().measurements.find((m) => m.id === parentVal && m.vrf);
      if (!parentRun) {
        throw new ToolError(`No VRF run with id "${parentVal}" to link as parent.`);
      }
      if (systemId && parentRun.itemId !== systemId) {
        throw new ToolError(
          `Parent run "${parentVal}" belongs to another VRF system, not "${systemId}".`,
        );
      }
      if (!systemId) {
        const mismatched = ctx
          .project()
          .measurements.find((m) => want.has(m.id) && m.vrf && m.itemId !== parentRun.itemId);
        if (mismatched) {
          throw new ToolError(
            `Parent run "${parentVal}" belongs to a different VRF system than run "${mismatched.id}".`,
          );
        }
      }
    }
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

    const reason = optStr(args, "reason");
    const hasOtherFields =
      systemId !== undefined ||
      role !== undefined ||
      hp !== undefined ||
      curves !== undefined ||
      hasParent ||
      vertical !== undefined ||
      repeat !== undefined ||
      hasLabel;

    if (!hasOtherFields && !locArg.present) {
      throw new ToolError("Pass at least one field to update on the VRF runs.");
    }

    const matched = new Set<string>();
    const updated: string[] = [];
    const stagedLocationIds: string[] = [];
    let proposalId: string | undefined;
    ctx.commit((p) => {
      let changed = false;
      const measurements = p.measurements.map((m) => {
        if (!want.has(m.id) || !m.vrf) return m;
        matched.add(m.id);
        const stageLocation = locArg.present && m.ai !== "suggested";
        if (stageLocation) stagedLocationIds.push(m.id);
        if (!hasOtherFields && stageLocation) return m;

        changed = true;
        updated.push(m.id);
        const nextRole: VrfRole = role ?? m.vrf.role;
        const nextSpec: VrfSpec = {
          role: nextRole,
          hp: nextRole === "main" ? 0 : (hp ?? m.vrf.hp),
          curves: curves !== undefined ? Math.round(curves) : m.vrf.curves,
          ...((hasParent ? parentVal : m.vrf.parent)
            ? { parent: hasParent ? parentVal : m.vrf.parent }
            : {}),
        };
        const next: Measurement = {
          ...m,
          itemId: systemId ?? m.itemId,
          vrf: nextSpec,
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
        `IA propôs alterar o local de ${stagedLocationIds.length} trecho(s) VRF — aguarda aprovação na revisão`,
      );
    } else if (updated.length > 0) {
      ctx.notify(`IA: ${updated.length} trecho(s) VRF alterado(s)`);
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

const setVrfSettingsTool: AgentTool = {
  name: "set_vrf_settings",
  title: "Configurar parâmetros de VRF",
  description:
    "Configure the takeoff's VRF refrigerant piping parameters: slack_pct (allowance % added to copper tubes and elbows, default 10), elbows_from (smallest diameter that takes elbows; thinner tubes are bent on site, default 3/8), and insulation_mm (elastomeric insulation thickness in mm, default 13). Labour prices are left untouched.",
  inputSchema: {
    type: "object",
    properties: {
      slack_pct: { type: "number", minimum: 0, description: "Allowance % for tubes and elbows." },
      elbows_from: {
        type: "string",
        enum: DIAMETERS,
        description: 'Smallest diameter that gets elbows (e.g. "3/8", "1/2").',
      },
      insulation_mm: { type: "number", minimum: 1, description: "Insulation thickness, mm." },
    },
  },
  readOnly: false,
  async run(args, ctx) {
    const slackPct = optNum(args, "slack_pct", { min: 0, max: 200 });
    const elbowsFrom: Diameter | undefined =
      args.elbows_from === undefined ? undefined : oneOf(args, "elbows_from", DIAMETERS);
    const insulationMm = optNum(args, "insulation_mm", { min: 1, max: 200 });
    if (slackPct === undefined && elbowsFrom === undefined && insulationMm === undefined) {
      throw new ToolError("Pass at least one VRF setting to change.");
    }
    let finalSettings: VrfSettings = ctx.project().vrfSettings ?? DEFAULT_VRF_SETTINGS;
    ctx.commit((p) => {
      const base = p.vrfSettings ?? DEFAULT_VRF_SETTINGS;
      finalSettings = {
        ...base,
        ...(slackPct !== undefined ? { slackPct } : {}),
        ...(elbowsFrom !== undefined ? { elbowsFrom } : {}),
        ...(insulationMm !== undefined ? { insulationMm } : {}),
      };
      return { ...p, vrfSettings: finalSettings };
    });
    ctx.notify(`IA: parâmetros de VRF atualizados (perda ${finalSettings.slackPct}%)`);
    return json({
      slack_pct: finalSettings.slackPct,
      elbows_from: finalSettings.elbowsFrom,
      insulation_mm: finalSettings.insulationMm,
    });
  },
};

export const VRF_TOOLS: AgentTool[] = [
  getVrfSummary,
  createVrfSystem,
  updateVrfSystemTool,
  addVrfRuns,
  updateVrfRuns,
  setVrfSettingsTool,
];
