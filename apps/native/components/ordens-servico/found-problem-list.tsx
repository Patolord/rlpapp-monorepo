import { useRouter, type Href } from "expo-router";
import { StyleSheet, Text, View } from "react-native";

import { BigAction, BigRow, GroupTitle, IconBox } from "@/components/campo/field-ui";
import { colors, type } from "@/lib/field-theme";
import { foundProblems, MAX_FOUND_PROBLEMS, newProblemId, withNewProblem } from "@/lib/found-problems";
import { WarningIcon } from "@/lib/icons";
import { updateVisit, type ServiceVisit } from "@/lib/service-visits";

/** Problemas a reparar: cada um vira orçamento no escritório, mesmo com a visita concluída. */
export function FoundProblemList({ visit, error }: { visit: ServiceVisit; error?: string }) {
  const router = useRouter();
  const { clientId } = visit;
  const problems = foundProblems(visit);
  const open = (id: string) => router.push(`/os/visita/${clientId}/problema/${id}` as Href);

  function handleAdd() {
    const id = newProblemId();
    updateVisit(clientId, (current) => withNewProblem(current, id));
    open(id);
  }

  return (
    <View style={styles.wrap}>
      {problems.length > 0 ? <GroupTitle title="Problemas a reparar" /> : null}
      {problems.map((problem) => (
        <BigRow
          key={problem.id}
          leading={<IconBox icon={WarningIcon} size={50} tone={problem.stopped ? "danger" : "warning"} />}
          title={problem.description.trim() || "Sem descrição"}
          subtitle={
            [
              problem.equipment?.trim(),
              problem.stopped ? "Parado" : null,
              problem.photos.length > 0
                ? `${problem.photos.length} ${problem.photos.length === 1 ? "foto" : "fotos"}`
                : null,
            ]
              .filter(Boolean)
              .join(" · ") || null
          }
          onPress={() => open(problem.id)}
        />
      ))}
      {problems.length < MAX_FOUND_PROBLEMS ? (
        <BigAction
          label={problems.length > 0 ? "Relatar outro problema" : "Relatar problema"}
          icon={WarningIcon}
          size="md"
          variant="soft"
          onPress={handleAdd}
        />
      ) : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 10 },
  error: { ...type.bodySm, color: colors.destructive },
});
