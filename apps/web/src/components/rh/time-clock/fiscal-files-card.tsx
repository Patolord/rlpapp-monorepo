import { api } from "@rlpapp/backend/convex/_generated/api";
import {
  aejFileName,
  afdFileName,
  buildAej,
  buildAfd,
  encodeLatin1,
  resolveRepIdentity,
} from "@rlpapp/shared/rh/repFiles";
import { useConvex, useQuery } from "convex/react";
import { FileDown } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getErrorMessage } from "@/lib/errors";
import { downloadBlob } from "@/lib/project-documents";

type Kind = "afd" | "aej";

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
  const [missingCpf, setMissingCpf] = useState<string[]>([]);

  const identity = stored === undefined ? null : resolveRepIdentity(stored);
  const { from, to } = monthBounds(year, month);

  async function generate(kind: Kind) {
    if (!identity?.employer || !identity.developer) return;
    const { employer, developer } = identity;
    setBusy(kind);
    setMissingCpf([]);
    try {
      if (kind === "afd") {
        const records: string[] = [];
        const missing = new Map<string, string>();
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
          for (const person of page.missingCpf) missing.set(person.userId, person.personName);
          afterNsr = page.lastNsr;
          previousHash = page.lastHash;
          if (page.done) break;
        }
        if (missing.size > 0) {
          setMissingCpf([...missing.values()].sort((a, b) => a.localeCompare(b, "pt-BR")));
          return;
        }
        const text = buildAfd({ employer, developer, from, to, generatedAt: Date.now(), punchRecords: records });
        downloadText(text, afdFileName(employer));
        toast.success(`AFD gerado com ${records.length} marcação(ões)`);
      } else {
        const data = await convex.query(api.timeClockFiles.getAejData, { from, to });
        if (data.missingCpf.length > 0) {
          setMissingCpf(data.missingCpf.map((person) => person.personName));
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
          <Button size="sm" variant="outline" disabled={blocked || busy !== null} onClick={() => void generate("aej")}>
            <FileDown className="size-4" />
            {busy === "aej" ? "Gerando AEJ…" : "Baixar AEJ"}
          </Button>
        </div>
        {identity?.blocking.map((message) => (
          <p key={message} className="text-sm text-destructive">
            {message}
          </p>
        ))}
        {missingCpf.length > 0 ? (
          <p className="text-sm text-destructive">
            Falta o CPF de {missingCpf.join(", ")}. Informe em Configurar → Quem bate ponto e gere de
            novo.
          </p>
        ) : null}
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
