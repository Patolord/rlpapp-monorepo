import type { ReactElement } from "react";
import { toast } from "sonner";

export type RenderMarkup = (element: ReactElement) => string;

/**
 * Abre a janela de impressão já no clique (depois de um `await` o navegador a
 * bloquearia como pop-up) e só então baixa o `react-dom/server`, que nenhuma
 * tela usa antes de imprimir. Devolve false se o navegador bloqueou a janela.
 */
export function openPrintWindow(buildDocument: (render: RenderMarkup) => string): boolean {
  const printWindow = window.open("", "_blank");
  if (!printWindow) return false;

  import("react-dom/server")
    .then(({ renderToStaticMarkup }) => {
      if (printWindow.closed) return;
      printWindow.document.open();
      printWindow.document.write(buildDocument(renderToStaticMarkup));
      printWindow.document.close();
    })
    .catch((error: unknown) => {
      console.error("[openPrintWindow]", error);
      printWindow.close();
      toast.error("Não foi possível preparar a impressão. Recarregue a página e tente de novo.");
    });
  return true;
}
