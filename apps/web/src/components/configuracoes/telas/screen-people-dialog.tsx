import { formatDisplayName } from "@rlpapp/shared";

import type { ScreenRow } from "@/components/configuracoes/telas/screens-table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { describePlatforms } from "@/lib/screen-people";

/** Quem abre uma tela, onde e por quê. */
export function ScreenPeopleDialog({
  row,
  onClose,
}: {
  row: ScreenRow | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={row !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        {row && (
          <>
            <DialogHeader>
              <DialogTitle>{row.screen.label}</DialogTitle>
              <DialogDescription>
                {row.openings.length === 1
                  ? "1 pessoa abre esta tela."
                  : `${row.openings.length} pessoas abrem esta tela.`}
              </DialogDescription>
            </DialogHeader>
            <ul className="max-h-[60vh] divide-y divide-border overflow-y-auto">
              {row.openings.map(({ person, opening }) => (
                <li key={person._id} className="flex items-start justify-between gap-4 py-2.5">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{formatDisplayName(person.name)}</p>
                    <p className="text-sm text-muted-foreground">{opening.reasons.join(", ")}</p>
                  </div>
                  <span className="shrink-0 text-sm text-muted-foreground">
                    {describePlatforms(opening.platforms)}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
