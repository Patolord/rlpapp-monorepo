import { SERVICE_ORDER_OUTCOME_LABELS, type ServiceOrderOutcome } from "@rlpapp/shared/manutencao/serviceOrders";
import { useRouter } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BigAction, BigRow, FootBar, IconBox, StepMark, type FieldIcon } from "@/components/campo/field-ui";
import { OfflineBanner } from "@/components/campo/offline-banner";
import { SignatureField } from "@/components/ordens-servico/signature-field";
import { Banner, ChoiceGroup, ConfirmDialog, Field, useToast } from "@/components/ui";
import { getErrorMessage } from "@/lib/errors";
import { colors, fieldContent, fonts, space } from "@/lib/field-theme";
import { foundProblems } from "@/lib/found-problems";
import { CameraIcon, ClipboardTextIcon, SignOutIcon, SnowflakeIcon, WarningIcon } from "@/lib/icons";
import {
  answeredQuestions,
  checkedEquipment,
  hasProblems,
  reportRequired,
  uncheckedEquipment,
  visitProblems,
  type VisitProblems,
} from "@/lib/service-visit-form";
import { finishVisit, updateVisit, visitPhotos, type ServiceVisit } from "@/lib/service-visits";
import { useOnline } from "@/lib/use-online";
import { readVisitPoint } from "@/lib/visit-point";

const OUTCOMES: ServiceOrderOutcome[] = ["done", "pending", "return_needed"];

/** Segundo passo da visita: o resumo do que foi feito, como terminou, as assinaturas e o check-out. */
export function VisitCheckout({
  visit,
  problems: shown,
  onAttempt,
  onReview,
}: {
  visit: ServiceVisit;
  /** O que mostrar em vermelho; `null` até a primeira tentativa. */
  problems: VisitProblems | null;
  onAttempt: () => void;
  /** Volta ao preenchimento. */
  onReview: () => void;
}) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const online = useOnline();
  const [confirming, setConfirming] = useState(false);
  const [finishing, setFinishing] = useState(false);

  const { clientId } = visit;
  const change = (patch: Partial<ServiceVisit>) => updateVisit(clientId, (current) => ({ ...current, ...patch }));
  const pending = visit.outcome === "pending" || visit.outcome === "return_needed";
  const unchecked = uncheckedEquipment(visit);
  const equipment = checkedEquipment(visit);
  const questions = answeredQuestions(visit);
  const unanswered = shown ? Object.keys(shown.questions).length : 0;
  const photos = visitPhotos(visit).length;
  const found = foundProblems(visit).length;

  function handleFinish() {
    onAttempt();
    if (hasProblems(visitProblems(visit))) toast.error("Falta preencher o que está em vermelho.");
    else setConfirming(true);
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
      setConfirming(false);
    }
  }

  return (
    <>
      <KeyboardAwareScrollView
        bottomOffset={24}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={fieldContent}
      >
        <OfflineBanner detail="O check-out fica salvo no aparelho e envia sozinho quando o sinal voltar." />

        {equipment ? (
          <SummaryRow
            icon={SnowflakeIcon}
            title="Equipamentos"
            value={equipment.done === equipment.total ? `${equipment.total}` : `${equipment.done} de ${equipment.total}`}
            done={equipment.done === equipment.total}
            missing={Boolean(shown?.equipment)}
            onPress={onReview}
          />
        ) : null}
        {questions ? (
          <SummaryRow
            icon={ClipboardTextIcon}
            title="Formulário"
            value={questions.done === questions.total ? "" : `${questions.done} de ${questions.total}`}
            done={questions.done === questions.total}
            missing={unanswered > 0}
            onPress={onReview}
          />
        ) : null}
        {reportRequired(visit) ? (
          <SummaryRow
            icon={ClipboardTextIcon}
            title="O que foi feito"
            value=""
            done={Boolean(visit.report?.trim())}
            missing={Boolean(shown?.report)}
            onPress={onReview}
          />
        ) : null}
        {found > 0 ? (
          <SummaryRow
            icon={WarningIcon}
            title="Problemas a reparar"
            value={String(found)}
            done={!shown?.found}
            missing={Boolean(shown?.found)}
            onPress={onReview}
          />
        ) : null}
        <SummaryRow
          icon={CameraIcon}
          title="Fotos"
          value={String(photos)}
          done={photos > 0 && !shown?.photos}
          missing={Boolean(shown?.photos)}
          onPress={onReview}
        />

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
        {reportRequired(visit) ? null : (
          <Field
            label="Observações (opcional)"
            value={visit.report ?? ""}
            onChangeText={(report) => change({ report })}
            multiline
            maxLength={8000}
          />
        )}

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

        {shown && hasProblems(shown) ? (
          <Banner
            tone="danger"
            icon={<WarningIcon size={24} color={colors.danger} weight="fill" />}
            title="Ainda não dá para fazer o check-out"
            detail={problemSummary(unanswered, shown.photos ?? shown.equipment ?? shown.found)}
          />
        ) : null}
      </KeyboardAwareScrollView>

      <View style={{ paddingBottom: insets.bottom + space.sm }}>
        <FootBar>
          <BigAction label="Fazer check-out" icon={SignOutIcon} onPress={handleFinish} />
        </FootBar>
      </View>

      <ConfirmDialog
        open={confirming}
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
        onCancel={() => setConfirming(false)}
      />
    </>
  );
}

function SummaryRow({
  icon,
  title,
  value,
  done,
  missing,
  onPress,
}: {
  icon: FieldIcon;
  title: string;
  value: string;
  done: boolean;
  missing: boolean;
  onPress: () => void;
}) {
  const state = missing ? "late" : done ? "done" : "plain";
  const color = missing ? colors.danger : done ? colors.success : colors.textSecondary;
  return (
    <BigRow
      state={state}
      leading={<IconBox icon={icon} size={50} tone={missing ? "danger" : done ? "success" : "info"} onSurface={state !== "plain"} />}
      title={title}
      trailing={
        <View style={styles.trailing}>
          {value ? <Text style={[styles.value, { color }]}>{value}</Text> : null}
          <StepMark state={done && !missing ? "done" : "todo"} color={missing ? colors.danger : undefined} />
        </View>
      }
      onPress={onPress}
    />
  );
}

function problemSummary(unanswered: number, other: string | undefined): string {
  if (other) return `${other}.`;
  if (unanswered === 0) return "Confira os campos em vermelho.";
  return unanswered === 1 ? "Falta responder 1 pergunta." : `Falta responder ${unanswered} perguntas.`;
}

const styles = StyleSheet.create({
  trailing: { flexDirection: "row", alignItems: "center", gap: space.lg },
  value: { fontSize: 22, lineHeight: 28, fontFamily: fonts.heavy },
});
