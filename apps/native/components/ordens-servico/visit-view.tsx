import { useAuth } from "@clerk/expo";
import { useRouter, type Href } from "expo-router";
import { CheckCircle2, CloudUpload } from "lucide-react-native";
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";

import { VisitForm } from "@/components/ordens-servico/visit-form";
import { AppButton, Banner, EmptyState, LoadingState } from "@/components/ui";
import { isVisitSending } from "@/lib/service-visit-sync";
import { formForOrder } from "@/lib/service-visit-form";
import { reopenVisit, requestVisitSync, updateVisit } from "@/lib/service-visits";
import { colors, space, tone } from "@/lib/theme";
import { useFieldCatalog } from "@/lib/use-field-orders";
import { useOnline } from "@/lib/use-online";
import { useServiceVisit } from "@/lib/use-service-visits";

/** Visita deste aparelho: preenchimento, espera do envio ou o aviso de que já foi. */
export function VisitView({ clientId }: { clientId: string }) {
  const router = useRouter();
  const online = useOnline();
  const { userId } = useAuth();
  const visit = useServiceVisit(userId, clientId);
  const { data: catalog } = useFieldCatalog();
  const [sendingNow, setSendingNow] = useState(false);

  // O check-in pode vir antes de o aparelho baixar os formulários: entra assim que chegam.
  const waitsForm = Boolean(visit && !visit.form && !visit.pmoc && !visit.report);
  const lateForm =
    visit && waitsForm && catalog ? formForOrder(catalog.forms, visit.type, visit.formId) : undefined;
  useEffect(() => {
    if (lateForm) updateVisit(clientId, (current) => (current.form ? current : { ...current, form: lateForm }));
  }, [clientId, lateForm]);

  if (visit === undefined) return <LoadingState />;
  if (visit === null) {
    return (
      <View style={styles.content}>
        <EmptyState
          tone="success"
          icon={<CheckCircle2 size={26} color={colors.success} />}
          title="Visita enviada"
          description="O escritório já recebeu esta visita. Ela aparece em Concluídas."
          actionLabel="Voltar"
          onAction={() => (router.canGoBack() ? router.back() : router.replace("/" as Href))}
        />
      </View>
    );
  }
  if (!visit.finishedAt) return <VisitForm visit={visit} forms={catalog?.forms ?? []} />;

  function handleReopen() {
    if (!visit || isVisitSending(clientId)) {
      setSendingNow(true);
      return;
    }
    const current = visit.form ? formForOrder(catalog?.forms ?? [], visit.type, visit.form._id) : undefined;
    reopenVisit(clientId, current);
  }

  return (
    <View style={styles.content}>
      <Banner
        tone={visit.error ? "danger" : online ? "info" : "warning"}
        icon={<CloudUpload size={18} color={visit.error ? tone.danger.fg : online ? tone.info.fg : tone.warning.fg} />}
        title={visit.error ? "A visita não foi aceita" : online ? "Enviando a visita" : "Visita salva no aparelho"}
        detail={visit.error ?? (online ? "Leva alguns instantes, conforme o número de fotos." : "Envia sozinha quando o sinal voltar.")}
      />
      {sendingNow ? <Banner tone="info" title="Envio em andamento" detail="Espere terminar para poder corrigir." /> : null}
      {visit.error ? <AppButton label="Tentar de novo" block disabled={!online} onPress={requestVisitSync} /> : null}
      <AppButton label="Corrigir o preenchimento" variant="secondary" block onPress={handleReopen} />
    </View>
  );
}

const styles = StyleSheet.create({
  content: { flex: 1, padding: space.screen, gap: space.lg },
});
