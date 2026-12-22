import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { LiveLocationRow } from "@/lib/rh/live-location";

import { LiveMap } from "./live-map";
import type { LiveData, LiveWorksite, ProjectId, UserId } from "./live-person";

/** Mapa ao vivo do ponto, com o nome da obra em foco e o botão para ver tudo. */
export function LiveMapCard({
  focusedWorksite,
  onShowAll,
  ...map
}: {
  live: LiveData | undefined;
  liveLocations: LiveLocationRow[] | null | undefined;
  now: number;
  focusedWorksite: LiveWorksite | null;
  selectedPerson: UserId | null;
  selectedWorksite: ProjectId | null;
  onShowAll: () => void;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">
          {focusedWorksite ? `Mapa · ${focusedWorksite.name}` : "Mapa agora"}
        </CardTitle>
        {focusedWorksite ? (
          <CardAction>
            <Button variant="ghost" size="xs" onClick={onShowAll}>
              Ver tudo
            </Button>
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent>
        <LiveMap {...map} className="h-[420px]" />
      </CardContent>
    </Card>
  );
}
