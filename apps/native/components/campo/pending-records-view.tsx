import { visitTitle } from "@rlpapp/shared/manutencao/sites";
import { useAuth } from "@clerk/expo";
import { AlertTriangle, CheckCircle2, ClipboardCheck, Clock, CloudUpload, RotateCw, Trash2, Wrench } from "lucide-react-native";
import { useRouter, type Href } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { StatusBadge } from "@/components/engenharia/status-badge";
import { AppButton, Banner, ConfirmDialog, EmptyState, LoadingState, SectionTitle, Surface, useToast } from "@/components/ui";
import { getMaintenanceLogTypeLabel } from "@rlpapp/shared/engenharia/equipment";
import { SERVICE_ORDER_TYPE_LABELS } from "@rlpapp/shared/manutencao/serviceOrders";
import { removePendingRecord, requestOfflineSync, type PendingRecord } from "@/lib/offline-queue";
import { removePendingPunch, requestPunchSync, type PendingPunch } from "@/lib/punch-queue";
import { isVisitSending } from "@/lib/service-visit-sync";
import { removeVisit, requestVisitSync, visitPhotos, type ServiceVisit } from "@/lib/service-visits";
import { themedStyles, useTheme } from "@/lib/look";
import { space } from "@/lib/theme";
import { useOnline } from "@/lib/use-online";
import { usePendingPunches, usePendingRecords } from "@/lib/use-pending-records";
import { useServiceVisits } from "@/lib/use-service-visits";

type Discard =
  | { kind: "record"; id: string; label: string }
  | { kind: "punch"; id: string; label: string }
  | { kind: "visit"; id: string; label: string };

const DISCARD_TITLE: Record<Discard["kind"], string> = {
  record: "Descartar este registro?",
  punch: "Descartar esta marcação de ponto?",
  visit: "Descartar esta visita?",
};

function when(ts: number): string {
  return new Date(ts).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

/** Pendentes (ficha C11): o que foi salvo no aparelho e ainda não subiu. */
export function PendingRecordsView() {
  const { colors } = useTheme();
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const toast = useToast();
  const online = useOnline();
  const { userId } = useAuth();
  const records = usePendingRecords();
  const punches = usePendingPunches(userId);
  const visits = useServiceVisits(userId)?.filter((visit) => visit.finishedAt);
  const [discard, setDiscard] = useState<Discard | null>(null);

  function sendNow() {
    requestOfflineSync();
    requestPunchSync();
    requestVisitSync();
  }

  async function confirmDiscard() {
    if (!discard) return;
    if (discard.kind === "record") await removePendingRecord(discard.id);
    else if (discard.kind === "punch") await removePendingPunch(discard.id);
    else if (isVisitSending(discard.id)) toast.error("A visita está sendo enviada agora.");
    else await removeVisit(discard.id);
    setDiscard(null);
  }

  if (records === undefined || punches === undefined || visits === undefined) return <LoadingState />;
  const total = records.length + punches.length + visits.length;

  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 32 }]}>
        {total === 0 ? (
          <EmptyState
            tone="success"
            icon={<CheckCircle2 size={28} color={colors.success} />}
            title="Nada esperando sinal"
            description="Ordens de serviço, registros, cadastros e marcações de ponto feitos sem internet aparecem aqui até serem enviados."
            style={{ marginTop: space.xxl }}
          />
        ) : (
          <>
            <Banner
              tone={online ? "info" : "warning"}
              icon={<CloudUpload size={18} color={online ? colors.info : colors.warning} />}
              title={`${total} ${total === 1 ? "item salvo" : "itens salvos"} no aparelho`}
              detail={online ? "Envia sozinho em instantes. Se preferir, toque em Enviar agora." : "Sem internet agora. Envia sozinho quando o sinal voltar."}
            />
            <AppButton
              label="Enviar agora"
              block
              disabled={!online}
              icon={<CloudUpload size={18} color={online ? colors.onPrimary : colors.controlDisabledText} />}
              onPress={sendNow}
            />

            {visits.length > 0 ? (
              <View style={styles.group}>
                <SectionTitle title="Ordens de serviço" />
                {visits.map((visit) => (
                  <VisitCard
                    key={visit.clientId}
                    visit={visit}
                    online={online}
                    onOpen={() => router.push(`/os/visita/${visit.clientId}` as Href)}
                    onRetry={sendNow}
                    onDiscard={() => setDiscard({ kind: "visit", id: visit.clientId, label: `Visita em ${visitTitle(visit)}` })}
                  />
                ))}
              </View>
            ) : null}

            {records.length > 0 ? (
              <View style={styles.group}>
                <SectionTitle title="Registros de campo" />
                {records.map((record) => (
                  <RecordCard
                    key={record.id}
                    record={record}
                    online={online}
                    onRetry={sendNow}
                    onDiscard={() => setDiscard({ kind: "record", id: record.id, label: recordTitle(record) })}
                  />
                ))}
              </View>
            ) : null}

            {punches.length > 0 ? (
              <View style={styles.group}>
                <SectionTitle title="Marcações de ponto" />
                {punches.map((punch) => (
                  <PunchCard
                    key={punch.clientPunchId}
                    punch={punch}
                    online={online}
                    onRetry={sendNow}
                    onDiscard={() => setDiscard({ kind: "punch", id: punch.clientPunchId, label: `Ponto de ${when(punch.capturedAt)}` })}
                  />
                ))}
              </View>
            ) : null}
          </>
        )}
      </ScrollView>

      <ConfirmDialog
        open={discard !== null}
        title={DISCARD_TITLE[discard?.kind ?? "record"]}
        description={`${discard?.label ?? ""} sai do aparelho e não será enviado. Não dá para desfazer.`}
        confirmLabel="Descartar"
        destructive
        onConfirm={() => void confirmDiscard()}
        onCancel={() => setDiscard(null)}
      />
    </View>
  );
}

function recordTitle(record: PendingRecord): string {
  return record.kind === "equipment" ? "Cadastro de equipamento" : `Registro de ${getMaintenanceLogTypeLabel(record.logType)}`;
}

function CardActions({ error, online, onRetry, onDiscard }: { error?: string; online: boolean; onRetry: () => void; onDiscard: () => void }) {
  const { colors, type, face } = useTheme();
  const styles = useStyles();
  return (
    <>
      {error ? (
        <View style={styles.error}>
          <AlertTriangle size={16} color={colors.destructive} />
          <Text style={[type.bodySm, { color: colors.destructive, flex: 1 }]}>{error}</Text>
        </View>
      ) : null}
      <View style={styles.actions}>
        {error ? (
          <Pressable accessibilityRole="button" disabled={!online} onPress={onRetry} style={styles.action} hitSlop={6}>
            <RotateCw size={16} color={online ? colors.primary : colors.controlDisabledText} />
            <Text style={[type.label, { color: online ? colors.primary : colors.controlDisabledText, ...face.strong }]}>Tentar de novo</Text>
          </Pressable>
        ) : null}
        <Pressable accessibilityRole="button" onPress={onDiscard} style={styles.action} hitSlop={6}>
          <Trash2 size={16} color={colors.destructive} />
          <Text style={[type.label, { color: colors.destructive, ...face.strong }]}>Descartar</Text>
        </Pressable>
      </View>
    </>
  );
}

function RecordCard({ record, online, onRetry, onDiscard }: { record: PendingRecord; online: boolean; onRetry: () => void; onDiscard: () => void }) {
  const { colors, type } = useTheme();
  const styles = useStyles();
  const projectName = record.kind === "equipment" ? record.projectName : undefined;
  const meta = [
    `Etiqueta ${record.qrToken}`,
    projectName,
    `${record.photos.length} ${record.photos.length === 1 ? "foto" : "fotos"}`,
    when(record.createdAt),
  ].filter(Boolean);
  return (
    <Surface style={styles.card}>
      <View style={styles.head}>
        <View style={styles.tile}>
          <Wrench size={18} color={colors.primary} />
        </View>
        <Text style={[type.bodyStrong, styles.title]} numberOfLines={2}>
          {recordTitle(record)}
        </Text>
        <StatusBadge status={record.status} />
      </View>
      <Text style={styles.meta}>{meta.join(" · ")}</Text>
      <CardActions error={record.error} online={online} onRetry={onRetry} onDiscard={onDiscard} />
    </Surface>
  );
}

function VisitCard({
  visit,
  online,
  onOpen,
  onRetry,
  onDiscard,
}: {
  visit: ServiceVisit;
  online: boolean;
  onOpen: () => void;
  onRetry: () => void;
  onDiscard: () => void;
}) {
  const { colors, type } = useTheme();
  const styles = useStyles();
  const photos = visitPhotos(visit).length;
  const meta = [
    SERVICE_ORDER_TYPE_LABELS[visit.type],
    when(visit.checkIn.at),
    photos > 0 ? `${photos} ${photos === 1 ? "foto" : "fotos"}` : null,
  ].filter(Boolean);
  return (
    <Surface style={styles.card}>
      <View style={styles.head}>
        <View style={styles.tile}>
          <ClipboardCheck size={18} color={colors.primary} />
        </View>
        <Text style={[type.bodyStrong, styles.title]} numberOfLines={2}>
          {visitTitle(visit)}
        </Text>
      </View>
      <Text style={styles.meta}>{meta.join(" · ")}</Text>
      {visit.error ? <AppButton label="Abrir e corrigir" variant="secondary" size="sm" onPress={onOpen} /> : null}
      <CardActions error={visit.error} online={online} onRetry={onRetry} onDiscard={onDiscard} />
    </Surface>
  );
}

function PunchCard({ punch, online, onRetry, onDiscard }: { punch: PendingPunch; online: boolean; onRetry: () => void; onDiscard: () => void }) {
  const { colors, type } = useTheme();
  const styles = useStyles();
  const meta = [when(punch.capturedAt), punch.photoUri ? "com foto" : null, punch.latitude !== undefined ? "com localização" : null].filter(Boolean);
  return (
    <Surface style={styles.card}>
      <View style={styles.head}>
        <View style={styles.tile}>
          <Clock size={18} color={colors.primary} />
        </View>
        <Text style={[type.bodyStrong, styles.title]}>Marcação de ponto</Text>
      </View>
      <Text style={styles.meta}>{meta.join(" · ")}</Text>
      <CardActions error={punch.error} online={online} onRetry={onRetry} onDiscard={onDiscard} />
    </Surface>
  );
}

const useStyles = themedStyles(({ colors, radius, type }) => ({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: space.screen, gap: space.lg },
  group: { gap: space.sm },
  card: { gap: space.sm },
  head: { flexDirection: "row", alignItems: "center", gap: space.md },
  tile: { width: 36, height: 36, borderRadius: radius.sm, backgroundColor: colors.primarySoft, alignItems: "center", justifyContent: "center" },
  title: { flex: 1, color: colors.text },
  meta: { ...type.bodySm, color: colors.textSecondary },
  error: { flexDirection: "row", gap: space.sm, alignItems: "flex-start", backgroundColor: colors.dangerSoft, borderRadius: radius.sm, padding: space.md },
  actions: { flexDirection: "row", justifyContent: "flex-end", gap: space.xl, paddingTop: space.xs },
  action: { flexDirection: "row", alignItems: "center", gap: space.xs, minHeight: 32 },
}));
