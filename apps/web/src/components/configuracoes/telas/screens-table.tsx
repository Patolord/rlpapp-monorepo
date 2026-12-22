import { PERMISSION_LABELS } from "@rlpapp/shared/auth/permissions";
import {
  SCREEN_AUDIENCE_LABELS,
  SCREEN_PLATFORM_LABELS,
  screenAccess,
  type Screen,
  type ScreenPlatform,
  type ScreenAccess,
  type ScreenKey,
} from "@rlpapp/shared/auth/screens";

import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  describePlatforms,
  platformsOf,
  type Person,
  type ScreenOpening,
} from "@/lib/screen-people";

export type ScreenRow = {
  screen: Screen & { key: ScreenKey };
  openings: { person: Person; opening: ScreenOpening }[];
};

function describeAccess(access: ScreenAccess): string {
  if (typeof access === "string") return SCREEN_AUDIENCE_LABELS[access];
  return access.map((permission) => PERMISSION_LABELS[permission]).join(" ou ");
}

function describePlace(screen: Screen, platform: ScreenPlatform): string {
  const access = describeAccess(screenAccess(screen, platform)!);
  const also = screen[platform]?.also;
  return also ? `${access} (e também ${describeAccess(also)})` : access;
}

/** O que a tela pede; em duas linhas quando o web e o celular pedem coisas diferentes. */
function AccessCell({ screen }: { screen: Screen }) {
  const lines = platformsOf(screen).map((platform) => ({
    platform,
    text: describePlace(screen, platform),
  }));
  if (new Set(lines.map((line) => line.text)).size === 1) return <>{lines[0]!.text}</>;
  return (
    <>
      {lines.map((line) => (
        <p key={line.platform}>
          {SCREEN_PLATFORM_LABELS[line.platform]}: {line.text}
        </p>
      ))}
    </>
  );
}

export function ScreensTable({
  rows,
  forPerson,
  onShowPeople,
}: {
  rows: ScreenRow[];
  /** Telas de uma pessoa só: mostra onde ela abre e por quê. */
  forPerson: boolean;
  onShowPeople: (key: ScreenKey) => void;
}) {
  return (
    <div className="overflow-x-auto">
      <Table className="min-w-[40rem] table-fixed">
        <TableHeader>
          <TableRow>
            <TableHead className="w-[32%]">Tela</TableHead>
            <TableHead className="w-[18%]">Onde</TableHead>
            <TableHead>{forPerson ? "Por que abre" : "Quem abre"}</TableHead>
            {!forPerson && <TableHead className="w-32 text-right">Pessoas</TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(({ screen, openings }) => (
            <TableRow key={screen.key}>
              <TableCell className="whitespace-normal font-medium">{screen.label}</TableCell>
              <TableCell>
                {describePlatforms(
                  forPerson ? openings[0]!.opening.platforms : platformsOf(screen)
                )}
              </TableCell>
              <TableCell className="whitespace-normal text-muted-foreground">
                {forPerson ? (
                  openings[0]!.opening.reasons.join(", ")
                ) : (
                  <AccessCell screen={screen} />
                )}
              </TableCell>
              {!forPerson && (
                <TableCell className="text-right">
                  {openings.length === 0 ? (
                    <span className="text-muted-foreground">Ninguém</span>
                  ) : (
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Ver quem abre ${screen.label}`}
                      onClick={() => onShowPeople(screen.key)}
                    >
                      {openings.length} {openings.length === 1 ? "pessoa" : "pessoas"}
                    </Button>
                  )}
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
