import clsx from "clsx";
import {
  ArrowUpFromLine,
  Check,
  ChevronDown,
  ChevronRight,
  Crosshair,
  Layers,
  MapPin,
  Move,
  Package,
  Pencil,
  Repeat,
  SlidersHorizontal,
  Tag,
  Trash2,
  Wind,
  Wrench,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AiReviewPart } from "../lib/aiReviewPlan";
import { NO_LOCATION } from "../lib/quantities";
import type { Item } from "../lib/types";
import { useStore } from "../store";
import { focusAiTarget } from "./AiReviewFocus";

const ITEM_KIND_LABEL: Record<Item["kind"], string> = {
  count: "Contagem",
  linear: "Linear",
  area: "Área",
};

function PartKindBadge({ part }: { part: AiReviewPart }) {
  if (part.kind === "proposal") {
    return part.action === "delete" ? (
      <Trash2 size={13} className="shrink-0 text-red-400" />
    ) : (
      <Pencil size={13} className="shrink-0 text-violet-400" />
    );
  }
  if (part.kind === "zone") {
    return <MapPin size={13} className="shrink-0 text-violet-600" />;
  }
  if (part.kind === "kit") {
    return <Package size={13} className="shrink-0 text-sky-700" />;
  }
  if (part.kind === "duct") {
    return <Wind size={13} className="shrink-0 text-cyan-700" />;
  }
  if (part.kind === "vrf") {
    return <Wrench size={13} className="shrink-0 text-amber-500" />;
  }
  return (
    <span
      className="h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-neutral-700"
      style={{ background: part.color }}
    />
  );
}

/**
 * One reviewable part inside a location (location outline, budget item, kit, duct network or VRF
 * system): lets the estimator focus it on the drawing, tweak properties inline (rename, swap item,
 * repeat, vertical, label, discipline, duct/VRF dialog, or edit directly on the PDF), expand
 * individual markings, and accept or discard just this part.
 */
export function AiReviewPartCard({
  part,
  disciplineOptions,
}: {
  part: AiReviewPart;
  disciplineOptions: readonly string[];
}) {
  const project = useStore((s) => s.project);
  const {
    acceptAiSuggestions,
    rejectAiSuggestions,
    updateItem,
    removeItem,
    reassignMeasurements,
    removeMeasurements,
    updateZone,
    updateLocation,
    setRepeat,
    setVertical,
    setMarkingLabel,
    setMarkingSystem,
    setMarkingLocation,
    setDuctEditIds,
    setVrfEditIds,
  } = useStore.getState();

  const [expanded, setExpanded] = useState(false);
  const [adjusting, setAdjusting] = useState(false);

  const entryCount =
    part.kind === "proposal"
      ? part.details.length
      : part.kind === "kit"
        ? part.runs.length
        : part.entries.length;
  const canExpand =
    part.kind === "proposal"
      ? part.details.length > 0
      : part.kind === "kit"
        ? part.runs.length > 0
        : part.entries.length > 1 || part.kind === "duct" || part.kind === "vrf";

  const compatibleItems = useMemo(() => {
    if (part.kind !== "item") return [];
    return project.items.filter((i) => !i.derived && i.kind === part.itemKind);
  }, [part, project.items]);

  const partItem = useMemo(() => {
    if (part.kind === "item" || part.kind === "duct" || part.kind === "vrf") {
      return project.items.find((i) => i.id === part.itemId) ?? null;
    }
    return null;
  }, [part, project.items]);

  const currentRepeats = useMemo(() => {
    if (part.kind === "proposal") return new Set<number>();
    if (part.kind === "zone") return new Set(part.entries.map((e) => e.repeat));
    if (part.kind === "kit") return new Set(part.runs.map((r) => r.repeat));
    return new Set(part.entries.map((e) => e.repeat));
  }, [part]);
  const sharedRepeat = currentRepeats.size === 1 ? [...currentRepeats][0] : null;

  const isLinearPart =
    (part.kind === "item" && part.itemKind === "linear") ||
    (part.kind === "kit" && part.isLinear) ||
    part.kind === "duct" ||
    part.kind === "vrf";

  const currentVerticals = useMemo(() => {
    if (!isLinearPart) return new Set<number>();
    if (part.kind === "kit") return new Set(part.runs.map((r) => r.vertical));
    return new Set(part.entries.map((e) => e.vertical));
  }, [isLinearPart, part]);
  const sharedVertical = currentVerticals.size === 1 ? [...currentVerticals][0] : null;

  const sharedDisciplineOverride = useMemo(() => {
    if (part.kind !== "item" && part.kind !== "kit") return "";
    const idSet = new Set(part.ids);
    const systems = new Set(
      project.measurements.filter((m) => idSet.has(m.id)).map((m) => m.system ?? ""),
    );
    return systems.size === 1 ? [...systems][0] : "";
  }, [part, project.measurements]);

  const sharedLocationOverride = useMemo(() => {
    if (part.kind === "zone" || part.kind === "proposal") return "__auto__";
    const idSet = new Set(part.ids);
    const overrides = new Set(
      project.measurements.filter((m) => idSet.has(m.id)).map((m) => m.locationId),
    );
    if (overrides.size > 1) return "__mixed__";
    if (overrides.has(undefined)) return "__auto__";
    if (overrides.has(NO_LOCATION)) return "__none__";
    return [...overrides][0] ?? "__auto__";
  }, [part, project.measurements]);

  const sortedLocations = useMemo(
    () =>
      [...project.locations].sort((a, b) =>
        a.name.localeCompare(b.name, "pt-BR", { numeric: true }),
      ),
    [project.locations],
  );

  const [itemNameDraft, setItemNameDraft] = useState(partItem?.name ?? part.title);
  const itemNameDirtyRef = useRef(false);
  const skipItemRenameRef = useRef(false);
  useEffect(() => {
    if (!itemNameDirtyRef.current && partItem) {
      setItemNameDraft(partItem.name);
    }
  }, [partItem]);

  const [labelDraft, setLabelDraft] = useState(() => {
    if (part.kind === "kit" && part.runs.length === 1) return part.runs[0].label ?? "";
    if (
      (part.kind === "item" || part.kind === "duct" || part.kind === "vrf") &&
      part.entries.length === 1
    ) {
      return part.entries[0].label ?? "";
    }
    return "";
  });

  const openAdjust = () => {
    const next = !adjusting;
    if (next) {
      itemNameDirtyRef.current = false;
      skipItemRenameRef.current = false;
      if (partItem) setItemNameDraft(partItem.name);
      if (part.kind === "kit" && part.runs.length === 1) {
        setLabelDraft(part.runs[0].label ?? "");
      } else if (
        (part.kind === "item" || part.kind === "duct" || part.kind === "vrf") &&
        part.entries.length === 1
      ) {
        setLabelDraft(part.entries[0].label ?? "");
      }
    }
    setAdjusting(next);
  };

  const commitItemRename = () => {
    if (skipItemRenameRef.current) {
      skipItemRenameRef.current = false;
      itemNameDirtyRef.current = false;
      if (partItem) setItemNameDraft(partItem.name);
      return;
    }
    if (!partItem) return;
    if (!itemNameDirtyRef.current) {
      setItemNameDraft(partItem.name);
      return;
    }
    itemNameDirtyRef.current = false;
    const clean = itemNameDraft.trim();
    if (!clean || clean === partItem.name) {
      setItemNameDraft(partItem.name);
      return;
    }
    updateItem(partItem.id, { name: clean });
  };

  const commitLabel = () => {
    setMarkingLabel(part.ids, labelDraft);
  };

  const handleRepeatChange = (raw: string) => {
    const v = Number(raw);
    const next = Number.isFinite(v) && v >= 1 ? Math.round(v) : 1;
    if (part.kind === "zone") {
      for (const z of part.entries) {
        updateZone(z.id, { repeat: next > 1 ? next : undefined });
      }
    } else {
      setRepeat(part.ids, next);
    }
  };

  const handleVerticalChange = (raw: string) => {
    const v = Number(raw);
    setVertical(part.ids, Number.isFinite(v) && v > 0 ? v : 0);
  };

  const focusIds = part.kind === "proposal" ? part.highlightIds : part.ids;
  const isDeleteProposal = part.kind === "proposal" && part.action === "delete";
  const isUpdateProposal = part.kind === "proposal" && part.action === "update";

  return (
    <div
      className={clsx(
        "rounded-lg border transition-colors",
        isDeleteProposal
          ? "border-red-500/40 bg-red-950/20 hover:border-red-500/60"
          : isUpdateProposal
            ? "border-violet-500/40 bg-violet-950/20 hover:border-violet-500/60"
            : "border-neutral-700 bg-neutral-950 hover:border-neutral-600",
      )}
    >
      {/* Main part header */}
      <div className="flex items-start gap-2 px-2.5 py-2">
        {canExpand ? (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="mt-0.5 shrink-0 rounded p-0.5 text-neutral-500 hover:bg-neutral-800 hover:text-neutral-200"
            title={expanded ? "Recolher detalhes" : "Ver detalhes"}
            aria-label={expanded ? "Recolher detalhes" : "Ver detalhes"}
          >
            {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </button>
        ) : (
          <span className="mt-1 inline-block w-4 shrink-0" />
        )}

        <button
          type="button"
          onClick={() =>
            focusAiTarget(part.focusTarget, focusIds.length > 0 ? { selectIds: focusIds } : {})
          }
          className="min-w-0 flex-1 text-left"
          title="Focar e selecionar esta parte na planta"
        >
          <div className="flex items-center gap-1.5">
            <PartKindBadge part={part} />
            <span className="truncate font-medium text-neutral-100">{part.title}</span>
            {part.kind === "proposal" && (
              <span
                className={clsx(
                  "shrink-0 rounded px-1 py-0 text-[9px] font-semibold uppercase",
                  isDeleteProposal
                    ? "bg-red-500/20 text-red-300"
                    : "bg-violet-500/20 text-violet-300",
                )}
              >
                {isDeleteProposal ? "Excluir" : "Alterar"}
              </span>
            )}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-neutral-400">
            <span className="font-mono text-neutral-200">{part.summary}</span>
            {"discipline" in part && part.discipline && (
              <span className="rounded bg-neutral-800 px-1 py-0 text-[10px] text-neutral-300">
                {part.discipline}
              </span>
            )}
            {part.kind === "item" && entryCount > 1 && (
              <span className="text-neutral-500">({entryCount} marcas)</span>
            )}
          </div>
          {part.kind === "proposal" && part.reason && (
            <div className="mt-1 text-[11px] text-neutral-400">{part.reason}</div>
          )}
        </button>

        {/* Action buttons */}
        <div className="flex shrink-0 items-center gap-0.5">
          {(part.focusTarget || focusIds.length > 0) && (
            <button
              type="button"
              onClick={() =>
                focusAiTarget(part.focusTarget, {
                  selectIds: focusIds.length > 0 ? focusIds : undefined,
                  selectTool: focusIds.length > 0,
                })
              }
              title="Focar na planta"
              aria-label={`Focar ${part.title}`}
              className="rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100"
            >
              <Crosshair size={13} />
            </button>
          )}
          {part.kind !== "proposal" && (
            <button
              type="button"
              onClick={openAdjust}
              title="Ajustar propriedades ou trocar item"
              aria-label={`Ajustar ${part.title}`}
              className={clsx(
                "rounded p-1 transition-colors",
                adjusting
                  ? "bg-violet-500/15 text-violet-800 ring-1 ring-violet-500"
                  : "text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100",
              )}
            >
              <SlidersHorizontal size={13} />
            </button>
          )}
          <button
            type="button"
            onClick={() => acceptAiSuggestions(part.ids)}
            title={
              part.kind === "proposal"
                ? isDeleteProposal
                  ? "Confirmar exclusão proposta pela IA"
                  : "Confirmar alteração proposta pela IA"
                : "Aceitar só esta parte"
            }
            aria-label={`Aceitar ${part.title}`}
            className="rounded p-1 text-emerald-700 hover:bg-emerald-500/15 hover:text-emerald-800"
          >
            <Check size={14} />
          </button>
          <button
            type="button"
            onClick={() => rejectAiSuggestions(part.ids)}
            title={
              part.kind === "proposal"
                ? "Descartar proposta da IA sem alterar nada"
                : "Descartar só esta parte (Ctrl+Z desfaz)"
            }
            aria-label={`Descartar ${part.title}`}
            className="rounded p-1 text-neutral-400 hover:bg-red-500/15 hover:text-red-400"
          >
            <Trash2 size={13} />
          </button>
        </div>
      </div>

      {/* Inline adjustment panel */}
      {adjusting && part.kind !== "proposal" && (
        <div className="flex flex-col gap-2 border-t border-neutral-800 bg-neutral-800/45 px-3 py-2.5 text-[11px]">
          {/* Rename / Reassign for regular items */}
          {part.kind === "item" && partItem && (
            <div className="grid grid-cols-1 gap-1.5">
              <label className="flex flex-col gap-0.5 text-neutral-400">
                <span>Nome do item</span>
                <input
                  value={itemNameDraft}
                  onChange={(e) => {
                    itemNameDirtyRef.current = true;
                    setItemNameDraft(e.target.value);
                  }}
                  onBlur={commitItemRename}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                    if (e.key === "Escape") {
                      skipItemRenameRef.current = true;
                      itemNameDirtyRef.current = false;
                      setItemNameDraft(partItem.name);
                      e.currentTarget.blur();
                    }
                    e.stopPropagation();
                  }}
                  className="h-7 rounded bg-neutral-950 px-2 text-xs text-neutral-100 outline-none ring-1 ring-neutral-700 focus:ring-violet-500"
                />
              </label>

              {compatibleItems.length > 1 && (
                <label className="flex flex-col gap-0.5 text-neutral-400">
                  <span>Trocar marcações para outro item ({ITEM_KIND_LABEL[part.itemKind]})</span>
                  <select
                    value={part.itemId}
                    onChange={(e) => {
                      if (e.target.value && e.target.value !== part.itemId) {
                        reassignMeasurements(part.ids, e.target.value);
                      }
                    }}
                    className="h-7 rounded bg-neutral-950 px-2 text-xs text-neutral-100 outline-none ring-1 ring-neutral-700 focus:ring-violet-500"
                  >
                    {compatibleItems.map((it) => (
                      <option key={it.id} value={it.id}>
                        {it.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          )}

          {/* Zone location rename */}
          {part.kind === "zone" && (
            <ZoneRenameRow
              locationId={part.locationId}
              onRename={(name) => updateLocation(part.locationId, { name })}
            />
          )}

          {/* Specialty dialogs for Duct & VRF */}
          {part.kind === "duct" && (
            <button
              type="button"
              onClick={() => setDuctEditIds(part.ids)}
              className="flex items-center justify-center gap-1.5 rounded bg-cyan-500/10 px-2 py-1.5 font-medium text-cyan-800 ring-1 ring-cyan-600/40 hover:bg-cyan-500/20"
            >
              <Wind size={13} /> Editar seção, isolamento e flange
            </button>
          )}

          {part.kind === "vrf" && (
            <button
              type="button"
              onClick={() => setVrfEditIds(part.ids)}
              className="flex items-center justify-center gap-1.5 rounded bg-amber-500/15 px-2 py-1.5 font-medium text-amber-400 ring-1 ring-amber-500/40 hover:bg-amber-500/25"
            >
              <Wrench size={13} /> Editar papel, HP, curvas e sistema VRF
            </button>
          )}

          {/* Repeat + Vertical row */}
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1 text-neutral-400">
              <Repeat size={12} /> ×
              <input
                type="number"
                min={1}
                step={1}
                value={sharedRepeat ?? ""}
                placeholder={sharedRepeat === null ? "vários" : "1"}
                onChange={(e) => handleRepeatChange(e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
                className="num-input h-6 w-14 text-xs"
              />
            </label>

            {isLinearPart && (
              <label className="flex items-center gap-1 text-neutral-400">
                <ArrowUpFromLine size={12} /> Vertical
                <input
                  type="number"
                  min={0}
                  step="0.1"
                  value={sharedVertical ?? ""}
                  placeholder={sharedVertical === null ? "vários" : "0"}
                  onChange={(e) => handleVerticalChange(e.target.value)}
                  onKeyDown={(e) => e.stopPropagation()}
                  className="num-input h-6 w-16 text-xs"
                />
                <span>{project.unit}</span>
              </label>
            )}
          </div>

          {/* Label (when single marking or single kit run) */}
          {part.kind !== "zone" &&
            ((part.kind === "kit" && part.runs.length === 1) ||
              (part.kind !== "kit" && part.entries.length === 1)) && (
              <label className="flex items-center gap-1.5 text-neutral-400">
                <Tag size={12} className="shrink-0" />
                <span className="shrink-0">Rótulo</span>
                <input
                  value={labelDraft}
                  placeholder="ex.: EV-01"
                  onChange={(e) => setLabelDraft(e.target.value)}
                  onBlur={commitLabel}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                    e.stopPropagation();
                  }}
                  className="h-6 min-w-0 flex-1 rounded bg-neutral-950 px-1.5 text-xs text-neutral-100 outline-none ring-1 ring-neutral-700 focus:ring-violet-500"
                />
              </label>
            )}

          {/* Discipline override for regular items & kits */}
          {(part.kind === "item" || part.kind === "kit") && (
            <label className="flex items-center gap-1.5 text-neutral-400">
              <Layers size={12} className="shrink-0" />
              <span className="shrink-0">Disciplina</span>
              <select
                value={sharedDisciplineOverride}
                onChange={(e) => setMarkingSystem(part.ids, e.target.value)}
                className="h-6 min-w-0 flex-1 rounded bg-neutral-950 px-1.5 text-xs text-neutral-100 outline-none ring-1 ring-neutral-700 focus:ring-violet-500"
              >
                <option value="">Padrão do item</option>
                {disciplineOptions.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </label>
          )}

          {/* Location attribution override for measurements */}
          {part.kind !== "zone" &&
            (sortedLocations.length > 0 || sharedLocationOverride !== "__auto__") && (
              <label className="flex items-center gap-1.5 text-neutral-400">
                <MapPin size={12} className="shrink-0" />
                <span className="shrink-0">Local</span>
                <select
                  value={sharedLocationOverride}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v === "__mixed__") return;
                    setMarkingLocation(
                      part.ids,
                      v === "__auto__" ? undefined : v === "__none__" ? NO_LOCATION : v,
                    );
                  }}
                  className="h-6 min-w-0 flex-1 rounded bg-neutral-950 px-1.5 text-xs text-neutral-100 outline-none ring-1 ring-neutral-700 focus:ring-violet-500"
                >
                  {sharedLocationOverride === "__mixed__" && (
                    <option value="__mixed__">Vários…</option>
                  )}
                  <option value="__auto__">Automático (pela posição)</option>
                  {sortedLocations.map((loc) => (
                    <option key={loc.id} value={loc.id}>
                      {loc.name}
                    </option>
                  ))}
                  <option value="__none__">Sem local</option>
                </select>
              </label>
            )}

          {/* Kit members: allow removing one material from the kit */}
          {part.kind === "kit" && part.runs.length === 1 && (
            <div className="flex flex-col gap-1">
              <span className="text-[10px] uppercase tracking-wider text-neutral-500">
                Materiais deste kit
              </span>
              <div className="flex flex-wrap gap-1">
                {part.runs[0].members.map((m) => (
                  <span
                    key={m.id}
                    className="inline-flex items-center gap-1 rounded bg-neutral-950 px-1.5 py-0.5 text-[11px] text-neutral-200 ring-1 ring-neutral-700"
                  >
                    <span className="h-2 w-2 rounded-full" style={{ background: m.color }} />
                    <span className="max-w-[10rem] truncate">{m.itemName}</span>
                    <button
                      type="button"
                      onClick={() => removeMeasurements([m.id])}
                      title="Remover só este material do kit"
                      className="text-neutral-500 hover:text-red-400"
                    >
                      <X size={11} />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Bottom quick actions */}
          <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1">
            <button
              type="button"
              onClick={() =>
                focusAiTarget(part.focusTarget, { selectIds: part.ids, selectTool: true })
              }
              className="flex items-center gap-1 rounded bg-neutral-950 px-2 py-1 text-neutral-200 ring-1 ring-neutral-700 hover:bg-neutral-800"
              title="Selecionar na planta para mover ou ajustar vértices (também aceita como corrigida)"
            >
              <Move size={12} /> Ajustar na planta
            </button>

            {part.kind === "item" && partItem && (
              <button
                type="button"
                onClick={() => removeItem(partItem.id)}
                className="flex items-center gap-1 rounded px-2 py-1 text-red-400 hover:bg-red-500/15 hover:text-red-300"
                title="Remove o item do orçamento junto com todas as suas marcações (Ctrl+Z desfaz)"
              >
                <Trash2 size={12} /> Remover item inteiro
              </button>
            )}
          </div>
        </div>
      )}

      {/* Expanded individual markings / runs / proposal details */}
      {expanded && (
        <div className="divide-y divide-neutral-800 border-t border-neutral-800 bg-neutral-800/25">
          {part.kind === "proposal" &&
            part.details.map((line, idx) => (
              <div key={`${idx}:${line}`} className="px-3 py-1.5 text-[11px] text-neutral-300">
                {line}
              </div>
            ))}

          {part.kind === "zone" &&
            part.entries.map((entry, idx) => (
              <div
                key={entry.id}
                className="flex items-center gap-1.5 px-3 py-1.5 text-[11px] text-neutral-300"
              >
                <button
                  type="button"
                  onClick={() =>
                    focusAiTarget(
                      { drawingId: entry.drawingId, page: entry.page, box: entry.box },
                      { selectIds: [entry.id], selectTool: true },
                    )
                  }
                  className="min-w-0 flex-1 truncate text-left hover:text-neutral-100"
                >
                  Contorno {idx + 1} · Pág. {entry.page + 1}
                  {entry.repeat > 1 ? ` · ×${entry.repeat}` : ""}
                </button>
                <button
                  type="button"
                  onClick={() => acceptAiSuggestions([entry.id])}
                  title="Aceitar este contorno"
                  className="rounded p-0.5 text-emerald-700 hover:bg-emerald-500/15"
                >
                  <Check size={12} />
                </button>
                <button
                  type="button"
                  onClick={() => rejectAiSuggestions([entry.id])}
                  title="Remover este contorno"
                  className="rounded p-0.5 text-neutral-500 hover:bg-red-500/15 hover:text-red-400"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}

          {part.kind === "kit" &&
            part.runs.map((run, idx) => (
              <div key={run.linkId} className="flex flex-col gap-1 px-3 py-1.5 text-[11px]">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      focusAiTarget(
                        { drawingId: run.drawingId, page: run.page, box: run.box },
                        { selectIds: run.ids, selectTool: true },
                      )
                    }
                    className="min-w-0 flex-1 truncate text-left text-neutral-200 hover:text-neutral-100"
                  >
                    {run.label || `Trecho ${idx + 1}`} ·{" "}
                    <span className="font-mono text-neutral-400">{run.qtyLabel}</span> · Pág.{" "}
                    {run.page + 1}
                  </button>
                  <button
                    type="button"
                    onClick={() => acceptAiSuggestions(run.ids)}
                    title="Aceitar este trecho de kit"
                    className="rounded p-0.5 text-emerald-700 hover:bg-emerald-500/15"
                  >
                    <Check size={12} />
                  </button>
                  <button
                    type="button"
                    onClick={() => rejectAiSuggestions(run.ids)}
                    title="Descartar este trecho de kit"
                    className="rounded p-0.5 text-neutral-500 hover:bg-red-500/15 hover:text-red-400"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
                <div className="flex flex-wrap gap-1 pl-1">
                  {run.members.map((m) => (
                    <span
                      key={m.id}
                      className="inline-flex items-center gap-1 rounded bg-neutral-950 px-1.5 py-0.5 text-[10px] text-neutral-400 ring-1 ring-neutral-800"
                    >
                      <span className="h-1.5 w-1.5 rounded-full" style={{ background: m.color }} />
                      <span className="max-w-[9rem] truncate">{m.itemName}</span>
                      <span className="font-mono text-neutral-200">{m.qtyLabel}</span>
                    </span>
                  ))}
                </div>
              </div>
            ))}

          {(part.kind === "item" || part.kind === "duct" || part.kind === "vrf") &&
            part.entries.map((entry, idx) => (
              <div
                key={entry.id}
                className="flex items-center gap-1.5 px-3 py-1.5 text-[11px] text-neutral-300"
              >
                <button
                  type="button"
                  onClick={() =>
                    focusAiTarget(
                      { drawingId: entry.drawingId, page: entry.page, box: entry.box },
                      { selectIds: [entry.id], selectTool: true },
                    )
                  }
                  className="min-w-0 flex-1 text-left hover:text-neutral-100"
                >
                  <div className="truncate">
                    {entry.label || entry.detail || `Marcação ${idx + 1}`}
                    {entry.label && entry.detail ? ` · ${entry.detail}` : ""}
                  </div>
                  <div className="flex items-center gap-1.5 text-[10px] text-neutral-500">
                    <span className="font-mono text-neutral-200">{entry.qtyLabel}</span>
                    <span>· Pág. {entry.page + 1}</span>
                    {entry.vertical > 0 && <span>· +{entry.vertical} vert.</span>}
                    {entry.repeat > 1 && <span>· ×{entry.repeat}</span>}
                  </div>
                </button>
                {(part.kind === "duct" || part.kind === "vrf") && (
                  <button
                    type="button"
                    onClick={() =>
                      part.kind === "duct" ? setDuctEditIds([entry.id]) : setVrfEditIds([entry.id])
                    }
                    title={part.kind === "duct" ? "Editar este duto" : "Editar este trecho VRF"}
                    className="rounded p-0.5 text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100"
                  >
                    <SlidersHorizontal size={12} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => acceptAiSuggestions([entry.id])}
                  title="Aceitar só esta marcação"
                  className="rounded p-0.5 text-emerald-700 hover:bg-emerald-500/15"
                >
                  <Check size={12} />
                </button>
                <button
                  type="button"
                  onClick={() => rejectAiSuggestions([entry.id])}
                  title="Remover só esta marcação"
                  className="rounded p-0.5 text-neutral-500 hover:bg-red-500/15 hover:text-red-400"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
        </div>
      )}
    </div>
  );
}

function ZoneRenameRow({
  locationId,
  onRename,
}: {
  locationId: string;
  onRename: (name: string) => void;
}) {
  const loc = useStore((s) => s.project.locations.find((l) => l.id === locationId));
  const locName = loc?.name ?? "";
  const [draft, setDraft] = useState(locName);
  const dirtyRef = useRef(false);
  const skipCommitRef = useRef(false);

  useEffect(() => {
    if (!dirtyRef.current) {
      setDraft(locName);
    }
  }, [locName]);

  const commit = () => {
    if (skipCommitRef.current) {
      skipCommitRef.current = false;
      dirtyRef.current = false;
      setDraft(locName);
      return;
    }
    if (!dirtyRef.current) {
      setDraft(locName);
      return;
    }
    dirtyRef.current = false;
    const clean = draft.trim();
    if (!clean || clean === locName) {
      setDraft(locName);
      return;
    }
    onRename(clean);
  };
  return (
    <label className="flex flex-col gap-0.5 text-neutral-400">
      <span>Nome do local</span>
      <input
        value={draft}
        onChange={(e) => {
          dirtyRef.current = true;
          setDraft(e.target.value);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            skipCommitRef.current = true;
            dirtyRef.current = false;
            setDraft(locName);
            e.currentTarget.blur();
          }
          e.stopPropagation();
        }}
        className="h-7 rounded bg-neutral-950 px-2 text-xs text-neutral-100 outline-none ring-1 ring-neutral-700 focus:ring-violet-400"
      />
    </label>
  );
}
