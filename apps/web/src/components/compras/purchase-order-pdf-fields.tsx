import { formatFileSize } from "@rlpapp/shared/formatters";
import { FileText, X } from "lucide-react";
import { useRef } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * O PDF da OC: um arquivo enviado para o app e/ou o link do PDF no
 * SharePoint. Usado no formulário da OC e no anexo pelo detalhe.
 */
export function PurchaseOrderPdfFields({
  idPrefix,
  file,
  onFileChange,
  sharePointUrl,
  onSharePointUrlChange,
  hasStoredPdf = false,
}: {
  idPrefix: string;
  file: File | null;
  onFileChange: (file: File | null) => void;
  sharePointUrl: string;
  onSharePointUrlChange: (value: string) => void;
  /** A OC já tem um PDF enviado: o novo arquivo o substitui. */
  hasStoredPdf?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-pdf-file`}>Arquivo PDF</Label>
        <input
          ref={inputRef}
          id={`${idPrefix}-pdf-file`}
          type="file"
          accept="application/pdf,.pdf"
          className="sr-only"
          onChange={(event) => onFileChange(event.target.files?.[0] ?? null)}
        />
        {file ? (
          <div className="flex h-9 items-center gap-2 rounded-md border px-2 text-sm">
            <FileText className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">{file.name}</span>
            <span className="shrink-0 text-xs text-muted-foreground">
              {formatFileSize(file.size)}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="Tirar o arquivo"
              onClick={() => {
                onFileChange(null);
                if (inputRef.current) inputRef.current.value = "";
              }}
            >
              <X />
            </Button>
          </div>
        ) : (
          <Button
            type="button"
            variant="outline"
            className="w-full justify-start"
            onClick={() => inputRef.current?.click()}
          >
            <FileText />
            {hasStoredPdf ? "Substituir o PDF enviado" : "Escolher PDF"}
          </Button>
        )}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-pdf-link`}>Link no SharePoint</Label>
        <Input
          id={`${idPrefix}-pdf-link`}
          type="url"
          inputMode="url"
          placeholder="https://….sharepoint.com/…"
          value={sharePointUrl}
          onChange={(event) => onSharePointUrlChange(event.target.value)}
        />
      </div>
    </div>
  );
}
