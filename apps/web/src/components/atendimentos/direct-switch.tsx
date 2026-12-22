import { api } from "@rlpapp/backend/convex/_generated/api";
import { useAction } from "convex/react";
import { useState } from "react";

import { Switch } from "@/components/ui/switch";
import { runWithToast } from "@/lib/errors";

/** Marca o contato como "Direto": família, equipe e quem fala sem protocolo. */
export function DirectSwitch({
  conversationId,
  direct,
}: {
  conversationId: number;
  direct: boolean;
}) {
  const setDirect = useAction(api.whatsapp.setDirect);
  // A lista só confirma na próxima atualização; até lá vale o que a pessoa escolheu.
  const [chosen, setChosen] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);

  async function change(next: boolean) {
    setSaving(true);
    setChosen(next);
    const ok = await runWithToast(
      () => setDirect({ chatwootConversationId: conversationId, direct: next }),
      next ? "Contato marcado como direto" : "Contato voltou para a fila",
      "Não foi possível alterar o contato"
    );
    if (!ok) setChosen(null);
    setSaving(false);
  }

  return (
    <label className="flex w-full items-center justify-between gap-4 border-t border-slate-100 pt-3 text-left">
      <span>
        <span className="block text-sm font-medium text-slate-900">Direto</span>
        <span className="block text-xs text-slate-500">
          Família, equipe e quem fala sem protocolo. Fica fora de “aguardando retorno”.
        </span>
      </span>
      <Switch
        checked={chosen ?? direct}
        disabled={saving}
        onCheckedChange={(next) => void change(next)}
      />
    </label>
  );
}
