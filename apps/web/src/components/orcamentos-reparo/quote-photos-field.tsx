import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { Check } from "lucide-react";

import type { RepairQuoteDetail } from "@/lib/engenharia/repair-quotes";
import { cn } from "@/lib/utils";

/** Escolhe quais fotos da visita o cliente vê. */
export function QuotePhotosField({
  photos,
  selectedIds,
  onChange,
}: {
  photos: RepairQuoteDetail["photos"];
  selectedIds: Id<"_storage">[];
  onChange: (photoIds: Id<"_storage">[]) => void;
}) {
  if (photos.length === 0) return null;
  return (
    <fieldset className="space-y-2 pt-2">
      <legend className="text-sm font-medium">Fotos que o cliente vê</legend>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        {photos.map((photo, index) => {
          const selected = selectedIds.includes(photo._id);
          return (
            <button
              key={photo._id}
              type="button"
              aria-pressed={selected}
              aria-label={`Foto ${index + 1}`}
              onClick={() =>
                onChange(
                  selected
                    ? selectedIds.filter((id) => id !== photo._id)
                    : [...selectedIds, photo._id]
                )
              }
              className={cn(
                "relative overflow-hidden rounded-md border-2 outline-none focus-visible:ring-2 focus-visible:ring-ring",
                selected ? "border-primary" : "border-transparent opacity-50"
              )}
            >
              <img src={photo.url} alt="" className="aspect-square w-full object-cover" />
              {selected ? (
                <Check className="absolute top-1 right-1 size-5 rounded-full bg-primary p-0.5 text-primary-foreground" />
              ) : null}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
