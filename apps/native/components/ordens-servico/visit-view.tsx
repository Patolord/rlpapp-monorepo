import { visitTitle } from "@rlpapp/shared/manutencao/sites";
import { useAuth } from "@clerk/expo";
import { Stack, useRouter, type Href } from "expo-router";
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";

import { VisitForm } from "@/components/ordens-servico/visit-form";
import { AppButton, Banner, EmptyState, LoadingState } from "@/components/ui";
import { CheckCircleIcon, CloudArrowUpIcon } from "@/lib/icons";
import { isVisitSending } from "@/lib/service-visit-sync";
import { colors, fieldContent } from "@/lib/field-theme";
import { defaultFormFor } from "@/lib/service-visit-form";
import { reopenVisit, requestVisitSync, updateVisit } from "@/lib/service-visits";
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
  const lateForm = visit && waitsForm && catalog ? defaultFormFor(catalog.forms, visit.type) : undefined;
  useEffect(() => {
    if (lateForm) updateVisit(clientId, (current) => (current.form ? current : { ...current, form: lateForm }));
  }, [clientId, lateForm]);

  if (visit === undefined) return <LoadingState />;
  if (visit === null) {
    return (
      <View style={styles.content}>
        <EmptyState
          tone="success"
          icon={<CheckCircleIcon size={28} color={colors.success} weight="fill" />}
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
    if (isVisitSending(clientId)) setSendingNow(true);
    else reopenVisit(clientId);
  }

  return (
    <View style={styles.content}>
      {/* O preenchimento troca o topo no check-out; aqui ele volta ao normal. */}
      <Stack.Screen options={{ title: visitTitle(visit), headerLeft: undefined, gestureEnabled: true }} />
      <Banner
        tone={visit.error ? "danger" : online ? "info" : "warning"}
        icon={<CloudArrowUpIcon size={26} color={visit.error ? colors.danger : online ? colors.primary : colors.warning} weight="fill" />}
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
  content: { flex: 1, ...fieldContent },
});
