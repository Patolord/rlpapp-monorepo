import { hasChecksDue } from "@rlpapp/shared/manutencao/pmoc";
import { useRouter, type Href } from "expo-router";
import { StyleSheet, Text, View } from "react-native";

import { BigRow, StepMark } from "@/components/campo/field-ui";
import { Banner } from "@/components/ui";
import { colors, space, type } from "@/lib/field-theme";
import { answeredCount, hasCheckContent } from "@/lib/service-visit-form";
import type { ServiceVisit } from "@/lib/service-visits";

/** Equipamentos do plano nesta visita de PMOC: o conferido fica verde, com o visto. */
export function EquipmentList({ visit, error }: { visit: ServiceVisit; error?: string }) {
  const router = useRouter();
  if (!visit.pmoc) return null;
  const { activities, equipment } = visit.pmoc;
  if (!hasChecksDue(activities, equipment)) {
    return (
      <Banner
        tone="info"
        title={activities.length === 0 ? "Nenhuma atividade prevista neste mês" : "Nenhum equipamento neste plano"}
        detail="Não há o que conferir. Conte o que foi feito e faça o check-out."
      />
    );
  }

  return (
    <View style={styles.wrap}>
      {equipment.map((item) => {
        const check = visit.equipment[item._id];
        const count = answeredCount(check, activities);
        const done = count === activities.length;
        const noted = count === 0 && check !== undefined && hasCheckContent(check, activities);
        const progress = done ? null : count > 0 ? `${count} de ${activities.length} atividades` : noted ? "Só anotado" : null;
        return (
          <BigRow
            key={item._id}
            state={done ? "done" : "plain"}
            leading={<StepMark state={done ? "done" : count > 0 || noted ? "doing" : "todo"} />}
            title={item.environment ?? item.tag}
            subtitle={[item.environment ? item.tag : item.description, progress].filter(Boolean).join(" · ")}
            // O visto já está à esquerda.
            trailing={done ? <View /> : undefined}
            onPress={() => router.push(`/os/visita/${visit.clientId}/equipamento/${item._id}` as Href)}
          />
        );
      })}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 10 },
  error: { ...type.bodySm, color: colors.destructive },
});
