import { api } from "@rlpapp/backend/convex/_generated/api";
import { useQuery } from "convex/react";
import { useLocalSearchParams } from "expo-router";
import { Pressable, ScrollView, StyleSheet, Text } from "react-native";

import { BigRow, IconBox, type FieldIcon } from "@/components/campo/field-ui";
import { obraSubtitle, useFieldObra } from "@/components/campo/obra";
import { ObraUnavailable, OfflineState } from "@/components/campo/obra-states";
import { OfflineBanner } from "@/components/campo/offline-banner";
import { PersonAvatar } from "@/components/campo/person-avatar";
import { EmptyState, IconButton, LoadingState, Surface } from "@/components/ui";
import { colors, fieldContent, space, type } from "@/lib/field-theme";
import { BuildingsIcon, MapPinIcon, PhoneIcon, UsersThreeIcon } from "@/lib/icons";
import { mapsSearchUrl, openUrl, phoneUrl } from "@/lib/links";
import { useOnline } from "@/lib/use-online";

/** Quem está na obra e os dados dela (cliente, endereço, engenharia responsável). */
export default function CampoObraEquipeScreen() {
  const { projectId: identifier } = useLocalSearchParams<{ projectId: string }>();
  const online = useOnline();
  const obra = useFieldObra(identifier);
  // `listTeam` exige atribuição à obra, então só roda com `assigned`.
  const projectId = obra != null && obra.assigned ? obra._id : null;
  const team = useQuery(api.fieldServices.listTeam, projectId ? { projectId } : "skip");

  if (obra == null || !obra.assigned) {
    return (
      <ObraUnavailable
        obra={obra}
        offlineDescription="A equipe da obra precisa de internet para carregar."
        deniedTitle="Sem acesso à equipe"
        deniedDescription="A equipe e os dados desta obra só ficam disponíveis para técnicos atribuídos a ela. Peça à engenharia para liberar."
      />
    );
  }

  if (team === undefined) {
    return online ? (
      <LoadingState message="Carregando equipe..." />
    ) : (
      <OfflineState description="A equipe da obra precisa de internet para carregar." />
    );
  }

  const client = obraSubtitle(obra);
  const { address } = obra;

  return (
    <ScrollView contentContainerStyle={fieldContent} showsVerticalScrollIndicator={false}>
      <OfflineBanner detail="A equipe pode estar desatualizada." />

      {team.members.length === 0 ? (
        <EmptyState
          icon={<UsersThreeIcon size={30} color={colors.primary} weight="fill" />}
          title="Ninguém atribuído a esta obra"
        />
      ) : null}
      {team.members.map((member) => (
        <PersonRow
          key={member._id}
          name={member.name}
          role={member.leader ? "Técnico líder" : "Ajudante"}
          phone={member.phone}
          isMe={member.isMe}
        />
      ))}
      {team.responsibleName ? (
        <PersonRow name={team.responsibleName} role="Engenharia responsável" phone={team.responsiblePhone} />
      ) : null}

      {client || address ? (
        <Surface style={styles.data}>
          {client ? <DataRow icon={BuildingsIcon} text={client} /> : null}
          {address ? (
            <DataRow icon={MapPinIcon} text={address} label="Abrir o endereço no mapa" onPress={() => openUrl(mapsSearchUrl(address))} />
          ) : null}
        </Surface>
      ) : null}
    </ScrollView>
  );
}

function PersonRow({ name, role, phone, isMe }: { name: string; role: string; phone: string | null; isMe?: boolean }) {
  return (
    <BigRow
      tall
      leading={<PersonAvatar name={name} />}
      title={name}
      subtitle={role}
      trailing={
        isMe ? (
          <Text style={[type.bodyStrong, { color: colors.primary }]}>Você</Text>
        ) : phone ? (
          <IconButton
            label={`Ligar para ${name}`}
            icon={<PhoneIcon size={26} color={colors.success} weight="fill" />}
            onPress={() => openUrl(phoneUrl(phone))}
            style={styles.phone}
          />
        ) : null
      }
    />
  );
}

function DataRow({ icon, text, label, onPress }: { icon: FieldIcon; text: string; label?: string; onPress?: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? "button" : undefined}
      accessibilityLabel={label ? `${text}. ${label}` : undefined}
      style={styles.dataRow}
    >
      <IconBox icon={icon} size={48} />
      <Text style={[type.bodyStrong, styles.dataText]}>{text}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  phone: { backgroundColor: colors.successSoft },
  data: { gap: space.md },
  dataRow: { flexDirection: "row", alignItems: "center", gap: 14 },
  dataText: { flex: 1, minWidth: 0, color: colors.text },
});
