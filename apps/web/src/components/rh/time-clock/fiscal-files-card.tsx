import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { api } from "@rlpapp/backend/convex/_generated/api";
import {
  aejFileName,
  afdFileName,
  buildAej,
  buildAfd,
  encodeLatin1,
  mergeAejChunks,
  resolveRepIdentity,
  splitPeriod,
} from "@rlpapp/shared/rh/repFiles";
import { useConvex, useQuery } from "convex/react";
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

const AEJ_CHUNK_DAYS = 7;

function monthBounds(year: number, month: number): { from: string; to: string } {
  const mm = String(month).padStart(2, "0");
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { from: `${year}-${mm}-01`, to: `${year}-${mm}-${String(lastDay).padStart(2, "0")}` };
}

function downloadText(text: string, fileName: string) {
  downloadBlob(new Blob([encodeLatin1(text)], { type: "text/plain;charset=iso-8859-1" }), fileName);
}

/** AFD e AEJ do mês, montados no navegador a partir do que o backend lê. */
export function FiscalFilesCard({ year, month }: { year: number; month: number }) {
  const convex = useConvex();
  const stored = useQuery(api.timeClockFiles.getRepIdentity, {});
  const [busy, setBusy] = useState<Kind | null>(null);
  const canWrite = useCan("rh.ponto.write");
  const [missingCpf, setMissingCpf] = useState<MissingCpf[]>([]);
  const [editing, setEditing] = useState<MissingCpf | null>(null);

  const identity = stored === undefined ? null : resolveRepIdentity(stored);
  const { from, to } = monthBounds(year, month);

  async function generate(kind: Kind) {
    if (!identity?.employer || !identity.developer) return;
    if (kind === "aej" && identity.aejBlocking.length > 0) return;
    const { employer, developer } = identity;
    setBusy(kind);
    setMissingCpf([]);
    try {
      if (kind === "afd") {
        const records: string[] = [];
        let afterNsr = 0;
        let previousHash = "";
        for (;;) {
          const page = await convex.query(api.timeClockFiles.getAfdPage, {
            from,
            to,
            afterNsr,
            previousHash,
          });
          records.push(...page.records);
          if (page.missingCpf.length > 0) {
            setMissingCpf(page.missingCpf);
            return;
          }
          afterNsr = page.lastNsr;
          previousHash = page.lastHash;
          if (page.done) break;
        }
        const text = buildAfd({ employer, developer, from, to, generatedAt: Date.now(), punchRecords: records });
        downloadText(text, afdFileName(employer));
        toast.success(`AFD gerado com ${records.length} marcação(ões)`);
      } else {
        // Lido por semana, para o mês caber nos limites de uma leitura.
        const chunks = [];
        for (const part of splitPeriod(from, to, AEJ_CHUNK_DAYS)) {
          chunks.push(await convex.query(api.timeClockFiles.getAejData, part));
        }
        const data = mergeAejChunks(chunks);
        if (data.missingCpf.length > 0) {
          setMissingCpf(data.missingCpf);
          return;
        }
        const text = buildAej({
          employer,
          developer,
          from,
          to,
          generatedAt: Date.now(),
          schedules: data.schedules,
          people: data.people.map((person) => ({
            cpf: person.cpf ?? "",
            name: person.name,
            marks: person.marks,
          })),
        });
        downloadText(text, aejFileName(employer, from, to));
        toast.success(`AEJ gerado com ${data.people.length} pessoa(s)`);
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
          AFD (todas as marcações, com NSR e hash encadeado) e AEJ (marcações lidas como entrada e
          saída, horários incluídos e jornada contratual) do mês, no leiaute da Portaria 671.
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
              Faltam CPFs para gerar o arquivo. O AFD também depende de marcações anteriores ao mês.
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
        <PersonCpfDialog
          person={editing && { userId: editing.userId, name: editing.personName, cpf: null }}
          onClose={() => setEditing(null)}
          onSaved={(id) => setMissingCpf((people) => people.filter((person) => person.userId !== id))}
        />
        {identity && identity.blocking.length === 0 ? (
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
