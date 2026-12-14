import type { ComponentProps } from "react";

import { cn } from "@/lib/utils";

/**
 * Ação secundária do mapa (ex.: marcar a posição à mão): um link discreto,
 * sem cara de botão, para não disputar com a ação principal ao lado.
 */
export function QuietAction({ className, ...props }: ComponentProps<"button">) {
  return (
    <button
      type="button"
      className={cn(
        "rounded-sm text-left text-xs text-muted-foreground underline decoration-border underline-offset-2 outline-none transition-colors hover:text-foreground hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring/45 disabled:no-underline",
        className
      )}
      {...props}
    />
  );
}
