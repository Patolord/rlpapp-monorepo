import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { api } from "@rlpapp/backend/convex/_generated/api";
import { resolveRepIdentity } from "@rlpapp/shared/rh/repFiles";
import { useAction, useQuery } from "convex/react";
import { FileDown } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useCan } from "@/hooks/use-can";
import { getErrorMessage } from "@/lib/errors";
import { downloadBlob } from "@/lib/project-documents";

import { PersonCpfDialog } from "./rep-identity-card";

type MissingCpf = { userId: Id<"users">; personName: string };
type Kind = "afd" | "aej";
type SignedFile = {
  fileName: string;
  chunks: ArrayBuffer[];
  signature: ArrayBuffer | null;
  signatureFileName: string;
  warning: string | null;
};

function monthBounds(year: number, month: number): { from: string; to: string } {
  const mm = String(month).padStart(2, "0");
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { from: `${year}-${mm}-01`, to: `${year}-${mm}-${String(lastDay).padStart(2, "0")}` };
}

/**
 * Grava o arquivo como o servidor montou (os bytes que o .p7s assina) e, ao
 * lado, a assinatura destacada; sem certificado, só o arquivo.
 */
function downloadSignedFile(file: SignedFile) {
  downloadBlob(new Blob(file.chunks, { type: "text/plain;charset=iso-8859-1" }), file.fileName);
  if (file.signature) {
    downloadBlob(new Blob([file.signature], { type: "application/pkcs7-signature" }), file.signatureFileName);
  }
}

/**
 * AFD e AEJ do mês, montados e assinados no servidor (`timeClockSigning`):
 * o navegador baixa o arquivo e o .p7s destacado dos mesmos bytes.
 */
export function FiscalFilesCard({ year, month }: { year: number; month: number }) {
  const buildAfdFile = useAction(api.timeClockSigning.afdFile);
  const buildAejFile = useAction(api.timeClockSigning.aejFile);
  const stored = useQuery(api.timeClockFiles.getRepIdentity, {});
  const [busy, setBusy] = useState<Kind | null>(null);
  const canWrite = useCan("rh.ponto.write");
  const [missingCpf, setMissingCpf] = useState<MissingCpf[]>([]);
  // AFD gerado com marcações sem CPF (zeros no arquivo): só aviso.
  const [afdWithoutCpf, setAfdWithoutCpf] = useState<MissingCpf[]>([]);
  const [editing, setEditing] = useState<MissingCpf | null>(null);
  // Arquivo entregue sem assinatura (certificado ausente, vencido ou ilegível).
  const [unsignedWarning, setUnsignedWarning] = useState<string | null>(null);

  const identity = stored === undefined ? null : resolveRepIdentity(stored);
  const { from, to } = monthBounds(year, month);

  async function generate(kind: Kind) {
    if (!identity?.employer || !identity.developer) return;
    if (kind === "aej" && identity.aejBlocking.length > 0) return;
    setBusy(kind);
    setMissingCpf([]);
    setAfdWithoutCpf([]);
    setUnsignedWarning(null);
    try {
      if (kind === "afd") {
        const file = await buildAfdFile({ from, to });
        downloadSignedFile(file);
        setAfdWithoutCpf(file.withoutCpf);
        setUnsignedWarning(file.warning);
        toast.success(
          `AFD gerado com ${file.recordCount} registro(s)${file.signed ? " e a assinatura (.p7s)" : ""}`
        );
      } else {
        const result = await buildAejFile({ from, to });
        if (result.status === "missingCpf") {
          setMissingCpf(result.missingCpf);
          return;
        }
        downloadSignedFile(result);
        setUnsignedWarning(result.warning);
        toast.success(
          `AEJ gerado com ${result.peopleCount} pessoa(s)${result.signed ? " e a assinatura (.p7s)" : ""}`
        );
      }
    } catch (error) {
      toast.error(getErrorMessage(error, "Erro ao gerar o arquivo"));
    } finally {
      setBusy(null);
    }
  }

  const blocked = !identity || identity.blocking.length > 0;
  const aejBlocked = blocked || identity.aejBlocking.length > 0;

  return (
    <Card>
      <CardHeader className="gap-2">
        <CardTitle className="text-base">Arquivos fiscais</CardTitle>
        <p className="text-sm text-muted-foreground">
          AFD (marcações e eventos do REP, com NSR e o hash de cada marcação) e AEJ (marcações lidas
          como entrada e saída, horários incluídos e jornada contratual) do mês, no leiaute da
          Portaria 671. Cada arquivo vem com a assinatura destacada (.p7s) do desenvolvedor.
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={blocked || busy !== null} onClick={() => void generate("afd")}>
            <FileDown className="size-4" />
            {busy === "afd" ? "Gerando AFD…" : "Baixar AFD"}
          </Button>
          <Button size="sm" variant="outline" disabled={aejBlocked || busy !== null} onClick={() => void generate("aej")}>
            <FileDown className="size-4" />
            {busy === "aej" ? "Gerando AEJ…" : "Baixar AEJ"}
          </Button>
        </div>
        {[...(identity?.blocking ?? []), ...(identity?.aejBlocking ?? [])].map((message) => (
          <p key={message} className="text-sm text-destructive">
            {message}
          </p>
        ))}
        {missingCpf.length > 0 ? (
          <div className="space-y-1 text-sm">
            <p className="text-destructive">
              Faltam CPFs para gerar o arquivo.
              {canWrite ? " Informe os CPFs e gere de novo." : " Peça ao RH para preencher os CPFs."}
            </p>
            <ul>
              {missingCpf.map((person) => (
                <li key={person.userId} className="flex items-center gap-2">
                  {person.personName}
                  {canWrite ? (
                    <Button variant="outline" size="xs" onClick={() => setEditing(person)}>
                      Informar CPF
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {unsignedWarning ? (
          <p className="text-sm text-amber-700 dark:text-amber-400">{unsignedWarning}</p>
        ) : null}
        {afdWithoutCpf.length > 0 ? (
          <p className="text-sm text-amber-700 dark:text-amber-400">
            Marcações gravadas sem CPF saíram com zeros no AFD (o registro não muda depois):{" "}
            {afdWithoutCpf.map((person) => person.personName).join(", ")}.
          </p>
        ) : null}
        <PersonCpfDialog
          person={editing && { userId: editing.userId, name: editing.personName, cpf: null }}
          onClose={() => setEditing(null)}
          onSaved={(id) => setMissingCpf((people) => people.filter((person) => person.userId !== id))}
        />
        {identity && identity.blocking.length === 0 && identity.unofficial.length > 0 ? (
          <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
            {identity.unofficial.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        ) : null}
      </CardContent>
    </Card>
  );
}
