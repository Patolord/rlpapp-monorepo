import { api } from "@rlpapp/backend/convex/_generated/api";
import { useMutation } from "convex/react";
import { Lock } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { runWithToast } from "@/lib/errors";

/** Só o dono desfaz a linha particular, e ele pode não ter acesso a Configurações → Usuários. */
export function PrivateLineCard() {
  const release = useMutation(api.users.releasePrivateLine);
  const [saving, setSaving] = useState(false);

  async function handleRelease() {
    setSaving(true);
    await runWithToast(
      () => release({}),
      "Sua linha deixou de ser particular",
      "Não foi possível alterar a linha"
    );
    setSaving(false);
  }

  return (
    <section className="flex flex-wrap items-center gap-4 rounded-xl border border-slate-100 bg-white p-5 shadow-sm">
      <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
        <Lock className="size-5" />
      </div>
      <div className="min-w-0 flex-1 space-y-1">
        <h2 className="text-sm font-semibold text-slate-900">Linha particular do WhatsApp</h2>
        <p className="text-sm text-slate-500">
          Só você pode atender a sua linha. Ao desfazer, ela continua com você, e a administração
          volta a poder trocá-la ou incluir outra pessoa.
        </p>
      </div>
      <Button variant="outline" disabled={saving} onClick={() => void handleRelease()}>
        Deixar de ser particular
      </Button>
    </section>
  );
}
