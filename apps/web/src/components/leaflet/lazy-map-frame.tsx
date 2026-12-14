import { Suspense, useEffect, useState, type ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * Moldura de um mapa carregado com `lazy`: o Leaflet depende de `window`, então
 * o mapa só monta no cliente; antes disso (SSR e download do código) fica um
 * bloco do mesmo tamanho. `className` dá o tamanho (ex.: "h-[360px]").
 */
export function LazyMapFrame({
  className,
  children,
}: {
  className: string;
  children: ReactNode;
}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  if (!mounted) return <div className={cn("rounded-md bg-muted", className)} />;
  return (
    <Suspense
      fallback={
        <div
          className={cn(
            "flex items-center justify-center rounded-md bg-muted text-sm text-muted-foreground",
            className
          )}
        >
          Carregando mapa…
        </div>
      }
    >
      {children}
    </Suspense>
  );
}
