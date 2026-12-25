import { useAuth } from "@clerk/expo";
import { useRouter } from "expo-router";
import { StyleSheet } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { VisitPhotosField } from "@/components/ordens-servico/visit-photos-field";
import { AppButton, ChoiceGroup, EmptyState, Field, LoadingState } from "@/components/ui";
import { fieldContent, space } from "@/lib/field-theme";
import { changeProblem } from "@/lib/found-problems";
import { replacePhotos, updateVisit, type VisitFoundProblem } from "@/lib/service-visits";
import { useServiceVisit } from "@/lib/use-service-visits";

/** Um problema achado na visita: o que é, em qual máquina e as fotos que o cliente vai ver. */
export function FoundProblemView({ clientId, problemId }: { clientId: string; problemId: string }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { userId } = useAuth();
  const visit = useServiceVisit(userId, clientId);

  if (visit === undefined) return <LoadingState />;
  const problem = visit?.foundProblems?.find((item) => item.id === problemId);
  if (!visit || visit.finishedAt || !problem) {
    return <EmptyState title="Este problema não está mais nesta visita" style={styles.empty} />;
  }

  const change = (patch: Partial<VisitFoundProblem>) =>
    updateVisit(clientId, (current) => changeProblem(current, problemId, patch));

  function handleRemove() {
    router.back();
    // Apaga também os arquivos das fotos.
    replacePhotos(clientId, problem?.photos ?? [], []);
    updateVisit(clientId, (current) => ({
      ...current,
      foundProblems: (current.foundProblems ?? []).filter((item) => item.id !== problemId),
    }));
  }

  return (
    <KeyboardAwareScrollView
      bottomOffset={24}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={[fieldContent, { paddingBottom: insets.bottom + space.xxl }]}
    >
      <VisitPhotosField
        clientId={clientId}
        label="Fotos do problema"
        photos={problem.photos}
        onChange={(photos) => change({ photos })}
      />
      <Field
        label="O que está com problema?"
        value={problem.description}
        onChangeText={(description) => change({ description })}
        multiline
        maxLength={1000}
        helper="O escritório usa este texto e as fotos no orçamento do cliente."
      />
      <Field
        label="Qual equipamento? (opcional)"
        value={problem.equipment ?? ""}
        onChangeText={(equipment) => change({ equipment })}
        maxLength={120}
      />
      <ChoiceGroup
        label="O equipamento está parado?"
        value={problem.stopped ? "yes" : "no"}
        options={[
          { value: "yes", label: "Sim" },
          { value: "no", label: "Não" },
        ]}
        onChange={(value) => change({ stopped: value === "yes" })}
      />
      <AppButton label="Pronto" block onPress={() => router.back()} />
      <AppButton label="Apagar este problema" variant="ghost" block onPress={handleRemove} />
    </KeyboardAwareScrollView>
  );
}

const styles = StyleSheet.create({ empty: { margin: space.screen } });
