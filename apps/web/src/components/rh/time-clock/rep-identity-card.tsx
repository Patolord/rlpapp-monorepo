import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { formatTaxId } from "@rlpapp/shared/formatters";
import { isValidCpf, onlyDigits, type StoredRepIdentity } from "@rlpapp/shared/rh/repFiles";
import { useMutation, useQuery } from "convex/react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import { getErrorMessage } from "@/lib/errors";

type Draft = Record<keyof StoredRepIdentity, string>;

const FIELDS: Array<{
  key: keyof StoredRepIdentity;
  label: string;
  placeholder?: string;
  hint?: string;
}> = [
  { key: "employerDocument", label: "CNPJ do empregador", placeholder: "00.000.000/0000-00" },
  { key: "employerName", label: "Razão social" },
  {
    key: "cnoOrCaepf",
    label: "CNO ou CAEPF",
    hint: "Só se existir (CNO tem 12 dígitos, CAEPF tem 14).",
  },
  {
    key: "serviceLocation",
    label: "Local da prestação do serviço",
    placeholder: "Endereço do estabelecimento",
    hint: "Vai no AFD e no comprovante de quem marca fora das obras (até 100 caracteres).",
  },
  {
    key: "inpiNumber",
    label: "Registro do programa no INPI",
    hint: "Sem ele os arquivos saem, mas não valem como oficiais.",
  },
  {
    key: "developerDocument",
    label: "CNPJ do desenvolvedor do programa",
    hint: "Em branco: o próprio empregador.",
  },
  { key: "developerName", label: "Nome do desenvolvedor", hint: "Em branco: a razão social." },
  { key: "developerEmail", label: "E-mail do desenvolvedor", hint: "Obrigatório no AEJ." },
];

function toDraft(identity: StoredRepIdentity): Draft {
  return {
    employerDocument: formatTaxId(identity.employerDocument) ?? "",
    employerName: identity.employerName ?? "",
    cnoOrCaepf: identity.cnoOrCaepf ?? "",
    serviceLocation: identity.serviceLocation ?? "",
    inpiNumber: identity.inpiNumber ?? "",
    developerDocument: formatTaxId(identity.developerDocument) ?? "",
    developerName: identity.developerName ?? "",
    developerEmail: identity.developerEmail ?? "",
  };
}

/** Empregador, INPI e desenvolvedor que vão no AFD e no AEJ. */
export function RepIdentityCard({ canWrite }: { canWrite: boolean }) {
  const identity = useQuery(api.timeClockFiles.getRepIdentity, {});
  const save = useMutation(api.timeClockFiles.saveRepIdentity);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);

  // Valores gravados de onde o formulário partiu, para saber o que a pessoa mudou.
  const base = useRef<Draft | null>(null);
  // Depois de salvar, o formulário volta inteiro com o gravado (formatado).
  const reloadAll = useRef(false);

  // A cada mudança gravada (por outra pessoa também), os campos não editados
  // acompanham o gravado e os editados ficam como estão.
  const identityKey = identity ? JSON.stringify(identity) : null;
  useEffect(() => {
    if (!identity) return;
    const next = toDraft(identity);
    const from = base.current;
    const all = reloadAll.current;
    setDraft((current) => {
      if (!current || !from || all) return next;
      const merged = { ...next };
      for (const { key } of FIELDS) if (current[key] !== from[key]) merged[key] = current[key];
      return merged;
    });
    base.current = next;
    reloadAll.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só quando o gravado muda
  }, [identityKey]);

  const saved = identity ? toDraft(identity) : null;
  const dirty =
    draft !== null && saved !== null && FIELDS.some(({ key }) => draft[key].trim() !== saved[key]);

  async function submit() {
    if (!draft) return;
    setSaving(true);
    try {
      const value = (key: keyof StoredRepIdentity) => draft[key].trim() || null;
      reloadAll.current = true;
      await save({
        employerDocument: value("employerDocument"),
        employerName: value("employerName"),
        cnoOrCaepf: value("cnoOrCaepf"),
        serviceLocation: value("serviceLocation"),
        inpiNumber: value("inpiNumber"),
        developerDocument: value("developerDocument"),
        developerName: value("developerName"),
        developerEmail: value("developerEmail"),
      });
      toast.success("Identificação dos arquivos fiscais salva");
    } catch (error) {
      reloadAll.current = false;
      toast.error(getErrorMessage(error, "Erro ao salvar"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Arquivos fiscais (AFD e AEJ)</CardTitle>
        <p className="text-sm text-muted-foreground">
          Identificação que vai nos arquivos que a fiscalização e a Justiça pedem (Ponto → Mensal)
          e no comprovante de cada marcação. Cada mudança do empregador fica registrada no REP. O
          CPF de cada pessoa é informado em "Quem bate ponto".
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        {draft === null ? (
          <p className="text-muted-foreground">Carregando...</p>
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              {FIELDS.map((field) => (
                <div key={field.key} className="space-y-1.5">
                  <Label htmlFor={`rep-${field.key}`}>{field.label}</Label>
                  <Input
                    id={`rep-${field.key}`}
                    disabled={!canWrite || saving}
                    placeholder={field.placeholder}
                    value={draft[field.key]}
                    onChange={(event) => setDraft({ ...draft, [field.key]: event.target.value })}
                  />
                  {field.hint ? (
                    <p className="text-xs text-muted-foreground">{field.hint}</p>
                  ) : null}
                </div>
              ))}
            </div>
            <Button size="sm" disabled={!canWrite || !dirty || saving} onClick={() => void submit()}>
              Salvar
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}

/** CPF de quem bate ponto (vai no AFD e no AEJ). */
export function PersonCpfDialog({
  person,
  onClose,
  onSaved,
}: {
  onSaved?: (userId: Id<"users">) => void;
  person: { userId: Id<"users">; name: string; cpf: string | null } | null;
  onClose: () => void;
}) {
  const setCpf = useMutation(api.timeClockFiles.setPersonCpf);
  const [value, setValue] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setValue(formatTaxId(person?.cpf) ?? "");
  }, [person?.userId, person?.cpf]);

  const digits = onlyDigits(value);
  const valid = digits === "" || isValidCpf(digits);

  async function save(cpf: string | null) {
    if (!person) return;
    setSaving(true);
    try {
      await setCpf({ userId: person.userId, cpf, expectedCpf: person.cpf });
      onSaved?.(person.userId);
      toast.success(cpf ? `CPF de ${person.name} salvo` : `CPF de ${person.name} removido`);
      onClose();
    } catch (error) {
      toast.error(getErrorMessage(error, "Erro ao salvar"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={person !== null} onOpenChange={(open) => (!open && !saving ? onClose() : undefined)}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>CPF de {person?.name}</DialogTitle>
          <DialogDescription>
            O CPF vai em cada marcação a partir de agora (no AFD e no comprovante); as já gravadas
            ficam como estão. No AEJ, vale também para os registros ainda sem CPF. Quem bate ponto
            não fica sem CPF: só troca.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="person-cpf">CPF</Label>
          <Input
            id="person-cpf"
            inputMode="numeric"
            placeholder="000.000.000-00"
            disabled={saving}
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
          {!valid ? <p className="text-xs text-destructive">CPF inválido.</p> : null}
        </div>
        <DialogFooter>
          {person?.cpf ? (
            <Button variant="outline" disabled={saving} onClick={() => void save(null)}>
              Remover
            </Button>
          ) : null}
          <Button
            disabled={!valid || digits === "" || digits === person?.cpf || saving}
            onClick={() => void save(digits)}
          >
            Salvar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
