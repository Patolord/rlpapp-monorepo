import { useState } from "react";
import { useMutation } from "convex/react";
import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PhotoPicker } from "@/components/engenharia/photo-picker";
import { EquipmentStatusSelect } from "@/components/engenharia/equipment-status-select";
import { MaintenanceLogTypeSelect } from "@/components/engenharia/maintenance-log-type-select";
import type { MaintenanceLogType } from "@rlpapp/shared/engenharia/equipment";
import { compressPhotos } from "@/lib/compress-photo";
import { uploadPhotos } from "@/lib/upload-photos";
import { useOnline } from "@/hooks/use-online";
import { addPendingRecord, newPendingId } from "@/lib/offline-queue";
import type { EquipmentStatus } from "@rlpapp/shared/engenharia/equipment";
import { cn } from "@/lib/utils";
import { Loader2, Plus, CloudOff, User } from "lucide-react";

export const OBSERVATION_TAGS = [
  "Posicionada",
  "Instalada",
  "Em manutenção",
  "Esperando Material",
  "Sem Energia",
  "Sem Frente de Trabalho",
  "Aguardando Startup",
] as const;

const TEST_OPTIONS = [
  { key: "vacuum", label: "Vácuo conforme" },
  { key: "pressure", label: "Pressão conforme" },
  { key: "communication", label: "Comunicação conforme" },
  { key: "gas", label: "Carga de gás conforme" },
] as const;

type TestKey = (typeof TEST_OPTIONS)[number]["key"];

interface MaintenanceFormProps {
  equipmentId?: Id<"equipment">;
  qrToken: string;
  technicianName?: string;
  onQueued?: () => void;
}

export function MaintenanceForm({
  equipmentId,
  qrToken,
  technicianName,
  onQueued,
}: MaintenanceFormProps) {
  const createLog = useMutation(api.maintenanceLogs.create);
  const generateUploadUrl = useMutation(api.maintenanceLogs.generateUploadUrl);
  const registerThumb = useMutation(api.photoThumbs.register);
  const online = useOnline();

  const [open, setOpen] = useState(false);
  const [type, setType] = useState<MaintenanceLogType | null>(null);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [notes, setNotes] = useState("");
  const [status, setStatus] = useState<EquipmentStatus | null>(null);
  const [tests, setTests] = useState<Record<TestKey, boolean>>({
    vacuum: false,
    pressure: false,
    communication: false,
    gas: false,
  });
  const [photos, setPhotos] = useState<File[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canSubmit = photos.length > 0 && type !== null && status !== null;

  function toggleTag(tag: string) {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  }

  function resetForm() {
    setType(null);
    setSelectedTags([]);
    setNotes("");
    setStatus(null);
    setTests({ vacuum: false, pressure: false, communication: false, gas: false });
    setPhotos([]);
    setError(null);
  }

  async function queueOffline() {
    await addPendingRecord({
      id: newPendingId(),
      kind: "log",
      qrToken,
      logType: type!,
      status: status!,
      tags: selectedTags,
      notes: notes.trim() || undefined,
      tests,
      photos: await compressPhotos(photos),
      createdAt: Date.now(),
    });
    resetForm();
    setOpen(false);
    onQueued?.();
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;

    setSubmitting(true);
    setError(null);
    try {
      if (!online || !equipmentId) {
        await queueOffline();
        return;
      }

      const photoIds = await uploadPhotos(generateUploadUrl, photos, registerThumb);
      await createLog({
        equipmentId,
        type: type!,
        notes: notes.trim() || undefined,
        tags: selectedTags.length > 0 ? selectedTags : undefined,
        status: status!,
        tests,
        photoIds,
      });
      resetForm();
      setOpen(false);
    } catch (err) {
      console.error("Failed to create maintenance log:", err);
      if (!navigator.onLine) {
        await queueOffline();
      } else {
        setError("Não foi possível salvar. Tente novamente.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (!open) {
    return (
      <Button
        onClick={() => setOpen(true)}
        className="w-full"
        size="xl"
      >
        <Plus className="size-5" />
        Registrar Instalação ou Manutenção
      </Button>
    );
  }

  return (
    <Card className="border-primary/20">
      <CardHeader>
        <CardTitle className="flex items-center justify-between">
          {type === "installation" ? "Nova Instalação" : type === "maintenance" ? "Nova Manutenção" : "Novo Registro"}
          {!online && (
            <span className="flex items-center gap-1.5 text-sm font-normal text-amber-600">
              <CloudOff className="h-4 w-4" />
              Sem internet
            </span>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-5">
          {technicianName && (
            <div className="flex items-center gap-2 rounded-md border bg-muted/40 px-4 py-3">
              <User className="h-4 w-4 text-muted-foreground" />
              <span className="text-base">
                Responsável: <strong>{technicianName}</strong>
              </span>
            </div>
          )}

          <div className="space-y-2">
            <Label className="text-base">Fotos *</Label>
            <p className="text-sm text-muted-foreground">
              Pelo menos uma foto é obrigatória.
            </p>
            <PhotoPicker files={photos} onFilesChange={setPhotos} />
          </div>

          <div className="space-y-2">
            <Label className="text-base">Tipo de Registro *</Label>
            <MaintenanceLogTypeSelect
              value={type}
              onValueChange={setType}
              triggerClassName="h-14 text-lg"
            />
          </div>

          <div className="space-y-2">
            <Label className="text-base">Situação do equipamento</Label>
            <EquipmentStatusSelect
              value={status}
              onValueChange={(v) => {
                setStatus(v);
                if (v === "operational") setSelectedTags([]);
              }}
              triggerClassName="h-14 text-lg"
            />
          </div>

          {status !== null && status !== "operational" && (
            <div className="space-y-2">
              <Label className="text-base">Situação</Label>
              <div className="flex flex-wrap gap-2">
                {OBSERVATION_TAGS.map((tag) => {
                  const selected = selectedTags.includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => toggleTag(tag)}
                      className={cn(
                        "rounded-full border px-4 py-2.5 text-base transition-colors",
                        selected
                          ? "border-primary bg-primary text-primary-foreground"
                          : "bg-background hover:bg-accent"
                      )}
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="space-y-3">
            <Label className="text-base">Testes Realizados</Label>
            <div className="space-y-2.5">
              {TEST_OPTIONS.map(({ key, label }) => (
                <div key={key} className="flex items-center gap-3">
                  <Checkbox
                    id={`test-${key}`}
                    checked={tests[key]}
                    onCheckedChange={(v) =>
                      setTests((prev) => ({ ...prev, [key]: v === true }))
                    }
                  />
                  <Label
                    htmlFor={`test-${key}`}
                    className="text-base font-normal"
                  >
                    {label}
                  </Label>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="maintenance-notes" className="text-base">
              Observações adicionais
            </Label>
            <Textarea
              id="maintenance-notes"
              placeholder="Ex: detalhe do serviço realizado (opcional)"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="min-h-[90px] text-lg placeholder:text-muted-foreground/50"
            />
          </div>

          {error && <p className="text-sm text-destructive">{error}</p>}

          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                resetForm();
                setOpen(false);
              }}
              size="xl"
              className="flex-1"
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              disabled={submitting || !canSubmit}
              size="xl"
              className="flex-1"
            >
              {submitting ? (
                <Loader2 className="animate-spin" />
              ) : null}
              {submitting
                ? "Salvando..."
                : online
                  ? "Salvar"
                  : "Salvar no aparelho"}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
