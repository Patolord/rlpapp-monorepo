import type { api } from "@rlpapp/backend/convex/_generated/api";
import { formatServiceOrderNumber, SERVICE_ORDER_TYPE_LABELS } from "@rlpapp/shared/manutencao/serviceOrders";
import { visitTitle } from "@rlpapp/shared/manutencao/sites";
import type { FunctionReturnType } from "convex/server";
import { Stack, useFocusEffect, useRouter, type Href } from "expo-router";
import { useCallback, useState } from "react";
import { BackHandler, StyleSheet, Text, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BigAction, DeepCard, DeepProgress, FootBar } from "@/components/campo/field-ui";
import { OfflineBanner } from "@/components/campo/offline-banner";
import { BackButton } from "@/components/navigation/field-header";
import { EquipmentList } from "@/components/ordens-servico/equipment-list";
import { FoundProblemList } from "@/components/ordens-servico/found-problem-list";
import { QuestionField } from "@/components/ordens-servico/question-field";
import { VisitCheckout } from "@/components/ordens-servico/visit-checkout";
import { AppButton, ConfirmDialog, Field, PickerField, Surface, useToast } from "@/components/ui";
import { colors, fieldContent, fonts, space, type } from "@/lib/field-theme";
import { durationLabel, hourLabel } from "@/lib/service-order-agenda";
import {
  answeredQuestions,
  checkedEquipment,
  nextEquipment,
  reportRequired,
  toVisitForm,
  visitProblems,
} from "@/lib/service-visit-form";
import { isVisitSending } from "@/lib/service-visit-sync";
import { removeVisit, updateVisit, type ServiceVisit, type VisitAnswer } from "@/lib/service-visits";
import { useNow } from "@/lib/use-now";

type CatalogForm = FunctionReturnType<typeof api.serviceOrdersField.catalog>["forms"][number];

/**
 * Preenchimento da visita, em dois passos: o que foi feito e o check-out
 * (`VisitCheckout`). Cada resposta é salva no aparelho na hora.
 */
export function VisitForm({ visit, forms }: { visit: ServiceVisit; forms: readonly CatalogForm[] }) {
  const [step, setStep] = useState<"work" | "checkout">("work");
  // Depois de tentar o check-out, o que falta fica em vermelho nos dois passos.
  const [showProblems, setShowProblems] = useState(false);
  const checkout = step === "checkout";
  const backToWork = () => setStep("work");

  // No check-out, voltar leva ao preenchimento, e não para fora da visita.
  useFocusEffect(
    useCallback(() => {
      if (!checkout) return;
      const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
        setStep("work");
        return true;
      });
      return () => subscription.remove();
    }, [checkout])
  );

  return (
    <View style={styles.screen}>
      <Stack.Screen
        options={{
          title: checkout ? "Finalizar" : visitTitle(visit),
          headerLeft: checkout ? () => <BackButton onPress={backToWork} /> : undefined,
          gestureEnabled: !checkout,
        }}
      />
      {checkout ? (
        <VisitCheckout
          visit={visit}
          problems={showProblems ? visitProblems(visit) : null}
          onAttempt={() => setShowProblems(true)}
          onReview={backToWork}
        />
      ) : (
        <VisitWork visit={visit} forms={forms} showProblems={showProblems} onFinish={() => setStep("checkout")} />
      )}
    </View>
  );
}

function VisitWork({
  visit,
  forms,
  showProblems,
  onFinish,
}: {
  visit: ServiceVisit;
  forms: readonly CatalogForm[];
  showProblems: boolean;
  onFinish: () => void;
}) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const [discarding, setDiscarding] = useState(false);

  const { clientId } = visit;
  const change = (patch: Partial<ServiceVisit>) => updateVisit(clientId, (current) => ({ ...current, ...patch }));
  const answer = (questionId: string, next: VisitAnswer) =>
    updateVisit(clientId, (current) => ({ ...current, answers: { ...current.answers, [questionId]: next } }));

  const shown = showProblems ? visitProblems(visit) : null;
  const next = nextEquipment(visit);

  async function confirmDiscard() {
    setDiscarding(false);
    if (isVisitSending(clientId)) {
      toast.error("O check-in está sendo enviado. Espere um instante.");
      return;
    }
    router.back();
    await removeVisit(clientId).catch((error) => console.warn("Visita não foi apagada", error));
  }

  return (
    <>
      <KeyboardAwareScrollView
        bottomOffset={24}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={fieldContent}
      >
        <VisitProgress visit={visit} />
        <OfflineBanner detail="Continue preenchendo: tudo fica salvo no aparelho." />
        {visit.description ? (
          <Surface style={styles.task}>
            <Text style={[type.label, { color: colors.textSecondary }]}>O que fazer</Text>
            <Text style={[type.body, { color: colors.text }]}>{visit.description}</Text>
          </Surface>
        ) : null}

        {visit.pmoc ? <EquipmentList visit={visit} error={shown?.equipment} /> : null}

        {!visit.pmoc && !visit.formFixed && forms.length > 0 ? (
          <PickerField
            label="Formulário"
            value={visit.form?._id ?? null}
            options={forms.map((form) => ({ value: form._id, label: form.name }))}
            onChange={(formId) => {
              const form = forms.find((item) => item._id === formId);
              if (form) change({ form: toVisitForm(form) });
            }}
          />
        ) : null}
        {visit.form?.questions.map((question) => (
          <QuestionField
            key={question.id}
            clientId={clientId}
            question={question}
            answer={visit.answers[question.id]}
            error={shown?.questions[question.id]}
            onChange={(value) => answer(question.id, value)}
          />
        ))}
        {/* Sem lista nem formulário, o relato é o trabalho todo; senão, é uma observação do check-out. */}
        {reportRequired(visit) ? (
          <Field
            label="O que foi feito"
            value={visit.report ?? ""}
            onChangeText={(report) => change({ report })}
            multiline
            maxLength={8000}
            error={shown?.report}
          />
        ) : null}

        <FoundProblemList visit={visit} error={shown?.found} />

        {visit.checkInSent ? null : (
          <AppButton label="Descartar esta visita" variant="ghost" block onPress={() => setDiscarding(true)} />
        )}
      </KeyboardAwareScrollView>

      <View style={{ paddingBottom: insets.bottom + space.sm }}>
        <FootBar>
          {next ? (
            <BigAction
              label="Conferir próximo"
              onPress={() => router.push(`/os/visita/${clientId}/equipamento/${next._id}` as Href)}
            />
          ) : null}
          <BigAction
            label="Finalizar"
            size={next ? "md" : "lg"}
            variant={next ? "soft" : "primary"}
            onPress={onFinish}
          />
        </FootBar>
      </View>

      <ConfirmDialog
        open={discarding}
        title="Descartar esta visita?"
        description="O check-in e tudo o que foi preenchido saem do aparelho. Não dá para desfazer."
        confirmLabel="Descartar"
        destructive
        onConfirm={() => void confirmDiscard()}
        onCancel={() => setDiscarding(false)}
      />
    </>
  );
}

/** O avanço da visita: equipamentos conferidos, perguntas respondidas ou só a hora de chegada. */
function VisitProgress({ visit }: { visit: ServiceVisit }) {
  const now = useNow();
  const progress = checkedEquipment(visit) ?? answeredQuestions(visit);
  const arrival = `Check-in ${hourLabel(visit.checkIn.at)}${visit.checkIn.lat === undefined ? ", sem localização" : ""}`;
  return (
    <DeepCard style={styles.progress}>
      <View style={styles.progressTop}>
        <Text style={styles.count}>{progress ? `${progress.done} de ${progress.total}` : hourLabel(visit.checkIn.at)}</Text>
        <Text style={styles.number}>
          {visit.orderNumber ? formatServiceOrderNumber(visit.orderNumber) : SERVICE_ORDER_TYPE_LABELS[visit.type]}
        </Text>
      </View>
      {progress ? <DeepProgress done={progress.done} total={progress.total} /> : null}
      <Text style={styles.arrival}>
        {arrival} · {durationLabel(now - visit.checkIn.at)} no cliente
      </Text>
    </DeepCard>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  task: { gap: space.xs },
  progress: { gap: space.md },
  progressTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.md },
  count: { fontSize: 29, lineHeight: 35, fontFamily: fonts.heavy, color: colors.onDeep },
  number: { flexShrink: 1, fontSize: 18, lineHeight: 23, fontFamily: fonts.heavy, color: colors.onDeepSoft },
  arrival: { ...type.bodySm, color: colors.onDeepSoft },
});
