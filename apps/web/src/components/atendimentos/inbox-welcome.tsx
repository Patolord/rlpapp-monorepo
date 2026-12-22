import { Lock, MessagesSquare } from "lucide-react";

import { InboxBreakdown, type Metrics } from "./metrics-bar";

/** Centro da tela sem conversa aberta, como a tela inicial do WhatsApp Web. */
export function InboxWelcome({ metrics }: { metrics: Metrics }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-6 border-b-[6px] border-primary bg-[#f0f3f8] px-6 text-center">
      <div className="flex flex-1 flex-col items-center justify-center gap-5">
        <span className="flex size-24 items-center justify-center rounded-full bg-primary/10 text-primary">
          <MessagesSquare className="size-11" strokeWidth={1.5} />
        </span>
        <div className="space-y-2">
          <h2 className="text-[28px] font-light text-slate-800">WhatsApp da RLP</h2>
          <p className="max-w-md text-sm text-slate-500">
            Abra uma conversa para responder o cliente e ver, ao lado, o cadastro dele e a obra.
          </p>
        </div>
        <InboxBreakdown metrics={metrics} />
      </div>
      <p className="flex items-center gap-1.5 pb-8 text-xs text-slate-500">
        <Lock className="size-3" />
        As respostas saem pelo Chatwoot da RLP e ficam na auditoria do rlpapp.
      </p>
    </div>
  );
}
