import { FLANGE_LABELS, INSULATION_LABELS } from "@rlpapp/shared/engenharia/ducts";
import {
  ArrowUpFromLine,
  BookmarkPlus,
  Copy,
  CopyPlus,
  Layers,
  Link2Off,
  MapPin,
  Pencil,
  Plus,
  Repeat,
  Tag,
  X,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { runLabel } from "../lib/kits";
import { itemSheets, locationIdOf, markingSheet, NO_LOCATION } from "../lib/quantities";
import { DISCIPLINE_SUGGESTIONS, type Measurement } from "../lib/types";
import { vrfTag } from "../lib/vrf";
import { useStore } from "../store";
import { duplicateOffset } from "../viewport";
import { Button } from "./ui";

/**
 * Shown while measurements are selected: the vertical length of linear runs (risers and drops
 * the plan does not show), the discipline (budget tab) the markings go to, the drawing label of
 * one marking or kit group and, for a kit group,
 * its members, add an item, ungroup. Copy and duplicate are here too, for whoever does not know
 * Ctrl+C / Ctrl+D.
 */
export function SelectionBar() {
  const selection = useStore((s) => s.selection);
  const memorySaving = useStore((s) => s.agentMemorySync.saving);
  const project = useStore((s) => s.project);
  const {
    removeMeasurements,
    unlinkMeasurements,
    addToGroup,
    setVertical,
    setRepeat,
    setDuctEditIds,
    setVrfEditIds,
    copySelection,
    duplicateSelection,
    rememberSymbol,
  } = useStore.getState();
  const info = useMemo(() => {
    const sel = new Set(selection);
    const items = new Map(project.items.map((i) => [i.id, i]));
    const selected = project.measurements.filter((m) => sel.has(m.id));
    const linear = selected.filter((m) => items.get(m.itemId)?.kind === "linear");
    const linked = selected.filter((m) => m.linkId);
    const linkId = linked[0]?.linkId;
    const group =
      linkId && linked.length === selected.length && linked.every((m) => m.linkId === linkId)
        ? { linkId, members: linked }
        : null;
    const verticals = new Set(linear.map((m) => m.vertical ?? 0));
    const repeats = new Set(selected.map((m) => m.repeat ?? 1));
    // duct and VRF runs follow their network / system: their discipline is set on the item
    const budgeted = selected.filter((m) => {
      const item = items.get(m.itemId);
      return item && !item.derived;
    });
    const sheets = new Set(
      budgeted.map((m) => {
        const item = items.get(m.itemId);
        return item ? markingSheet(project, m, item) : "";
      }),
    );
    return { items, selected, linear, group, verticals, repeats, budgeted, sheets };
  }, [selection, project]);
  if (info.selected.length === 0) return null;
  const { items, selected, linear, group, verticals, repeats, budgeted, sheets } = info;
  const repeat = repeats.size === 1 ? [...repeats][0] : null;
  const inGroup = new Set(group?.members.map((m) => m.itemId));
  const candidates = project.items.filter((i) => !inGroup.has(i.id) && i.kind !== "area");
  const vertical = verticals.size === 1 ? [...verticals][0] : null;

  return (
    <div className="absolute bottom-3 left-1/2 z-20 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-1.5 rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 text-xs shadow-xl">
      {group ? (
        <span className="mr-1 font-medium text-neutral-100">
          Kit · {group.members.length} itens
        </span>
      ) : (
        <span className="mr-1 font-medium text-neutral-100">
          {selected.length} {selected.length === 1 ? "medição" : "medições"}
        </span>
      )}
      <label
        className="flex items-center gap-1 text-neutral-400"
        title="Multiplicador: quantas vezes cada medição selecionada conta (ex.: 10 andares iguais medidos uma vez)"
      >
        <Repeat size={13} /> ×
        <input
          type="number"
          min={1}
          step={1}
          value={repeat ?? ""}
          placeholder={repeat === null ? "vários" : "1"}
          onChange={(e) => {
            const v = Number(e.target.value);
            setRepeat(
              selected.map((m) => m.id),
              Number.isFinite(v) && v >= 1 ? v : 1,
            );
          }}
          className="num-input w-14"
        />
      </label>
      {budgeted.length > 0 && (
        <SystemField
          key={`${budgeted.map((m) => m.id).join(",")}:${[...sheets].join(",")}`}
          members={budgeted}
          current={sheets.size === 1 ? [...sheets][0] : null}
          overridden={budgeted.some((m) => m.system)}
        />
      )}
      {(project.locations.length > 0 || selected.some((m) => m.locationId !== undefined)) && (
        <LocationField members={selected} />
      )}
      {selection.length === selected.length && (group || selected.length === 1) && (
        <LabelField
          key={`${selected.map((m) => m.id).join(",")}:${selected[0].label ?? ""}`}
          members={selected}
        />
      )}
      {linear.length > 0 && (
        <label
          className="flex items-center gap-1 text-neutral-400"
          title="Comprimento vertical (prumadas, descidas) somado a cada trecho selecionado"
        >
          <ArrowUpFromLine size={13} /> Vertical
          <input
            type="number"
            min={0}
            step="0.1"
            value={vertical ?? ""}
            placeholder={vertical === null ? "vários" : "0"}
            onChange={(e) => {
              const v = Number(e.target.value);
              setVertical(
                linear.map((m) => m.id),
                Number.isFinite(v) && v > 0 ? v : 0,
              );
            }}
            className="num-input w-16"
          />
          <span>{project.unit}</span>
        </label>
      )}
      {(() => {
        const ducts = selected.filter((m) => m.duct);
        if (ducts.length === 0) return null;
        const d = ducts[0].duct;
        return (
          <>
            <span className="rounded bg-neutral-800 px-1.5 py-0.5 text-neutral-200 ring-1 ring-neutral-700">
              {ducts.length === 1 && d
                ? `Duto ${d.a}×${d.b} cm · ${INSULATION_LABELS[d.insulation]} · ${FLANGE_LABELS[d.flange]}`
                : `${ducts.length} dutos`}
            </span>
            <Button
              onClick={() => setDuctEditIds(ducts.map((m) => m.id))}
              title="Alterar seção, isolamento ou flange destes dutos"
            >
              <Pencil size={14} /> Editar duto
            </Button>
          </>
        );
      })()}
      {(() => {
        const vrfs = selected.filter((m) => m.vrf);
        if (vrfs.length === 0) return null;
        const first = vrfs[0];
        const hp = items.get(first.itemId)?.vrf?.hp ?? 0;
        return (
          <>
            <span className="rounded bg-neutral-800 px-1.5 py-0.5 text-neutral-200 ring-1 ring-neutral-700">
              {vrfs.length === 1 && first.vrf
                ? `VRF · ${vrfTag(first.vrf, hp)}`
                : `${vrfs.length} trechos VRF`}
            </span>
            <Button
              onClick={() => setVrfEditIds(vrfs.map((m) => m.id))}
              title="Alterar tipo, capacidade, curvas ou sistema destes trechos"
            >
              <Pencil size={14} /> Editar VRF
            </Button>
          </>
        );
      })()}
      {group?.members.map((m) => {
        const item = items.get(m.itemId);
        return (
          <span
            key={m.id}
            className="flex items-center gap-1 rounded bg-neutral-800 px-1.5 py-0.5 text-neutral-200 ring-1 ring-neutral-700"
          >
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: item?.color }} />
            {item?.name ?? "?"}
            {item?.factor && item.factor !== 1 && (
              <span className="text-neutral-500">×{item.factor}</span>
            )}
            <button
              type="button"
              title="Remover este item do grupo (apaga só esta medição)"
              onClick={() => removeMeasurements([m.id])}
              className="rounded text-neutral-500 hover:text-red-400"
              aria-label={`Remover ${item?.name ?? "item"} do grupo`}
            >
              <X size={12} />
            </button>
          </span>
        );
      })}
      {group && candidates.length > 0 && (
        <label className="flex items-center gap-1 text-neutral-400">
          <Plus size={13} />
          <select
            value=""
            onChange={(e) => {
              if (e.target.value) addToGroup(group.linkId, e.target.value);
            }}
            className="h-7 max-w-[12rem] rounded bg-neutral-800 px-1 text-xs ring-1 ring-neutral-700"
            title="Adicionar um item existente ao grupo, com a mesma geometria"
          >
            <option value="">adicionar item…</option>
            {candidates.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {group && (
        <Button
          onClick={() => unlinkMeasurements(selection)}
          title="Desagrupar: as medições passam a ser independentes (ficam sobrepostas)"
        >
          <Link2Off size={14} /> Desagrupar
        </Button>
      )}
      {selected.length === 1 && items.get(selected[0].itemId)?.kind === "count" && (
        <Button
          disabled={memorySaving}
          onClick={() => void rememberSymbol(selected[0].id)}
          title="Guarda o desenho em volta desta marca na memória da IA da empresa, como exemplo do símbolo deste item nas próximas plantas de todos"
        >
          <BookmarkPlus size={14} /> Lembrar símbolo
        </Button>
      )}
      <Button
        onClick={() => copySelection()}
        title="Copiar a seleção (Ctrl+C); Ctrl+V cola sob o cursor em qualquer página ou planta, Ctrl+Shift+V nas mesmas coordenadas"
      >
        <Copy size={14} /> Copiar
      </Button>
      <Button
        onClick={() => duplicateSelection(duplicateOffset())}
        title="Duplicar a seleção ao lado, na mesma página (Ctrl+D)"
      >
        <CopyPlus size={14} /> Duplicar
      </Button>
    </div>
  );
}

/**
 * The discipline (budget tab) of the selected markings, with their kit groups: the same item can
 * be AC Pesado here and AC Leve elsewhere. Applies on Enter, leaving the field or picking a
 * suggestion; the reset button returns them to their items' own discipline.
 */
function SystemField({
  members,
  current,
  overridden,
}: {
  members: Measurement[];
  /** The tab all of them are on, or null when they differ. */
  current: string | null;
  /** Some of them carry their own discipline (not their item's). */
  overridden: boolean;
}) {
  const project = useStore((s) => s.project);
  const options = useMemo(
    () =>
      Array.from(new Set([...[...itemSheets(project).values()].flat(), ...DISCIPLINE_SUGGESTIONS])),
    [project],
  );
  const [draft, setDraft] = useState(current ?? "");
  const cancelled = useRef(false);
  const ids = members.map((m) => m.id);
  const apply = (v: string) => {
    if (cancelled.current) {
      cancelled.current = false;
      setDraft(current ?? "");
      return;
    }
    const text = v.trim();
    if (!text || text === current) {
      setDraft(current ?? "");
      return;
    }
    useStore.getState().setMarkingSystem(ids, text);
  };
  return (
    <label
      className="flex items-center gap-1 text-neutral-400"
      title="Disciplina (aba da planilha) destas marcações e dos kits delas; as outras marcações do mesmo item não mudam"
    >
      <Layers size={13} /> Disciplina
      <datalist id="marking-systems">
        {options.map((o) => (
          <option key={o} value={o} />
        ))}
      </datalist>
      <input
        list="marking-systems"
        value={draft}
        placeholder={current === null ? "várias" : "disciplina"}
        onChange={(e) => {
          setDraft(e.target.value);
          if (options.includes(e.target.value) && e.target.value !== current) {
            apply(e.target.value);
          }
        }}
        onBlur={() => apply(draft)}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            cancelled.current = true;
            e.currentTarget.blur();
          }
          e.stopPropagation();
        }}
        className="h-6 w-36 rounded bg-neutral-800 px-1.5 text-xs text-neutral-100 outline-none ring-1 ring-neutral-700 placeholder:text-neutral-500 focus:ring-orange-400"
      />
      {overridden && (
        <button
          type="button"
          onClick={() => useStore.getState().setMarkingSystem(ids, "")}
          title="Voltar à disciplina de cada item"
          aria-label="Voltar à disciplina de cada item"
          className="rounded text-neutral-500 hover:text-neutral-100"
        >
          <X size={12} />
        </button>
      )}
    </label>
  );
}

/**
 * Explicit location attribution for the selected markings (and their kit groups): overrides the
 * geometric containment so piping or insulation passing through a corridor can still belong to
 * the apartment it serves. Empty/auto reverts to geometric position.
 */
function LocationField({ members }: { members: Measurement[] }) {
  const project = useStore((s) => s.project);
  const items = useMemo(() => new Map(project.items.map((i) => [i.id, i])), [project.items]);
  const overrides = new Set(members.map((m) => m.locationId));
  const overridden = members.some((m) => m.locationId !== undefined);
  const autoLocations = new Set(
    members.map((m) => {
      const item = items.get(m.itemId);
      return item ? locationIdOf(project, { ...m, locationId: undefined }, item.kind) : NO_LOCATION;
    }),
  );
  const autoLabel =
    autoLocations.size === 1
      ? (project.locations.find((l) => l.id === [...autoLocations][0])?.name ?? "Sem local")
      : "vários";

  // Select encoding: "__auto__" = undefined (geometric), "__mixed__" = mixed overrides,
  // "__none__" = "" (Sem local), else location id
  const value =
    overrides.size > 1
      ? "__mixed__"
      : overrides.has(undefined)
        ? "__auto__"
        : overrides.has(NO_LOCATION)
          ? "__none__"
          : ([...overrides][0] ?? "__auto__");
  const ids = members.map((m) => m.id);
  const sortedLocations = useMemo(
    () =>
      [...project.locations].sort((a, b) =>
        a.name.localeCompare(b.name, "pt-BR", { numeric: true }),
      ),
    [project.locations],
  );

  return (
    <label
      className="flex items-center gap-1 text-neutral-400"
      title="Local a que estas marcações pertencem no orçamento (sobrepõe a posição geométrica na planta)"
    >
      <MapPin size={13} /> Local
      <select
        value={value}
        onChange={(e) => {
          const v = e.target.value;
          if (v === "__mixed__") return;
          useStore
            .getState()
            .setMarkingLocation(
              ids,
              v === "__auto__" ? undefined : v === "__none__" ? NO_LOCATION : v,
            );
        }}
        className="h-6 max-w-[11rem] rounded bg-neutral-800 px-1.5 text-xs text-neutral-100 outline-none ring-1 ring-neutral-700 focus:ring-orange-400"
      >
        {value === "__mixed__" && <option value="__mixed__">vários…</option>}
        <option value="__auto__">Automático ({autoLabel})</option>
        {sortedLocations.map((loc) => (
          <option key={loc.id} value={loc.id}>
            {loc.name}
          </option>
        ))}
        <option value="__none__">Sem local</option>
      </select>
      {overridden && (
        <button
          type="button"
          onClick={() => useStore.getState().setMarkingLocation(ids, undefined)}
          title="Voltar ao local automático pela posição na planta"
          aria-label="Voltar ao local automático"
          className="rounded text-neutral-500 hover:text-neutral-100"
        >
          <X size={12} />
        </button>
      )}
    </label>
  );
}

/**
 * The drawing label of one marking or one kit group: typed text replaces the kit's label on
 * every member (one undo step, on Enter or leaving the field); empty brings the kit's back.
 * The placeholder shows the label in use without an override.
 */
function LabelField({ members }: { members: Measurement[] }) {
  const kits = useStore((s) => s.catalog.kits);
  const own = members[0]?.label ?? "";
  const [draft, setDraft] = useState(own);
  const cancelled = useRef(false);
  const inherited = members[0] ? runLabel({ ...members[0], label: undefined }, kits) : undefined;
  const apply = () => {
    if (cancelled.current) {
      cancelled.current = false;
      setDraft(own);
      return;
    }
    if (draft.trim() === own.trim()) return;
    useStore.getState().setMarkingLabel(
      members.map((m) => m.id),
      draft,
    );
  };
  return (
    <label
      className="flex items-center gap-1 text-neutral-400"
      title={
        inherited
          ? `Rótulo no desenho, antes da quantidade. Vazio: o do kit (${inherited})`
          : "Rótulo no desenho, antes da quantidade (ex.: VE-01). Vazio: sem rótulo"
      }
    >
      <Tag size={13} /> Rótulo
      <input
        value={draft}
        placeholder={inherited ?? "ex.: VE-01"}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={apply}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            cancelled.current = true;
            e.currentTarget.blur();
          }
          e.stopPropagation();
        }}
        className="h-6 w-40 rounded bg-neutral-800 px-1.5 text-xs text-neutral-100 outline-none ring-1 ring-neutral-700 placeholder:text-neutral-500 focus:ring-orange-400"
      />
    </label>
  );
}
