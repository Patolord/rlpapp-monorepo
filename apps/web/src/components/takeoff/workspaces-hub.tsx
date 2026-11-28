import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery } from "convex/react";
import {
  Archive,
  ArchiveRestore,
  Compass,
  ExternalLink,
  FileText,
  FolderUp,
  Layers,
  Loader2,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";

const DATE_FORMATTER = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function formatUpdatedAt(ts: number): string {
  return DATE_FORMATTER.format(new Date(ts));
}

export function TakeoffWorkspacesHub() {
  const navigate = useNavigate();
  const [includeArchived, setIncludeArchived] = useState(false);
  const [query, setQuery] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{
    id: Id<"takeoffWorkspaces">;
    name: string;
  } | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [site, setSite] = useState("");
  const [client, setClient] = useState("");
  const [name, setName] = useState("");
  const [system, setSystem] = useState("");

  const importInputRef = useRef<HTMLInputElement>(null);

  const currentUser = useQuery(api.users.getCurrentUser);
  const workspaces = useQuery(api.takeoffWorkspaces.list, { includeArchived });
  const createWorkspace = useMutation(api.takeoffWorkspaces.create);
  const generateUploadUrl = useMutation(api.takeoffWorkspaces.generateUploadUrl);
  const setArchived = useMutation(api.takeoffWorkspaces.setArchived);
  const removeWorkspace = useMutation(api.takeoffWorkspaces.remove);

  const filtered = useMemo(() => {
    if (!workspaces) return [];
    const term = query.trim().toLowerCase();
    if (!term) return workspaces;
    return workspaces.filter((ws) =>
      [ws.name, ws.site, ws.client, ws.system, ws.proposalNumber, ws.estimator, ws.updatedByName]
        .join(" ")
        .toLowerCase()
        .includes(term)
    );
  }, [workspaces, query]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    setCreating(true);
    try {
      const workspaceName = name.trim() || site.trim() || "Sem título";
      const created = await createWorkspace({
        name: workspaceName,
        client: client.trim(),
        site: site.trim(),
        proposalNumber: "",
        estimator: currentUser?.name ?? "",
        system: system.trim(),
        externalId: crypto.randomUUID(),
        drawingCount: 0,
        itemCount: 0,
      });
      setCreateOpen(false);
      setSite("");
      setClient("");
      setName("");
      setSystem("");
      await navigate({
        to: "/takeoff/app/$workspaceId",
        params: { workspaceId: created.id },
      });
    } catch (err) {
      toast.error(
        `Não foi possível criar o takeoff: ${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      setCreating(false);
    }
  };

  const handleImportFile = async (file: File) => {
    setImporting(true);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const drawings = Array.isArray(parsed.drawings) ? parsed.drawings : [];
      const items = Array.isArray(parsed.items) ? parsed.items : [];
      const projectName =
        (typeof parsed.name === "string" && parsed.name.trim()) ||
        file.name.replace(/\.takeoff\.json$/i, "").replace(/\.json$/i, "") ||
        "Sem título";
      const externalId =
        typeof parsed.id === "string" && parsed.id.trim() ? parsed.id.trim() : crypto.randomUUID();
      const normalized = { ...parsed, id: externalId, name: projectName };

      const uploadUrl = await generateUploadUrl({});
      const uploadRes = await fetch(uploadUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: new Blob([JSON.stringify(normalized)], { type: "application/json" }),
      });
      if (!uploadRes.ok) {
        throw new Error(`Falha no envio do arquivo (HTTP ${uploadRes.status})`);
      }
      const { storageId } = (await uploadRes.json()) as { storageId?: Id<"_storage"> };
      if (!storageId) {
        throw new Error("Resposta inválida do armazenamento");
      }

      const created = await createWorkspace({
        name: projectName,
        client: typeof parsed.client === "string" ? parsed.client : "",
        site: typeof parsed.site === "string" ? parsed.site : "",
        proposalNumber: typeof parsed.proposalNumber === "string" ? parsed.proposalNumber : "",
        estimator:
          typeof parsed.estimator === "string" ? parsed.estimator : (currentUser?.name ?? ""),
        system: typeof parsed.system === "string" ? parsed.system : "",
        externalId,
        drawingCount: drawings.length,
        itemCount: items.length,
        projectStorageId: storageId,
      });

      toast.success(`"${projectName}" importado para a nuvem.`);
      await navigate({
        to: "/takeoff/app/$workspaceId",
        params: { workspaceId: created.id },
      });
    } catch (err) {
      toast.error(
        `Não foi possível importar o arquivo: ${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      setImporting(false);
      if (importInputRef.current) importInputRef.current.value = "";
    }
  };

  const handleToggleArchive = async (
    id: Id<"takeoffWorkspaces">,
    archived: boolean,
    label: string
  ) => {
    try {
      await setArchived({ id, archived });
      toast.success(archived ? `"${label}" arquivado.` : `"${label}" restaurado.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao atualizar takeoff");
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await removeWorkspace({ id: deleteTarget.id });
      toast.success(`"${deleteTarget.name}" excluído.`);
      setDeleteTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao excluir takeoff");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
              Takeoff Web
            </h1>
            <Badge variant="secondary">Nuvem</Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            Levantamento de plantas PDF, medições, calculadoras, agente de IA e planilhas
            diretamente no navegador, com o mesmo catálogo e preços do ERP.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={importInputRef}
            type="file"
            accept=".takeoff.json,.json,application/json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleImportFile(file);
            }}
          />
          <Button
            variant="outline"
            disabled={importing}
            onClick={() => importInputRef.current?.click()}
          >
            {importing ? (
              <Loader2 className="mr-2 size-4 animate-spin" />
            ) : (
              <FolderUp className="mr-2 size-4" />
            )}
            Importar .takeoff.json
          </Button>
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="mr-2 size-4" />
            Novo takeoff
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-[16rem] flex-1 max-w-md">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar por obra, cliente, disciplina ou nome…"
            className="pl-9"
          />
        </div>
        <label className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground">
          <input
            type="checkbox"
            checked={includeArchived}
            onChange={(e) => setIncludeArchived(e.target.checked)}
            className="size-4 rounded border-slate-300"
          />
          Mostrar arquivados
        </label>
      </div>

      {workspaces === undefined ? (
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, idx) => (
            <Skeleton key={idx} className="h-36 rounded-xl" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-14 text-center">
            <div className="mb-3 flex size-12 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Compass className="size-6" />
            </div>
            <h2 className="text-base font-semibold text-slate-900">
              {query.trim()
                ? "Nenhum takeoff encontrado para esta busca"
                : "Nenhum takeoff na nuvem ainda"}
            </h2>
            <p className="mt-1 max-w-md text-sm text-muted-foreground">
              {query.trim()
                ? "Tente limpar o filtro ou ativar a opção de arquivados."
                : "Crie um novo levantamento para enviar plantas PDF e medir no navegador, ou importe um arquivo .takeoff.json criado no app desktop."}
            </p>
            {!query.trim() && (
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                <Button onClick={() => setCreateOpen(true)}>
                  <Plus className="mr-2 size-4" />
                  Criar primeiro takeoff
                </Button>
                <Button
                  variant="outline"
                  disabled={importing}
                  onClick={() => importInputRef.current?.click()}
                >
                  <FolderUp className="mr-2 size-4" />
                  Importar .takeoff.json
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {filtered.map((ws) => (
            <Card
              key={ws.id}
              className="group flex flex-col justify-between transition-shadow hover:shadow-md"
            >
              <CardContent className="flex flex-1 flex-col gap-3 p-5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <Link
                      to="/takeoff/app/$workspaceId"
                      params={{ workspaceId: ws.id }}
                      className="block truncate text-base font-semibold text-slate-900 hover:text-primary"
                    >
                      {ws.name}
                    </Link>
                    {(ws.site || ws.client) && (
                      <p className="mt-0.5 truncate text-xs text-muted-foreground">
                        {[ws.site, ws.client].filter(Boolean).join(" · ")}
                      </p>
                    )}
                  </div>
                  {ws.archivedAt && <Badge variant="outline">Arquivado</Badge>}
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                  {ws.system && <Badge variant="secondary">{ws.system}</Badge>}
                  <span className="inline-flex items-center gap-1">
                    <FileText className="size-3.5 text-slate-400" />
                    {ws.drawingCount} {ws.drawingCount === 1 ? "planta" : "plantas"}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Layers className="size-3.5 text-slate-400" />
                    {ws.itemCount} {ws.itemCount === 1 ? "item" : "itens"}
                  </span>
                </div>

                <div className="mt-auto flex items-center justify-between gap-2 border-t pt-3 text-xs text-muted-foreground">
                  <span className="truncate" title={`Atualizado por ${ws.updatedByName}`}>
                    {formatUpdatedAt(ws.updatedAt)} · {ws.updatedByName.split(" ")[0]}
                  </span>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7"
                      title={ws.archivedAt ? "Restaurar takeoff" : "Arquivar takeoff"}
                      onClick={() =>
                        void handleToggleArchive(ws.id, !ws.archivedAt, ws.name)
                      }
                    >
                      {ws.archivedAt ? (
                        <ArchiveRestore className="size-3.5" />
                      ) : (
                        <Archive className="size-3.5" />
                      )}
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7 text-destructive hover:text-destructive"
                      title="Excluir takeoff"
                      onClick={() => setDeleteTarget({ id: ws.id, name: ws.name })}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                    <Button
                      size="sm"
                      className="h-7 px-2.5 text-xs"
                      render={
                        <Link
                          to="/takeoff/app/$workspaceId"
                          params={{ workspaceId: ws.id }}
                        />
                      }
                    >
                      Abrir
                      <ExternalLink className="ml-1 size-3" />
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Novo takeoff na nuvem</DialogTitle>
            <DialogDescription>
              Informe os dados iniciais da obra. Você poderá enviar as plantas PDF e usar as
              calculadoras logo em seguida.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleCreate(e)} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="takeoff-site">Obra</Label>
              <Input
                id="takeoff-site"
                autoFocus
                value={site}
                onChange={(e) => setSite(e.target.value)}
                placeholder="ex.: Gávea - Torre 01"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="takeoff-client">Cliente</Label>
              <Input
                id="takeoff-client"
                value={client}
                onChange={(e) => setClient(e.target.value)}
                placeholder="ex.: S2A Empreendimentos"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="takeoff-name">Nome do takeoff (opcional, usa a obra)</Label>
              <Input
                id="takeoff-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="ex.: Gávea - Pressurização e Exaustão"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="takeoff-system">Disciplina inicial</Label>
              <Input
                id="takeoff-system"
                value={system}
                onChange={(e) => setSystem(e.target.value)}
                placeholder="ex.: Pressurização de Escadas, VRF, Exaustão…"
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreateOpen(false)}
                disabled={creating}
              >
                Cancelar
              </Button>
              <Button type="submit" disabled={creating}>
                {creating && <Loader2 className="mr-2 size-4 animate-spin" />}
                Criar e abrir
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Excluir takeoff da nuvem?</DialogTitle>
            <DialogDescription>
              O levantamento &ldquo;{deleteTarget?.name}&rdquo; e as plantas PDF enviadas a ele
              serão removidos permanentemente. Orçamentos já enviados ao Compras não são
              apagados.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setDeleteTarget(null)}
              disabled={deleting}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => void handleConfirmDelete()}
              disabled={deleting}
            >
              {deleting && <Loader2 className="mr-2 size-4 animate-spin" />}
              Excluir
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
