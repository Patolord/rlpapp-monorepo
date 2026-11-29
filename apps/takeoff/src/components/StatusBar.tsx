import { errorMessage } from "@rlpapp/shared/errors";
import clsx from "clsx";
import {
  ChevronLeft,
  ChevronRight,
  Cloud,
  CloudAlert,
  GitCompare,
  Grid3x3,
  Magnet,
  Maximize,
  PaintBucket,
  Proportions,
  Sparkles,
  Tag,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { catalogSyncState } from "../lib/catalogSync";
import type { LabelMode, LabelSizePreset } from "../lib/labelLayout";
import { ALT, MOD } from "../lib/platform";
import { pageScale } from "../lib/quantities";
import { useDoc } from "../lib/session";
import { activeDrawing } from "../lib/types";
import { useLabelStats, useStore } from "../store";
import { viewerApi } from "../viewerApi";
import { useViewport } from "../viewport";
import { ScalePicker } from "./ScalePicker";
import { Kbd } from "./ui";

/** A bottom-bar toggle (snap, ortho): a small chip that lights up while on. */
function Toggle({
  on,
  label,
  hint,
  icon: Icon,
  onClick,
}: {
  on: boolean;
  label: string;
  hint: string;
  icon: typeof Magnet;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      title={`${label} (${hint})`}
      className={clsx(
        "flex items-center gap-1 rounded px-1.5 py-0.5 ring-1",
        on
          ? "bg-orange-500/15 text-orange-300 ring-orange-400/60"
          : "text-neutral-400 ring-neutral-700 hover:bg-neutral-700 hover:text-neutral-200",
      )}
    >
      <Icon size={13} />
      {label}
    </button>
  );
}

/**
 * Shown while the AI agent endpoint is on (or failed to start): a reminder that an assistant
 * can mark on this takeoff, and the way back to its dialog. Proposals waiting in the agent's
 * memory are counted here too.
 */
function AgentChip() {
  const status = useStore((s) => s.agentServer.status);
  const agentRunning = useStore((s) => s.agentRunning);
  const proposals = useStore(
    (s) => s.agentMemory.entries.filter((e) => e.status === "proposta").length,
  );
  const setAgentDialogOpen = useStore((s) => s.setAgentDialogOpen);
  const setAgentPanelOpen = useStore((s) => s.setAgentPanelOpen);
  if (!agentRunning && status === "off" && proposals === 0) return null;
  const failed = !agentRunning && status === "error";
  return (
    <button
      type="button"
      onClick={() => (agentRunning ? setAgentPanelOpen(true) : setAgentDialogOpen(true))}
      title={
        agentRunning
          ? "Agente de IA embutido analisando a planta. Clique para abrir o painel"
          : failed
            ? "O agente de IA não ligou. Clique para ver o motivo"
            : proposals > 0
              ? `${proposals} memória(s) proposta(s) pela IA à espera de aprovação`
              : "Agente de IA ligado: um assistente neste computador pode marcar neste takeoff"
      }
      className={clsx(
        "flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 ring-1",
        failed
          ? "text-red-300 ring-red-400/60"
          : "bg-violet-500/10 text-violet-300 ring-violet-400/70",
      )}
    >
      <Sparkles size={13} className={clsx(agentRunning && "animate-pulse")} />
      {agentRunning ? "IA trabalhando" : failed ? "IA: erro" : status === "on" ? "IA ligada" : "IA"}
      {proposals > 0 && <span className="font-mono">· {proposals}</span>}
    </button>
  );
}

/**
 * How current the company catalog is ("há 5 min"), in a warning tint when out of date (over a
 * day old, never fetched, last refresh failed, signed out). Click refreshes it.
 */
function CatalogSyncChip() {
  const fetchedAt = useStore((s) => s.catalog.fetchedAt);
  const pending = useStore((s) => s.catalog.outbox.length);
  const signedIn = useStore((s) => s.account.status === "signedIn");
  const syncing = useStore((s) => s.catalogSyncing);
  const error = useStore((s) => s.catalogSyncError);
  // the "há N min" text ages on its own
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  // a catalog that arrived after the last tick reads "agora", not minutes in the future
  const arrived = fetchedAt ? Date.parse(fetchedAt) : 0;
  const sync = catalogSyncState({
    fetchedAt,
    signedIn,
    error,
    pending,
    now: Math.max(now, Number.isFinite(arrived) ? arrived : 0),
  });
  const Icon = sync.stale ? CloudAlert : Cloud;
  return (
    <button
      type="button"
      disabled={syncing}
      title={sync.title}
      onClick={() => {
        const { refreshCatalog, setStatus } = useStore.getState();
        void refreshCatalog()
          .then((n) => setStatus(`Catálogo atualizado: ${n} materiais`))
          .catch((e) => setStatus(`Catálogo não atualizado: ${errorMessage(e, String(e))}`));
      }}
      className={clsx(
        "flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-neutral-700 disabled:opacity-60",
        sync.stale ? "text-amber-400/90" : "text-neutral-400",
      )}
    >
      <Icon size={13} className={clsx(syncing && "animate-pulse")} />
      {syncing ? "atualizando…" : sync.label}
    </button>
  );
}

const LABEL_MODES: { mode: LabelMode; label: string; title: string }[] = [
  {
    mode: "auto",
    label: "Auto",
    title: "Posiciona sem sobrepor e oculta o excesso neste zoom (passe o mouse para ver)",
  },
  {
    mode: "all",
    label: "Todos",
    title: "Mostra todos os rótulos, reposicionando para evitar sobreposição",
  },
  {
    mode: "hover",
    label: "Mouse",
    title: "Mostra rótulos somente ao passar o mouse ou selecionar",
  },
  {
    mode: "off",
    label: "Ocultos",
    title: "Oculta todos os rótulos das marcações e locais",
  },
];

const LABEL_SIZES: { size: LabelSizePreset; label: string; title: string }[] = [
  { size: "sm", label: "P", title: "Pequeno" },
  { size: "md", label: "M", title: "Médio" },
  { size: "lg", label: "G", title: "Grande" },
];

/** Bottom-bar control for canvas label visibility, compactness, size and opacity. */
function LabelsControl({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const mode = useStore((s) => s.labelMode);
  const compact = useStore((s) => s.labelCompact);
  const opacity = useStore((s) => s.labelOpacity);
  const size = useStore((s) => s.labelSize);
  const total = useLabelStats((s) => s.total);
  const hidden = useLabelStats((s) => s.hidden);
  const { setLabelMode, setLabelCompact, setLabelOpacity, setLabelSize } = useStore.getState();

  const chipLabel =
    mode === "auto"
      ? hidden > 0
        ? `rótulos (${total - hidden}/${total})`
        : "rótulos"
      : mode === "all"
        ? "rótulos: todos"
        : mode === "hover"
          ? "rótulos: mouse"
          : "sem rótulos";
  const chipTitle =
    mode === "auto" && hidden > 0
      ? `Rótulos no desenho: ${total - hidden} de ${total} visíveis neste zoom (aproxime ou passe o mouse para ver · Shift+L alterna)`
      : "Rótulos no desenho (Shift+L alterna rapidamente)";
  const accented = mode !== "auto" || compact;
  const off = mode === "off";

  return (
    <div className="relative">
      <button
        type="button"
        onClick={onToggle}
        title={chipTitle}
        aria-expanded={open}
        className={clsx(
          "flex items-center gap-1 rounded px-1.5 py-0.5 ring-1",
          accented
            ? "bg-orange-500/15 text-orange-300 ring-orange-400"
            : "ring-neutral-700 text-neutral-200 hover:bg-neutral-700",
        )}
      >
        <Tag size={14} />
        {chipLabel}
      </button>
      {open && (
        <div className="absolute bottom-8 left-0 z-20 w-72 whitespace-normal rounded-lg border border-neutral-700 bg-neutral-900 p-3 text-xs shadow-xl">
          <div className="mb-2 font-semibold text-neutral-100">Rótulos no desenho</div>
          <div className="grid grid-cols-4 overflow-hidden rounded ring-1 ring-neutral-700">
            {LABEL_MODES.map((m) => (
              <button
                key={m.mode}
                type="button"
                aria-pressed={mode === m.mode}
                title={m.title}
                onClick={() => setLabelMode(m.mode)}
                className={clsx(
                  "px-2 py-1 text-[11px] font-medium",
                  mode === m.mode
                    ? "bg-orange-500/20 text-orange-200"
                    : "bg-neutral-800/70 text-neutral-400 hover:bg-neutral-800 hover:text-neutral-200",
                )}
              >
                {m.label}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-[11px] text-neutral-400">
            {mode === "auto"
              ? hidden > 0
                ? `${hidden} de ${total} ocultos neste zoom — aproxime ou passe o mouse para ver.`
                : "Posiciona sem sobrepor e oculta o excesso quando há muitos itens."
              : mode === "all"
                ? "Mostra todos os rótulos, reposicionando para evitar sobreposição."
                : mode === "hover"
                  ? "Mostra rótulos somente ao passar o mouse ou selecionar."
                  : "Todos os rótulos das marcações e locais ficam ocultos."}
          </p>
          <label
            className={clsx("mt-2.5 flex items-center gap-2 text-neutral-300", off && "opacity-40")}
            title="Encurta rótulos longos; o texto completo aparece ao passar o mouse ou selecionar"
          >
            <input
              type="checkbox"
              checked={compact}
              disabled={off}
              onChange={(e) => setLabelCompact(e.target.checked)}
            />
            Rótulos compactos
          </label>
          <div
            className={clsx("mt-2 flex items-center gap-2 text-neutral-400", off && "opacity-40")}
          >
            <span>Tamanho</span>
            <div className="ml-auto inline-flex overflow-hidden rounded ring-1 ring-neutral-700">
              {LABEL_SIZES.map((s) => (
                <button
                  key={s.size}
                  type="button"
                  aria-pressed={size === s.size}
                  disabled={off}
                  title={s.title}
                  onClick={() => setLabelSize(s.size)}
                  className={clsx(
                    "px-2 py-0.5 text-[11px] font-medium disabled:cursor-default",
                    size === s.size
                      ? "bg-orange-500/20 text-orange-200"
                      : "bg-neutral-800/70 text-neutral-400 hover:bg-neutral-800 hover:text-neutral-200",
                  )}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>
          <label
            className={clsx("mt-2 flex items-center gap-2 text-neutral-400", off && "opacity-40")}
          >
            Opacidade
            <input
              type="range"
              min={30}
              max={100}
              step={5}
              value={Math.round(opacity * 100)}
              onChange={(e) => setLabelOpacity(Number(e.target.value) / 100)}
              disabled={off}
              className="min-w-0 flex-1 accent-brand"
            />
            <span className="w-9 text-right font-mono">{Math.round(opacity * 100)}%</span>
          </label>
          <p className="mt-2 text-[11px] text-neutral-500">
            Só muda a exibição; o relatório PDF não é afetado. <Kbd>Shift</Kbd>+<Kbd>L</Kbd> alterna
            rapidamente.
          </p>
        </div>
      )}
    </div>
  );
}

/** True under `vite` / `tauri dev`; false in the packaged app. */
const DEV = import.meta.env.DEV;

const HINTS: Record<string, React.ReactNode> = {
  select: (
    <>
      Clique para selecionar · arraste para mover · <Kbd>{ALT}</Kbd>+clique num texto nomeia o item
      · <Kbd>{ALT}</Kbd>+arraste sobre a legenda cria itens
    </>
  ),
  pan: "Arraste para mover a vista · roda do mouse para zoom",
  count: "Clique para marcar uma contagem",
  linear: (
    <>
      Clique nos pontos · <Kbd>Enter</Kbd>, duplo clique ou botão direito para concluir ·{" "}
      <Kbd>Backspace</Kbd> desfaz um ponto
    </>
  ),
  area: (
    <>
      Clique nos pontos · clique no primeiro ponto ou <Kbd>Enter</Kbd> para fechar
    </>
  ),
  rect: "Arraste um retângulo",
  magic: "Clique dentro de um ambiente fechado para detectar o contorno",
  calibrate: "Clique em dois pontos de distância conhecida",
  duct: (
    <>
      Clique nos pontos do duto · <Kbd>Enter</Kbd> conclui e pede lado maior × lado menor
    </>
  ),
  vrf: (
    <>
      Clique nos pontos da linha frigorígena · <Kbd>Enter</Kbd> conclui e pede o tipo do trecho
      (condensadora, intermediário, evaporadora) e a capacidade
    </>
  ),
  kit: (
    <>
      Preset linear: clique nos pontos e <Kbd>Enter</Kbd> conclui · preset de contagem: um clique
      coloca todos os componentes, agrupados
    </>
  ),
  similar: (
    <>
      Arraste uma caixa justa ao redor de um símbolo: os parecidos aparecem como prévia, clique
      exclui, <Kbd>Enter</Kbd> marca · <Kbd>{MOD}</Kbd>+<Kbd>K</Kbd> abre o catálogo
    </>
  ),
  zone: (
    <>
      Delimite o local clicando nos pontos · clique no primeiro ponto ou <Kbd>Enter</Kbd> para
      fechar e dar nome
    </>
  ),
};

export function StatusBar() {
  const page = useStore((s) => s.page);
  const tool = useStore((s) => s.tool);
  const snap = useStore((s) => s.snap);
  const ortho = useStore((s) => s.ortho);
  const status = useStore((s) => s.status);
  const scale = useStore((s) => pageScale(s.project, s.project.activeDrawingId, s.page));
  const selCount = useStore((s) => s.selection.length);
  const activeKitId = useStore((s) => s.activeKitId);
  const activeKitName = useStore(
    (s) => s.catalog.kits.find((k) => k.id === s.activeKitId)?.name ?? null,
  );
  const zoneFilterName = useStore((s) =>
    s.zoneFilter === null
      ? null
      : s.zoneFilter === ""
        ? "Sem local"
        : (s.project.locations.find((l) => l.id === s.zoneFilter)?.name ?? null),
  );
  const setZoneFilter = useStore((s) => s.setZoneFilter);
  const drawSystem = useStore((s) => s.drawSystem);
  const fillOpacity = useStore((s) => s.fillOpacity);
  const fillsVisible = useStore((s) => s.fillsVisible);
  const { setFillOpacity, setFillsVisible } = useStore.getState();
  const [popover, setPopover] = useState<"fill" | "labels" | null>(null);
  const popoversRef = useRef<HTMLDivElement>(null);
  const open = useStore((s) => s.scalePickerOpen);
  useEffect(() => {
    if (!popover) return;
    const onDown = (e: PointerEvent) => {
      if (popoversRef.current && !popoversRef.current.contains(e.target as Node)) {
        setPopover(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setPopover(null);
      }
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [popover]);
  const numPages = useDoc((s) => s.numPages);
  const { setPage, setScalePickerOpen } = useStore.getState();
  const { toggleSnap, toggleOrtho } = useStore.getState();
  const compare = useStore((s) => s.compareRevision);
  const previousRevision = useStore(
    (s) => activeDrawing(s.project)?.revisions?.at(-1)?.name ?? null,
  );
  const [zoom, setZoom] = useState(useViewport.getState().zoom);
  useEffect(() => useViewport.subscribe((v) => setZoom(v.zoom)), []);
  const zoomButton = (
    label: string,
    hint: string,
    Icon: typeof ZoomIn,
    onClick: () => void,
    disabled = false,
  ) => (
    <button
      type="button"
      className="rounded p-0.5 hover:bg-neutral-700 disabled:opacity-30"
      disabled={disabled}
      onClick={onClick}
      title={`${label} (${hint})`}
      aria-label={label}
    >
      <Icon size={14} />
    </button>
  );

  return (
    <div
      className={clsx(
        "relative flex h-7 items-center gap-3 whitespace-nowrap border-t px-2 text-[12px]",
        // development build (vite / tauri dev): amber bar so it is never mistaken for the installed app
        DEV
          ? "border-amber-500/60 bg-amber-900/60 text-amber-100"
          : "border-neutral-800 bg-neutral-900 text-neutral-400",
      )}
    >
      {DEV && (
        <span
          title="Build de desenvolvimento (vite / tauri dev), não o app instalado"
          className="rounded bg-amber-400 px-1.5 py-px font-mono text-[10px] font-bold leading-4 text-amber-950"
        >
          DEV
        </span>
      )}
      <div className="flex items-center gap-0.5">
        <button
          type="button"
          className="rounded p-0.5 hover:bg-neutral-700 disabled:opacity-30"
          disabled={page <= 0}
          onClick={() => setPage(page - 1)}
          aria-label="Página anterior"
        >
          <ChevronLeft size={16} />
        </button>
        <span className="font-mono text-neutral-200">
          {numPages ? page + 1 : 0} / {numPages}
        </span>
        <button
          type="button"
          className="rounded p-0.5 hover:bg-neutral-700 disabled:opacity-30"
          disabled={page >= numPages - 1}
          onClick={() => setPage(page + 1)}
          aria-label="Próxima página"
        >
          <ChevronRight size={16} />
        </button>
      </div>
      <div className="flex items-center gap-0.5" title="Zoom da vista (roda do mouse também)">
        {zoomButton("Afastar", "−", ZoomOut, () => viewerApi.current?.zoomBy(0.8), !numPages)}
        <span className="w-10 text-center font-mono text-neutral-200">
          {(zoom * 100).toFixed(0)}%
        </span>
        {zoomButton("Aproximar", "+", ZoomIn, () => viewerApi.current?.zoomBy(1.25), !numPages)}
        {zoomButton("Ajustar página", "F", Maximize, () => viewerApi.current?.fit(), !numPages)}
      </div>
      <button
        type="button"
        onClick={() => {
          setPopover(null);
          setScalePickerOpen(!open);
        }}
        className={`flex items-center gap-1 rounded px-1.5 py-0.5 ring-1 ${
          scale
            ? "ring-neutral-700 text-neutral-200 hover:bg-neutral-700"
            : "bg-amber-500/15 text-amber-300 ring-amber-500/50"
        }`}
        title="Escala da página"
      >
        <Proportions size={14} />
        {scale ? scale.label : "Definir escala"}
      </button>
      <div ref={popoversRef} className="flex items-center gap-2">
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setScalePickerOpen(false);
              setPopover(popover === "fill" ? null : "fill");
            }}
            title="Preenchimento das áreas e locais (Shift+Z alterna contorno/preenchido)"
            aria-expanded={popover === "fill"}
            className={`flex items-center gap-1 rounded px-1.5 py-0.5 ring-1 ${
              fillsVisible
                ? "ring-neutral-700 text-neutral-200 hover:bg-neutral-700"
                : "bg-orange-500/15 text-orange-300 ring-orange-400"
            }`}
          >
            <PaintBucket size={14} />
            {fillsVisible ? `${Math.round(fillOpacity * 100)}%` : "contorno"}
          </button>
          {popover === "fill" && (
            <div className="absolute bottom-8 left-0 z-20 w-64 whitespace-normal rounded-lg border border-neutral-700 bg-neutral-900 p-3 text-xs shadow-xl">
              <div className="mb-2 font-semibold text-neutral-100">Preenchimento (hachura)</div>
              <label className="flex items-center gap-2 text-neutral-400">
                <input
                  type="checkbox"
                  checked={fillsVisible}
                  onChange={(e) => setFillsVisible(e.target.checked)}
                />
                Preencher áreas e locais
              </label>
              <label className="mt-2 flex items-center gap-2 text-neutral-400">
                Opacidade
                <input
                  type="range"
                  min={5}
                  max={100}
                  step={5}
                  value={Math.round(fillOpacity * 100)}
                  onChange={(e) => setFillOpacity(Number(e.target.value) / 100)}
                  disabled={!fillsVisible}
                  className="min-w-0 flex-1 accent-brand"
                />
                <span className="w-9 text-right font-mono">{Math.round(fillOpacity * 100)}%</span>
              </label>
              <p className="mt-2 text-[11px] text-neutral-500">
                Só muda a exibição; as quantidades não são afetadas. <Kbd>Shift</Kbd>+<Kbd>Z</Kbd>{" "}
                alterna rapidamente.
              </p>
            </div>
          )}
        </div>
        <LabelsControl
          open={popover === "labels"}
          onToggle={() => {
            setScalePickerOpen(false);
            setPopover(popover === "labels" ? null : "labels");
          }}
        />
      </div>
      <Toggle
        on={snap}
        label="snap"
        hint="S: encaixa nos traços do desenho"
        icon={Magnet}
        onClick={toggleSnap}
      />
      <Toggle
        on={ortho}
        label="orto"
        hint="O ou segure Shift: trava em 45°"
        icon={Grid3x3}
        onClick={toggleOrtho}
      />
      {previousRevision && (
        <Toggle
          on={compare}
          label="comparar"
          hint={`sobrepõe a revisão anterior, ${previousRevision}: vermelho = só na antiga, azul = só na nova, preto = igual`}
          icon={GitCompare}
          onClick={() => useStore.getState().setCompareRevision(!compare)}
        />
      )}
      {zoneFilterName && (
        <button
          type="button"
          onClick={() => setZoneFilter(null)}
          title="Limpar o filtro de local"
          className="rounded bg-orange-500/15 px-1.5 py-0.5 text-orange-300 ring-1 ring-orange-400/60"
        >
          local: {zoneFilterName} ×
        </button>
      )}
      {drawSystem && (
        <button
          type="button"
          onClick={() => useStore.getState().setDrawSystem(null)}
          title={`Novas marcações vão para a disciplina ${drawSystem}, de qualquer item ou kit (escolha em Itens → Marcar em). Clique para voltar à disciplina de cada item`}
          className="rounded bg-orange-500/15 px-1.5 py-0.5 text-orange-300 ring-1 ring-orange-400/60"
        >
          marcando em: {drawSystem} ×
        </button>
      )}
      {tool === "kit" && (
        <button
          type="button"
          onClick={() => useStore.getState().setKitPickerOpen(true)}
          title="Trocar o preset do kit"
          className="rounded bg-orange-500/15 px-1.5 py-0.5 text-orange-300 ring-1 ring-orange-400/60"
        >
          kit: {activeKitId && activeKitName ? activeKitName : "escolha o preset"} ▾
        </button>
      )}
      {selCount > 0 && (
        <span className="text-neutral-200">
          {selCount} {selCount === 1 ? "selecionado" : "selecionados"}
        </span>
      )}
      <span
        className={clsx("ml-auto min-w-0 truncate", DEV ? "text-amber-200/80" : "text-neutral-500")}
      >
        {status ?? HINTS[tool]}
      </span>
      <AgentChip />
      <CatalogSyncChip />
      {open && <ScalePicker onClose={() => setScalePickerOpen(false)} />}
    </div>
  );
}
