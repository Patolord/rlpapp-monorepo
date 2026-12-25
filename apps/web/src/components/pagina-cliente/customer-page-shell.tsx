import type { ReactNode } from "react";

import { WhatsAppContactButton } from "@/components/whatsapp-contact-button";

/** Moldura das páginas que o cliente abre pelo link, sem login. */
export function CustomerPageShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-background print:bg-white">
      <header className="border-b bg-card print:hidden">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <img src="/logo.jpg" alt="" className="size-9 rounded-lg object-cover" />
            <p className="text-sm font-semibold">RLP Engenharia</p>
          </div>
          <WhatsAppContactButton className="shrink-0 text-sm" />
        </div>
      </header>
      <main className="mx-auto w-full max-w-4xl flex-1 space-y-6 px-4 py-6 print:max-w-none print:p-0">
        {children}
      </main>
    </div>
  );
}

/** O link não abre: desativado, vencido ou errado. Não diz qual, para não confirmar nada. */
export function CustomerPageClosed() {
  return (
    <div className="mx-auto max-w-md space-y-2 py-16 text-center">
      <h1 className="text-xl font-semibold">Este link não está mais ativo</h1>
      <p className="text-sm text-muted-foreground">
        Fale com a RLP Engenharia pelo WhatsApp para receber outro.
      </p>
    </div>
  );
}
