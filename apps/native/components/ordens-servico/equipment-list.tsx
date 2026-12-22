import { hasChecksDue } from "@rlpapp/shared/manutencao/pmoc";
import { useRouter, type Href } from "expo-router";
import { StyleSheet, Text, View } from "react-native";

import { BigRow, StatusPill } from "@/components/campo/field-ui";
import { Banner, SectionTitle } from "@/components/ui";
import { answeredCount, hasCheckContent } from "@/lib/service-visit-form";
import type { ServiceVisit } from "@/lib/service-visits";
import { colors, space, type } from "@/lib/theme";

/** Equipamentos do plano nesta visita de PMOC, com o andamento de cada um. */
export function EquipmentList({ visit, error }: { visit: ServiceVisit; error?: string }) {
  const router = useRouter();
  if (!visit.pmoc) return null;
  const { activities, equipment, unitName } = visit.pmoc;
  if (!hasChecksDue(activities, equipment)) {
    return (
      <Banner
        tone="info"
        title={activities.length === 0 ? "Nenhuma atividade prevista neste mês" : "Nenhum equipamento neste plano"}
        detail="Não há o que conferir. Conte o que foi feito e faça o check-out."
      />
    );
  }
  const counts = new Map(equipment.map((item) => [item._id, answeredCount(visit.equipment[item._id], activities)]));
  const finished = [...counts.values()].filter((count) => count === activities.length).length;

  return (
    <View style={styles.wrap}>
      <SectionTitle title={`Equipamentos: ${finished} de ${equipment.length} conferidos`} style={styles.title} />
      <Text style={styles.unit}>
        {unitName} · {activities.length} {activities.length === 1 ? "atividade" : "atividades"} neste mês
      </Text>
      {equipment.map((item) => {
        const count = counts.get(item._id) ?? 0;
        const done = count === activities.length;
        const check = visit.equipment[item._id];
        const noted = count === 0 && check !== undefined && hasCheckContent(check, activities);
        return (
          <BigRow
            key={item._id}
            title={item.tag}
            subtitle={[item.description, item.environment].filter(Boolean).join(" · ")}
            trailing={
              <StatusPill
                label={done ? "Conferido" : count > 0 ? `${count} de ${activities.length}` : noted ? "Só anotado" : "Conferir"}
                tone={done ? "success" : count > 0 || noted ? "warning" : "neutral"}
              />
            }
            onPress={() => router.push(`/os/visita/${visit.clientId}/equipamento/${item._id}` as Href)}
          />
        );
      })}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space.sm },
  title: { paddingHorizontal: 0, paddingTop: 0, paddingBottom: 0 },
  unit: { ...type.bodySm, color: colors.textSecondaryOnBg },
  error: { ...type.bodySm, color: colors.destructive },
});
