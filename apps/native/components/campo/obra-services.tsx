import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { useQuery } from "convex/react";
import { useRouter, type Href } from "expo-router";
import { ScrollView } from "react-native";

import { BigRow, GroupTitle, IconBox } from "@/components/campo/field-ui";
import { useFieldObra } from "@/components/campo/obra";
import { ObraUnavailable, OfflineState } from "@/components/campo/obra-states";
import { OfflineBanner } from "@/components/campo/offline-banner";
import { disciplineStatus } from "@/components/campo/service-status";
import { EmptyState, LoadingState } from "@/components/ui";
import { colors, fieldContent } from "@/lib/field-theme";
import { CircleIcon, ClipboardTextIcon, PlayIcon } from "@/lib/icons";
import { useOnline } from "@/lib/use-online";

/** Serviços da obra: as disciplinas da equipe e, à parte, as de outras equipes. */
export function ObraServices({ projectId: identifier }: { projectId: string }) {
  const router = useRouter();
  const online = useOnline();
  const obra = useFieldObra(identifier);
  // As queries de serviços exigem atribuição à obra (lançam "acesso negado"
  // para quem só está de passagem), então só rodam com `assigned`.
  const projectId = obra != null && obra.assigned ? obra._id : null;
  const disciplines = useQuery(api.fieldServices.listDisciplines, projectId ? { projectId } : "skip");

  if (obra == null || !obra.assigned) {
    return (
      <ObraUnavailable
        obra={obra}
        offlineDescription="Os serviços da obra precisam de internet para carregar."
        deniedTitle="Sem acesso aos serviços"
        deniedDescription="Os serviços desta obra só ficam disponíveis para técnicos atribuídos a ela. Peça à engenharia para liberar."
      />
    );
  }

  if (disciplines === undefined) {
    return online ? (
      <LoadingState message="Carregando serviços..." />
    ) : (
      <OfflineState description="Os serviços da obra precisam de internet para carregar." />
    );
  }

  function openDiscipline(disciplineId: Id<"projectDisciplines">) {
    router.push({
      pathname: "/campo/obra/[projectId]/disciplina/[disciplineId]",
      params: { projectId: identifier, disciplineId },
    } as Href);
  }

  const team = disciplines.filter((discipline) => discipline.fieldTeam);
  const others = disciplines.filter((discipline) => !discipline.fieldTeam);

  return (
    <ScrollView contentContainerStyle={fieldContent} showsVerticalScrollIndicator={false}>
      <OfflineBanner detail="A lista pode estar desatualizada." />

      {disciplines.length === 0 ? (
        <EmptyState
          icon={<ClipboardTextIcon size={30} color={colors.primary} weight="fill" />}
          title="Nenhuma disciplina definida"
          description="A engenharia define as disciplinas desta obra."
        />
      ) : null}

      {team.map((discipline) => {
        const status = disciplineStatus(discipline.stageCount);
        return (
          <BigRow
            key={discipline._id}
            tall
            leading={
              <IconBox
                size={56}
                icon={status.started ? PlayIcon : CircleIcon}
                weight={status.started ? "fill" : "bold"}
                tone={status.tone}
                solid={status.started}
              />
            }
            title={discipline.name}
            subtitle={status.label}
            subtitleTone={status.tone}
            onPress={() => openDiscipline(discipline._id)}
          />
        );
      })}

      {others.length > 0 ? <GroupTitle title="Outras equipes" /> : null}
      {others.map((discipline) => (
        <BigRow
          key={discipline._id}
          title={discipline.name}
          subtitle="Só para acompanhar"
          onPress={() => openDiscipline(discipline._id)}
        />
      ))}
    </ScrollView>
  );
}
