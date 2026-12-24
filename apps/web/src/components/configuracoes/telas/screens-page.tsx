import { api } from "@rlpapp/backend/convex/_generated/api";
import { formatDisplayName } from "@rlpapp/shared";
import { SCREENS, SCREEN_AREAS, getScreen, type ScreenKey } from "@rlpapp/shared/auth/screens";
import { EmptyState, LoadingState } from "@rlpapp/ui/web";
import { LayoutList, Search } from "lucide-react";
import { useMemo, useState } from "react";

import { ScreenPeopleDialog } from "@/components/configuracoes/telas/screen-people-dialog";
import { usePackedQuery } from "@/hooks/use-packed-query";
import {
  ScreensTable,
  type ScreenRow,
} from "@/components/configuracoes/telas/screens-table";
import { RoleBadges } from "@/components/configuracoes/usuarios/user-badges";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { overridesCount } from "@/lib/permission-overrides";
import { openingFor } from "@/lib/screen-people";

const EVERYONE = "todos";

const collator = new Intl.Collator("pt-BR", { sensitivity: "base" });

function normalize(text: string): string {
  return text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("pt-BR");
}

/** Configurações → Telas e acessos: que telas existem e quem abre cada uma. */
export function ScreensPage() {
  const users = usePackedQuery(api.users.list, {});
  const [personId, setPersonId] = useState<string>(EVERYONE);
  const [search, setSearch] = useState("");
  const [openKey, setOpenKey] = useState<ScreenKey | null>(null);

  const people = useMemo(
    () =>
      (users ?? [])
        .filter((user) => user.isActive)
        .sort((a, b) => collator.compare(a.name, b.name)),
    [users]
  );
  const person = people.find((p) => p._id === personId) ?? null;

  const rows = useMemo<ScreenRow[]>(
    () =>
      SCREENS.map(({ key }) => {
        const screen = { ...getScreen(key), key };
        const openings = (person ? [person] : people).flatMap((p) => {
          const opening = openingFor(p, screen);
          return opening ? [{ person: p, opening }] : [];
        });
        return { screen, openings };
      }),
    [people, person]
  );

  const groups = useMemo(() => {
    const term = normalize(search.trim());
    return SCREEN_AREAS.map((area) => ({
      ...area,
      rows: rows.filter(
        ({ screen, openings }) =>
          screen.area === area.key &&
          (!person || openings.length > 0) &&
          (!term || normalize(`${area.label} ${screen.label}`).includes(term))
      ),
    })).filter((group) => group.rows.length > 0);
  }, [rows, person, search]);

  if (users === undefined) {
    return <LoadingState variant="skeleton" label="Carregando telas" fullHeight />;
  }

  const personLabels: Record<string, string> = {
    [EVERYONE]: "Todas as pessoas",
    ...Object.fromEntries(people.map((p) => [p._id, formatDisplayName(p.name)])),
  };
  const total = groups.reduce((sum, group) => sum + group.rows.length, 0);
  const openRow = rows.find((row) => row.screen.key === openKey) ?? null;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold">Telas e acessos</h1>
        <p className="text-sm text-muted-foreground">
          As telas do web e do app do celular e quem abre cada uma. Para mudar o acesso de
          alguém, use Usuários.
        </p>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            placeholder="Buscar tela ou área"
            aria-label="Buscar telas"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="pl-9"
          />
        </div>
        <Select
          items={personLabels}
          value={personId}
          onValueChange={(value) => setPersonId(value ?? EVERYONE)}
        >
          <SelectTrigger className="w-full sm:w-72" aria-label="Ver as telas de">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(personLabels).map(([value, label]) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-muted-foreground">
        <span>
          {total} {total === 1 ? "tela" : "telas"}
          {person ? ` para ${formatDisplayName(person.name)}` : ""}
        </span>
        {person && (
          <RoleBadges roles={person.roles} adjustments={overridesCount(person)} />
        )}
      </div>

      {groups.length === 0 ? (
        <EmptyState
          icon={<LayoutList />}
          title="Nenhuma tela encontrada"
          description="Tente outro nome ou outra pessoa."
        />
      ) : (
        groups.map((group) => (
          <Card key={group.key}>
            <CardHeader>
              <CardTitle>{group.label}</CardTitle>
            </CardHeader>
            <CardContent>
              <ScreensTable
                rows={group.rows}
                forPerson={person !== null}
                onShowPeople={setOpenKey}
              />
            </CardContent>
          </Card>
        ))
      )}

      <ScreenPeopleDialog row={openRow} onClose={() => setOpenKey(null)} />
    </div>
  );
}
