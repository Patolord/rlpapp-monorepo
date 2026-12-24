import { api } from "@rlpapp/backend/convex/_generated/api";
import {
  LIVE_LOCATION_NOTICE,
  LIVE_LOCATION_NOTICE_VERSION,
  LIVE_LOCATION_OFF_LABEL,
} from "@rlpapp/shared/rh/liveLocation";
import { useMutation, useQuery } from "convex/react";
import Constants from "expo-constants";
import { MapPin } from "lucide-react-native";
import { useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";

import { LocationNoticeSheet } from "@/components/ponto/location-notice-sheet";
import { LocationSharingBoundary } from "@/components/ponto/location-sharing-boundary";
import { AppButton, Pill, Surface, useToast } from "@/components/ui";
import { toBrtTimeLabel } from "@/lib/brt-date";
import { getErrorMessage } from "@/lib/errors";
import {
  requestLocationSharingPermission,
  retryLocationSharing,
  type LocalOffReason,
  type LocationSharingOffReason,
} from "@/lib/location-sharing";
import { themedStyles, useTheme } from "@/lib/look";
import { space } from "@/lib/theme";
import { useLocationSharingState } from "@/lib/use-location-sharing";
import { useOnline } from "@/lib/use-online";

/** Motivos do aparelho (os do servidor vêm de `LIVE_LOCATION_OFF_LABEL`). */
const LOCAL_OFF_LABEL: Record<LocalOffReason, string> = {
  permission: "Permita o acesso à localização do aparelho para compartilhar a posição em serviço.",
  notifications:
    "Ative as notificações do app: é o aviso fixo que mostra quando a sua localização é compartilhada.",
  location_off: "A localização do aparelho está desligada: sua posição não é compartilhada.",
  ended: "O compartilhamento foi encerrado neste aparelho.",
  unavailable: "Não foi possível iniciar o compartilhamento neste aparelho.",
};

function offLabel(reason: LocationSharingOffReason): string {
  return reason in LOCAL_OFF_LABEL
    ? LOCAL_OFF_LABEL[reason as LocalOffReason]
    : LIVE_LOCATION_OFF_LABEL[reason as keyof typeof LIVE_LOCATION_OFF_LABEL];
}

type Action = { label: string; onPress: () => void };

/** O que a pessoa pode fazer quando o aparelho é o motivo de não compartilhar. */
function offAction(reason: LocationSharingOffReason): Action | null {
  if (reason === "permission" || reason === "notifications") {
    return {
      label: reason === "permission" ? "Permitir localização" : "Ativar notificações",
      onPress: () => void requestLocationSharingPermission(reason).then(retryLocationSharing),
    };
  }
  if (reason === "location_off" || reason === "ended" || reason === "unavailable") {
    return { label: "Tentar de novo", onPress: retryLocationSharing };
  }
  return null;
}

/**
 * Localização em serviço na tela de ponto, só para quem o RH ligou o recurso:
 * mostra se a posição está sendo compartilhada (desde quando e até quando) ou
 * por que não está, e reabre o aviso. É só informação: nada aqui muda a
 * marcação de ponto.
 */
export function LocationSharingCard({ inService }: { inService: boolean }) {
  return (
    <LocationSharingBoundary>
      <Card inService={inService} />
    </LocationSharingBoundary>
  );
}

function Card({ inService }: { inService: boolean }) {
  const { colors, type } = useTheme();
  const styles = useStyles();
  const toast = useToast();
  const online = useOnline();
  const state = useLocationSharingState();
  const mine = useQuery(api.timeClockLocation.getMine, {});
  const acknowledge = useMutation(api.timeClockLocation.acknowledgeNotice);
  const [noticeOpen, setNoticeOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sharing = state.status === "sharing" ? state : null;
  if (!sharing && !mine?.enabled) return null;

  const acknowledgedAt = mine?.acknowledgedAt ?? null;
  // O servidor já está numa versão do aviso que este app ainda não tem.
  const outdated = mine !== undefined && mine.noticeVersion !== LIVE_LOCATION_NOTICE_VERSION;
  const noticePending = mine !== undefined && acknowledgedAt === null && !outdated;

  function openNotice() {
    setError(null);
    setNoticeOpen(true);
  }

  async function handleAcknowledge() {
    if (!online) {
      setError("Sem conexão. Tente de novo quando o sinal voltar.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await acknowledge({
        version: LIVE_LOCATION_NOTICE_VERSION,
        deviceModel: `${Platform.OS} ${Constants.deviceName ?? ""}`.trim(),
        appVersion: Constants.expoConfig?.version ?? undefined,
      });
      setNoticeOpen(false);
      toast.success("Ciência registrada.");
    } catch (err) {
      setError(getErrorMessage(err, "Não foi possível registrar a ciência. Tente de novo."));
    } finally {
      setSaving(false);
    }
  }

  let text: string;
  let detail: string | null = null;
  let action: Action | null = null;
  if (sharing) {
    text = `Compartilhando desde ${toBrtTimeLabel(sharing.startedAt)}. Para sozinho às ${toBrtTimeLabel(sharing.expiresAt)}, ou antes, quando você marcar o almoço ou a saída.`;
    const lastCapturedAt =
      mine?.sharing?.startedAt === sharing.startedAt ? mine.sharing.lastCapturedAt : null;
    detail = lastCapturedAt
      ? `Última posição enviada às ${toBrtTimeLabel(lastCapturedAt)}.`
      : null;
  } else if (outdated) {
    text = "O aviso de localização em serviço mudou. Atualize o app para ler a versão atual.";
  } else if (noticePending) {
    text = LIVE_LOCATION_OFF_LABEL.notice_pending;
    action = { label: "Ler aviso", onPress: openNotice };
  } else if (!inService) {
    text = LIVE_LOCATION_OFF_LABEL.not_in_service;
  } else if (state.status === "off" && state.reason) {
    text = offLabel(state.reason);
    action = offAction(state.reason);
  } else if (!online) {
    text = "Sem conexão: o compartilhamento começa quando o sinal voltar.";
  } else {
    text = "Iniciando o compartilhamento…";
  }

  return (
    <Surface style={styles.card}>
      <View style={styles.header}>
        <View style={styles.icon}>
          <MapPin size={18} color={colors.primary} />
        </View>
        <Text style={[type.heading, { color: colors.text, flex: 1 }]}>
          {LIVE_LOCATION_NOTICE.title}
        </Text>
        <Pill
          label={sharing ? "Compartilhando" : "Desligada"}
          tone={sharing ? "success" : "neutral"}
          style={{ alignSelf: "center" }}
        />
      </View>
      <Text style={[type.bodySm, { color: colors.text }]}>{text}</Text>
      {detail ? (
        <Text style={[type.caption, { color: colors.textSecondary }]}>{detail}</Text>
      ) : null}
      {action ? (
        <AppButton label={action.label} variant="secondary" size="sm" onPress={action.onPress} />
      ) : null}
      {noticePending ? null : (
        <Pressable onPress={openNotice} hitSlop={8} accessibilityRole="button">
          <Text style={[type.label, { color: colors.primary }]}>Ver aviso</Text>
        </Pressable>
      )}

      <LocationNoticeSheet
        open={noticeOpen}
        onClose={() => setNoticeOpen(false)}
        acknowledgedAt={acknowledgedAt}
        onAcknowledge={noticePending ? () => void handleAcknowledge() : undefined}
        saving={saving}
        error={error}
      />
    </Surface>
  );
}

const useStyles = themedStyles(({ colors }) => ({
  card: { gap: space.md },
  header: { flexDirection: "row", alignItems: "center", gap: space.sm },
  icon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.primarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
}));
