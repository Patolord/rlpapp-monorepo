import { useAuth } from "@clerk/expo";
import { PMOC_FREQUENCY_LABELS, PMOC_RESULT_LABELS, type PmocResult } from "@rlpapp/shared/manutencao/pmoc";
import { useRouter, type Href } from "expo-router";
import { CheckCheck } from "lucide-react-native";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { VisitPhotosField } from "@/components/ordens-servico/visit-photos-field";
import { AppButton, EmptyState, Field, LoadingState, Surface } from "@/components/ui";
import { answeredCount } from "@/lib/service-visit-form";
import { updateVisit, type VisitEquipmentCheck } from "@/lib/service-visits";
import { colors, radius, space, type } from "@/lib/theme";
import { useServiceVisit } from "@/lib/use-service-visits";

const RESULTS: PmocResult[] = ["yes", "no", "na"];
const EMPTY_CHECK: VisitEquipmentCheck = { results: {}, photos: [] };

/** Conferência de um equipamento do PMOC: Sim, Não ou N/A por atividade. */
export function EquipmentCheckView({ clientId, equipmentId }: { clientId: string; equipmentId: string }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { userId } = useAuth();
  const visit = useServiceVisit(userId, clientId);

  if (visit === undefined) return <LoadingState />;
  const index = visit?.pmoc?.equipment.findIndex((item) => item._id === equipmentId) ?? -1;
  if (!visit?.pmoc || visit.finishedAt || index < 0) {
    return <EmptyState title="Este equipamento não está mais nesta visita" style={styles.empty} />;
  }

  const { activities, equipment } = visit.pmoc;
  const item = equipment[index];
  const check = visit.equipment[equipmentId] ?? EMPTY_CHECK;
  const missing = activities.length - answeredCount(check, activities);
  const next = [...equipment.slice(index + 1), ...equipment.slice(0, index)].find(
    (other) => answeredCount(visit.equipment[other._id], activities) < activities.length
  );

  const change = (update: (current: VisitEquipmentCheck) => VisitEquipmentCheck) =>
    updateVisit(clientId, (current) => ({
      ...current,
      equipment: { ...current.equipment, [equipmentId]: update(current.equipment[equipmentId] ?? EMPTY_CHECK) },
    }));

  /** Só o que está sem resposta: um "Não" já marcado continua. */
  function markRestAsYes() {
    change((current) => ({
      ...current,
      results: { ...Object.fromEntries(activities.map(({ id }) => [id, "yes" as const])), ...current.results },
    }));
  }

  return (
    <KeyboardAwareScrollView
      bottomOffset={24}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space.xxl }]}
    >
      <Surface style={styles.head}>
        <Text style={[type.heading, { color: colors.text }]}>{item.tag}</Text>
        <Text style={styles.meta}>{[item.description, item.environment, item.capacity].filter(Boolean).join(" · ")}</Text>
      </Surface>

      {missing > 0 ? (
        <AppButton
          label={missing === activities.length ? "Marcar tudo como Sim" : `Marcar as ${missing} que faltam como Sim`}
          variant="secondary"
          block
          icon={<CheckCheck size={18} color={colors.text} />}
          onPress={markRestAsYes}
        />
      ) : null}

      <Surface padded={false}>
        {activities.map((activity, position) => (
          <View key={activity.id} style={[styles.activity, position > 0 && styles.border]}>
            <Text style={[type.body, { color: colors.text }]}>{activity.label}</Text>
            {activity.frequency === "monthly" ? null : (
              <Text style={styles.meta}>{PMOC_FREQUENCY_LABELS[activity.frequency]}</Text>
            )}
            <View style={styles.results} accessibilityRole="radiogroup" accessibilityLabel={activity.label}>
              {RESULTS.map((result) => {
                const selected = check.results[activity.id] === result;
                return (
                  <Pressable
                    key={result}
                    onPress={() =>
                      change((current) => ({ ...current, results: { ...current.results, [activity.id]: result } }))
                    }
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                    style={({ pressed }) => [
                      styles.result,
                      selected && styles.selected,
                      pressed && !selected && { backgroundColor: colors.surfacePressed },
                    ]}
                  >
                    <Text style={[type.label, { color: selected ? colors.onPrimary : colors.text }]}>
                      {PMOC_RESULT_LABELS[result]}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ))}
      </Surface>

      <Field
        label="Observação do equipamento (opcional)"
        value={check.note ?? ""}
        onChangeText={(note) => change((current) => ({ ...current, note }))}
        multiline
        maxLength={1000}
      />
      <VisitPhotosField
        clientId={clientId}
        label="Fotos do equipamento (opcional)"
        photos={check.photos}
        onChange={(photos) => change((current) => ({ ...current, photos }))}
      />

      {next ? (
        <AppButton
          label={`Próximo: ${next.tag}`}
          block
          onPress={() => router.replace(`/os/visita/${clientId}/equipamento/${next._id}` as Href)}
        />
      ) : null}
      <AppButton
        label="Voltar para a visita"
        variant={next ? "secondary" : "primary"}
        block
        onPress={() => router.back()}
      />
    </KeyboardAwareScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.screen, gap: space.lg },
  empty: { margin: space.screen },
  head: { gap: space.xs },
  meta: { ...type.bodySm, color: colors.textSecondary },
  activity: { padding: space.lg, gap: space.sm },
  border: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.divider },
  results: { flexDirection: "row", gap: space.sm },
  result: {
    flex: 1,
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.controlBorder,
    backgroundColor: colors.surface,
  },
  selected: { backgroundColor: colors.primary, borderColor: colors.primary },
});
