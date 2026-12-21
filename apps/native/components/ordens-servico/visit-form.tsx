import type { api } from "@rlpapp/backend/convex/_generated/api";
import { hasChecksDue } from "@rlpapp/shared/manutencao/pmoc";
import {
  formatServiceOrderNumber,
  SERVICE_ORDER_OUTCOME_LABELS,
  SERVICE_ORDER_TYPE_LABELS,
  type ServiceOrderOutcome,
} from "@rlpapp/shared/manutencao/serviceOrders";
import type { FunctionReturnType } from "convex/server";
import { useRouter } from "expo-router";
import { AlertTriangle, LogOut } from "lucide-react-native";
import { useState } from "react";
import { StyleSheet, Text } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { OfflineBanner } from "@/components/campo/offline-banner";
import { EquipmentList } from "@/components/ordens-servico/equipment-list";
import { QuestionField } from "@/components/ordens-servico/question-field";
import { SignatureField } from "@/components/ordens-servico/signature-field";
import { AppButton, Banner, ChoiceGroup, ConfirmDialog, Field, PickerField, SectionTitle, Surface, useToast } from "@/components/ui";
import { getErrorMessage } from "@/lib/errors";
import { dateTimeLabel } from "@/lib/service-order-agenda";
import { hasProblems, toVisitForm, uncheckedEquipment, visitProblems } from "@/lib/service-visit-form";
import { isVisitSending } from "@/lib/service-visit-sync";
import { finishVisit, removeVisit, updateVisit, type ServiceVisit, type VisitAnswer } from "@/lib/service-visits";
import { colors, space, tone, type } from "@/lib/theme";
import { useOnline } from "@/lib/use-online";
import { readVisitPoint } from "@/lib/visit-point";

type CatalogForm = FunctionReturnType<typeof api.serviceOrdersField.catalog>["forms"][number];

const OUTCOMES: ServiceOrderOutcome[] = ["done", "pending", "return_needed"];

/** Preenchimento da visita. Cada resposta é salva no aparelho na hora. */
export function VisitForm({ visit, forms }: { visit: ServiceVisit; forms: readonly CatalogForm[] }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const online = useOnline();
  const [showProblems, setShowProblems] = useState(false);
  const [confirming, setConfirming] = useState<null | "finish" | "discard">(null);
  const [finishing, setFinishing] = useState(false);

  const { clientId } = visit;
  const change = (patch: Partial<ServiceVisit>) => updateVisit(clientId, (current) => ({ ...current, ...patch }));
  const answer = (questionId: string, next: VisitAnswer) =>
    updateVisit(clientId, (current) => ({ ...current, answers: { ...current.answers, [questionId]: next } }));

  const problems = visitProblems(visit);
  const blocked = hasProblems(problems);
  const shown = showProblems ? problems : null;
  const pending = visit.outcome === "pending" || visit.outcome === "return_needed";
  const unchecked = uncheckedEquipment(visit);
  const reportRequired = visit.pmoc ? !hasChecksDue(visit.pmoc.activities, visit.pmoc.equipment) : !visit.form;

  function handleFinish() {
    setShowProblems(true);
    if (blocked) toast.error("Falta preencher o que está em vermelho.");
    else setConfirming("finish");
  }

  async function confirmFinish() {
    setFinishing(true);
    try {
      await finishVisit(clientId, await readVisitPoint());
      if (online) toast.success("Check-out feito. A visita está sendo enviada.");
      else toast.offline();
      router.back();
    } catch (error) {
      toast.error(getErrorMessage(error, "O aparelho não conseguiu salvar a visita. Libere espaço e tente de novo."));
    } finally {
      setFinishing(false);
      setConfirming(null);
    }
  }

  async function confirmDiscard() {
    setConfirming(null);
    if (isVisitSending(clientId)) {
      toast.error("O check-in está sendo enviado. Espere um instante.");
      return;
    }
    router.back();
    await removeVisit(clientId).catch((error) => console.warn("Visita não foi apagada", error));
  }

  return (
    <KeyboardAwareScrollView
      bottomOffset={24}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space.xxl }]}
    >
      <Surface style={styles.head}>
        <Text style={[type.heading, { color: colors.text }]}>{visit.customerName}</Text>
        <Text style={styles.meta}>
          {[visit.orderNumber ? formatServiceOrderNumber(visit.orderNumber) : null, SERVICE_ORDER_TYPE_LABELS[visit.type]]
            .filter(Boolean)
            .join(" · ")}
        </Text>
        {visit.address ? <Text style={styles.meta}>{visit.address}</Text> : null}
        <Text style={styles.meta}>
          Check-in em {dateTimeLabel(visit.checkIn.at)}
          {visit.checkIn.lat === undefined ? ", sem localização" : ""}
        </Text>
        {visit.description ? <Text style={[type.body, { color: colors.text }]}>{visit.description}</Text> : null}
      </Surface>

      <OfflineBanner detail="Continue preenchendo: tudo fica salvo no aparelho." />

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
          onChange={(next) => answer(question.id, next)}
        />
      ))}

      <Field
        label={reportRequired ? "O que foi feito" : "Observações (opcional)"}
        value={visit.report ?? ""}
        onChangeText={(report) => change({ report })}
        multiline
        maxLength={8000}
        error={shown?.report}
      />

      <SectionTitle title="Encerramento" style={styles.section} />
      <ChoiceGroup
        label="Como a visita terminou?"
        value={visit.outcome ?? null}
        columns={1}
        options={OUTCOMES.map((value) => ({ value, label: SERVICE_ORDER_OUTCOME_LABELS[value] }))}
        onChange={(outcome) => change({ outcome })}
        error={shown?.outcome}
      />
      {pending ? (
        <Field
          label="O que ficou pendente?"
          value={visit.pendingNote ?? ""}
          onChangeText={(pendingNote) => change({ pendingNote })}
          multiline
          maxLength={1000}
          helper="O escritório recebe um aviso com este texto."
          error={shown?.pendingNote}
        />
      ) : null}
      <SignatureField
        label="Assinatura do cliente"
        askName
        signature={visit.customerSignature}
        onChange={(customerSignature) => change({ customerSignature })}
      />
      <SignatureField
        label="Sua assinatura"
        signature={visit.technicianSignature}
        onChange={(technicianSignature) => change({ technicianSignature })}
      />

      {shown && blocked ? (
        <Banner
          tone="danger"
          icon={<AlertTriangle size={18} color={tone.danger.fg} />}
          title="Ainda não dá para fazer o check-out"
          detail={problemSummary(Object.keys(problems.questions).length, problems.photos ?? problems.equipment)}
        />
      ) : null}
      <AppButton
        label="Fazer check-out"
        block
        icon={<LogOut size={18} color={colors.onPrimary} />}
        onPress={handleFinish}
      />
      {visit.checkInSent ? null : (
        <AppButton label="Descartar esta visita" variant="danger" block onPress={() => setConfirming("discard")} />
      )}

      <ConfirmDialog
        open={confirming === "finish"}
        title="Fazer o check-out?"
        description={[
          unchecked > 0
            ? `${unchecked} ${unchecked === 1 ? "equipamento ficou" : "equipamentos ficaram"} sem conferir.`
            : null,
          visit.customerSignature ? null : "O cliente não assinou.",
          "Depois de enviada, a visita não pode mais ser alterada pelo app.",
        ]
          .filter(Boolean)
          .join(" ")}
        confirmLabel="Check-out"
        busy={finishing}
        onConfirm={() => void confirmFinish()}
        onCancel={() => setConfirming(null)}
      />
      <ConfirmDialog
        open={confirming === "discard"}
        title="Descartar esta visita?"
        description="O check-in e tudo o que foi preenchido saem do aparelho. Não dá para desfazer."
        confirmLabel="Descartar"
        destructive
        onConfirm={() => void confirmDiscard()}
        onCancel={() => setConfirming(null)}
      />
    </KeyboardAwareScrollView>
  );
}

function problemSummary(unanswered: number, other: string | undefined): string {
  if (other) return `${other}.`;
  if (unanswered === 0) return "Confira os campos em vermelho.";
  return unanswered === 1 ? "Falta responder 1 pergunta." : `Falta responder ${unanswered} perguntas.`;
}

const styles = StyleSheet.create({
  content: { padding: space.screen, gap: space.xl },
  head: { gap: space.xs },
  meta: { ...type.bodySm, color: colors.textSecondary },
  section: { paddingHorizontal: 0, paddingTop: space.sm, paddingBottom: 0 },
});
