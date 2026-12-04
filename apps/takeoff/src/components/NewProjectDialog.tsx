import { useEffect, useState } from "react";
import { newProject } from "../lib/files";
import { MOD } from "../lib/platform";
import { MAX_NOTE_TEXT } from "../lib/projectDocuments";
import { DISCIPLINE_SUGGESTIONS, UNTITLED } from "../lib/types";
import { isWebMode } from "../lib/webHost";
import { useStore } from "../store";
import { Dialog } from "./Dialog";
import { type ChosenFile, NewProjectFiles } from "./NewProjectFiles";
import { Button, Kbd } from "./ui";

/**
 * Starts a fresh project (an obra): name, client, site, the default discipline, and its files as
 * a folder: the plantas (any number of PDFs) it opens with, the job's other documents
 * (memorial, specification, equipment list) and a note for the AI agent to read.
 */
export function NewProjectDialog() {
  const open = useStore((s) => s.newProjectOpen);
  const setOpen = useStore((s) => s.setNewProjectOpen);
  const [name, setName] = useState("");
  const [client, setClient] = useState("");
  const [site, setSite] = useState("");
  const [system, setSystem] = useState("");
  const [paths, setPaths] = useState<string[]>([]);
  const [chosen, setChosen] = useState<ChosenFile[]>([]);
  const [note, setNote] = useState("");
  useEffect(() => {
    if (open) {
      setName("");
      setClient("");
      setSite("");
      setSystem("");
      setPaths([]);
      setChosen([]);
      setNote("");
    }
  }, [open]);
  if (!open) return null;

  const webMode = isWebMode();
  const drawingFiles = chosen.filter((c) => c.folder === "drawing").map((c) => c.file);
  const documentFiles = chosen.filter((c) => c.folder === "document").map((c) => c.file);

  const submit = async () => {
    const ok = await newProject(
      {
        name: name.trim() || site.trim() || UNTITLED,
        client: client.trim(),
        site: site.trim(),
        system: system.trim(),
      },
      paths,
      drawingFiles,
      {
        documents: documentFiles,
        notes: note.trim() ? [{ title: "", text: note }] : [],
      },
    );
    if (ok) setOpen(false);
  };

  const drawingCount = webMode ? drawingFiles.length : paths.length;

  const input = (
    value: string,
    set: (v: string) => void,
    placeholder: string,
    list?: string,
    autoFocus = false,
  ) => (
    <input
      autoFocus={autoFocus}
      list={list}
      value={value}
      onChange={(e) => set(e.target.value)}
      placeholder={placeholder}
      className="h-8 w-full rounded bg-neutral-800 px-2 text-sm text-neutral-100 ring-1 ring-neutral-700 outline-none focus:ring-orange-400"
    />
  );

  return (
    <Dialog
      title="Novo takeoff"
      onClose={() => setOpen(false)}
      onSubmit={() => void submit()}
      className="w-[30rem]"
    >
      <p className="mt-1 text-xs text-neutral-400">
        Um takeoff é uma obra: uma pasta com as plantas (PDF), os documentos e as notas que a IA lê,
        e as marcações, os locais e os itens de todas as disciplinas, que geram uma planilha com uma
        aba por disciplina.
      </p>
      <div className="mt-4 space-y-2 text-xs text-neutral-400">
        <div className="grid grid-cols-2 gap-2">
          {/* biome-ignore lint/a11y/noLabelWithoutControl: the input is rendered by the helper above */}
          <label className="block">
            <span className="mb-1 block">Obra</span>
            {input(site, setSite, "ex.: Gávea - Torre 01", undefined, true)}
          </label>
          {/* biome-ignore lint/a11y/noLabelWithoutControl: the input is rendered by the helper above */}
          <label className="block">
            <span className="mb-1 block">Cliente</span>
            {input(client, setClient, "ex.: S2A Empreendimentos")}
          </label>
        </div>
        {/* biome-ignore lint/a11y/noLabelWithoutControl: the input is rendered by the helper above */}
        <label className="block">
          <span className="mb-1 block">Nome do takeoff (opcional, usa a obra)</span>
          {input(name, setName, "ex.: Gávea - Pressurização e Exaustão")}
        </label>
        {/* biome-ignore lint/a11y/noLabelWithoutControl: the input is rendered by the helper above */}
        <label className="block">
          <span className="mb-1 block">Disciplina inicial (pode ter várias)</span>
          {input(system, setSystem, "ex.: Pressurização de Escadas", "new-project-systems")}
          <datalist id="new-project-systems">
            {DISCIPLINE_SUGGESTIONS.map((d) => (
              <option key={d} value={d} />
            ))}
          </datalist>
        </label>
        <NewProjectFiles
          webMode={webMode}
          chosen={chosen}
          setChosen={setChosen}
          paths={paths}
          setPaths={setPaths}
        />
        <label className="block">
          <span className="mb-1 block">Nota para a IA (opcional)</span>
          <textarea
            value={note}
            maxLength={MAX_NOTE_TEXT}
            rows={2}
            onChange={(e) => setNote(e.target.value)}
            placeholder="O que você sabe da obra e as plantas não dizem: ex. o cliente fornece as condensadoras"
            className="w-full resize-y rounded bg-neutral-800 px-2 py-1.5 text-sm text-neutral-100 ring-1 ring-neutral-700 outline-none placeholder:text-neutral-500 focus:ring-orange-400"
          />
        </label>
      </div>
      <div className="mt-4 flex items-center justify-end gap-2">
        <span className="mr-auto text-[12px] text-neutral-500">
          {drawingCount
            ? `${drawingCount} planta${drawingCount > 1 ? "s" : ""}; outras com `
            : "As plantas também podem vir depois, com "}
          <Kbd>{MOD}</Kbd>+<Kbd>O</Kbd>.
        </span>
        <Button onClick={() => setOpen(false)}>Cancelar</Button>
        <Button type="submit" variant="primary">
          Criar takeoff
        </Button>
      </div>
    </Dialog>
  );
}
