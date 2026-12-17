import { api } from "@rlpapp/backend/convex/_generated/api";
import { formatTaxId } from "@rlpapp/shared/formatters";
import {
  SIGNING_CERTIFICATE_STATE_LABELS,
  signingCertificateNotes,
  type SigningCertificateState,
  type SigningCertificateStatus,
} from "@rlpapp/shared/rh/repSignature";
import { useAction } from "convex/react";
import { RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getErrorMessage } from "@/lib/errors";

const STATE_VARIANT: Record<SigningCertificateState, NonNullable<BadgeProps["variant"]>> = {
  missing: "warning",
  invalid: "danger",
  not_yet_valid: "warning",
  expired: "danger",
  expiring: "warning",
  valid: "success",
};

function formatDate(ms: number | null): string {
  return ms === null ? "—" : new Date(ms).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
}

/**
 * Certificado ICP-Brasil (e-CNPJ A1) da desenvolvedora que assina o
 * comprovante, o AFD e o AEJ. Lido no servidor (`timeClockSigning.certificateStatus`):
 * só titular, CNPJ, emissor e validade chegam aqui, nunca a chave.
 */
export function SigningCertificateCard() {
  const readStatus = useAction(api.timeClockSigning.certificateStatus);
  const [status, setStatus] = useState<SigningCertificateStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchStatus = useCallback(
    () =>
      readStatus({}).then(
        (next) => ({ status: next, error: null }),
        (caught: unknown) => ({ status: null, error: getErrorMessage(caught, "Não foi possível ler o certificado") })
      ),
    [readStatus]
  );

  useEffect(() => {
    let active = true;
    void fetchStatus().then((result) => {
      if (!active) return;
      setStatus(result.status);
      setError(result.error);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [fetchStatus]);

  async function load() {
    setLoading(true);
    const result = await fetchStatus();
    setStatus(result.status);
    setError(result.error);
    setLoading(false);
  }

  const notes = status ? signingCertificateNotes(status) : [];
  const described = status && status.state !== "missing" && status.state !== "invalid";

  return (
    <Card>
      <CardHeader className="gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">Certificado de assinatura</CardTitle>
          <div className="flex items-center gap-2">
            {status ? (
              <Badge variant={STATE_VARIANT[status.state]}>{SIGNING_CERTIFICATE_STATE_LABELS[status.state]}</Badge>
            ) : null}
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="Ler o certificado de novo"
              disabled={loading}
              onClick={() => void load()}
            >
              <RefreshCw />
            </Button>
          </div>
        </div>
        <p className="text-sm text-muted-foreground">
          O certificado ICP-Brasil (e-CNPJ A1) da desenvolvedora do REP-P assina o comprovante em PDF
          (PAdES), o AFD e o AEJ (arquivo .p7s ao lado) e o espelho de ponto (Portaria 671, arts. 86 a
          88). Ele fica nas variáveis do servidor; sem ele os arquivos saem sem assinatura.
        </p>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {loading && !status ? <p className="text-muted-foreground">Lendo o certificado…</p> : null}
        {error ? <p className="text-destructive">{error}</p> : null}
        {described ? (
          <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-[auto_1fr]">
            <dt className="text-muted-foreground">Titular</dt>
            <dd>{status.holderName ?? "—"}</dd>
            <dt className="text-muted-foreground">CNPJ</dt>
            <dd>{formatTaxId(status.holderDocument) ?? "não consta no certificado"}</dd>
            <dt className="text-muted-foreground">Emitido por</dt>
            <dd>{status.issuerName ?? "—"}</dd>
            <dt className="text-muted-foreground">Validade</dt>
            <dd>
              {formatDate(status.notBefore)} a {formatDate(status.notAfter)}
              {status.daysLeft !== null && status.daysLeft >= 0 ? ` (${status.daysLeft} dia(s) restantes)` : ""}
            </dd>
          </dl>
        ) : null}
        {notes.length > 0 ? (
          <ul className="list-disc space-y-1 pl-5 text-amber-700 dark:text-amber-400">
            {notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        ) : null}
      </CardContent>
    </Card>
  );
}
