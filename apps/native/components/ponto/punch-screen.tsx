import { sharesLocationWhen } from "@rlpapp/shared/rh/liveLocation";
import { useRouter, type Href } from "expo-router";
import { Camera, CheckCircle2, Clock, CloudOff, MapPin, RefreshCw, WifiOff } from "lucide-react-native";
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { LocationSharingCard } from "@/components/ponto/location-sharing-card";
import { PunchDialogs } from "@/components/ponto/punch-dialogs";
import { PendingPunchList, TodayPunchList } from "@/components/ponto/punch-lists";
import { PunchUnavailable } from "@/components/ponto/punch-unavailable";
import { ServerClockCaption } from "@/components/ponto/server-clock-caption";
import { TodaySlots } from "@/components/ponto/today-slots";
import { usePunch } from "@/components/ponto/use-punch";
import { AppButton, Banner, LoadingState, Pill, Surface } from "@/components/ui";
import { formatDateKey, toBrtClockLabel } from "@/lib/brt-date";
import { colors, radius, space, tone, type } from "@/lib/theme";
import { cacheTimeLabel } from "@/lib/use-cached-query";

/** Marcação de ponto de quem usa a área do escritório, em passos numerados. */
export function PunchScreen() {
  const router = useRouter();
  const punch = usePunch();
  const { context, fromCache, cachedAt, online, serverClock, now, today, day, pending } = punch;
  const { photo, photoExpired, photoSecondsLeft, location, worksite, sending } = punch;

  if (!context?.allowed) return <PunchUnavailable context={context} online={online} />;
  const { rules } = context;

  const steps = [
    rules?.photoRequired ? "foto" : null,
    rules?.locationRequired ? "local" : null,
    "registrar",
  ].filter(Boolean);
  const stepNumber = (step: string) => steps.indexOf(step) + 1;

  return (
    <View style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {fromCache && !online ? (
          <Banner
            tone="warning"
            icon={<WifiOff size={18} color={colors.warning} />}
            title={cachedAt ? `Sem conexão · dados de ${cacheTimeLabel(cachedAt)}` : "Sem conexão · dados salvos no aparelho"}
            detail="A marcação fica salva no aparelho e sobe quando o sinal voltar."
          />
        ) : null}
        <Surface style={styles.clockCard}>
          <Text style={[type.caption, { color: colors.textSecondary }]}>
            {context.personName}
          </Text>
          <Text style={styles.clock}>{toBrtClockLabel(now)}</Text>
          <Text style={[type.bodySm, { color: colors.textSecondary }]}>
            {formatDateKey(today)} · Horário de Brasília
          </Text>
          <ServerClockCaption state={serverClock} />
          {!online ? (
            <Pill label="Sem conexão" tone="warning" icon={<CloudOff size={12} color={tone.warning.fg} />} />
          ) : null}
        </Surface>

        {/* Foto */}
        <Surface style={styles.stepCard}>
          <StepHeader
            number={rules?.photoRequired ? stepNumber("foto") : null}
            title={rules?.photoRequired ? "Capture sua foto" : "Foto (opcional)"}
            icon={<Camera size={18} color={colors.primary} />}
          />
          <View style={styles.photoRow}>
            <View style={styles.photoBox}>
              {photo ? (
                <Image source={{ uri: photo.uri }} style={styles.photo} />
              ) : (
                <Camera size={28} color={colors.textMuted} />
              )}
            </View>
            <View style={{ flex: 1, gap: space.sm }}>
              {photo ? (
                photoExpired ? (
                  <Text style={[type.bodySm, { color: colors.danger }]}>
                    Foto expirada, tire uma nova foto para registrar o ponto.
                  </Text>
                ) : (
                  <Text style={[type.bodySm, { color: colors.textSecondary }]}>
                    Foto expira em {Math.floor(photoSecondsLeft / 60)}:
                    {String(photoSecondsLeft % 60).padStart(2, "0")}
                  </Text>
                )
              ) : (
                <Text style={[type.bodySm, { color: colors.textSecondary }]}>
                  A foto é tirada na hora, com a câmera frontal.
                </Text>
              )}
              <AppButton
                label={photo ? "Nova foto" : "Tirar foto"}
                variant="secondary"
                size="sm"
                trailing={null}
                icon={<Camera size={18} color={colors.text} />}
                onPress={punch.openCamera}
              />
            </View>
          </View>
        </Surface>

        {/* Localização */}
        {rules?.locationRequired ? (
          <Surface style={styles.stepCard}>
            <StepHeader
              number={stepNumber("local")}
              title="Confirme seu local"
              icon={<MapPin size={18} color={colors.primary} />}
            />
            {location.status === "loading" || location.status === "idle" ? (
              <LoadingState message="Obtendo localização…" style={{ paddingVertical: space.md }} />
            ) : location.status === "error" ? (
              <View style={{ gap: space.sm }}>
                <Text style={[type.bodySm, { color: colors.danger }]}>{location.message}</Text>
                <AppButton
                  label="Tentar novamente"
                  variant="secondary"
                  size="sm"
                  trailing={null}
                  icon={<RefreshCw size={16} color={colors.text} />}
                  onPress={punch.refreshLocation}
                />
              </View>
            ) : (
              <View style={{ gap: space.sm }}>
                <View style={styles.inlineRow}>
                  <CheckCircle2 size={16} color={colors.success} />
                  <Text style={[type.bodySm, { color: colors.text }]}>
                    Localização obtida
                    {location.position.accuracyMeters
                      ? ` (±${Math.round(location.position.accuracyMeters)} m)`
                      : ""}
                  </Text>
                </View>
                {worksite ? (
                  <Pill
                    label={
                      worksite.inside
                        ? `Na obra ${worksite.worksite.name}`
                        : `A ${worksite.distanceMeters} m de ${worksite.worksite.name}`
                    }
                    tone={worksite.inside ? "success" : "warning"}
                  />
                ) : (
                  <Text style={[type.caption, { color: colors.textSecondary }]}>
                    Nenhuma obra cadastrada com cerca.
                  </Text>
                )}
                <Text style={[type.caption, { color: colors.textMuted }]}>
                  {location.position.latitude.toFixed(6)}, {location.position.longitude.toFixed(6)}
                </Text>
                <Pressable onPress={punch.refreshLocation} hitSlop={8}>
                  <Text style={[type.label, { color: colors.primary }]}>Atualizar localização</Text>
                </Pressable>
              </View>
            )}
          </Surface>
        ) : null}

        {/* Registrar */}
        <Surface style={styles.stepCard}>
          <StepHeader
            number={stepNumber("registrar")}
            title="Registre seu ponto"
            icon={<Clock size={18} color={colors.primary} />}
          />
          <AppButton
            label={sending ? "Registrando…" : punch.actionLabel}
            size="lg"
            loading={sending}
            disabled={!punch.canRegister}
            onPress={punch.press}
          />
          <Text style={[type.caption, { color: colors.textSecondary }]}>
            O horário oficial é o do servidor no momento do registro.
          </Text>
        </Surface>

        {/* Só informa (e só para quem o RH ligou o recurso): não entra na marcação. */}
        <LocationSharingCard inService={sharesLocationWhen(day.status)} />

        <TodaySlots
          day={day}
          onForgot={online ? punch.forgot : undefined}
          missedNotSent={punch.missedNotSent}
        />

        <PendingPunchList pending={pending} online={online} />

        <TodayPunchList
          punches={context.punches}
          onOpenHistory={() => router.push("/minhas-marcacoes" as Href)}
        />
      </ScrollView>

      <PunchDialogs dialogs={punch.dialogs} />
    </View>
  );
}

function StepHeader({
  number,
  title,
  icon,
}: {
  number: number | null;
  title: string;
  icon: React.ReactNode;
}) {
  return (
    <View style={styles.stepHeader}>
      <View style={styles.stepIcon}>{icon}</View>
      <Text style={[type.heading, { color: colors.text, flex: 1 }]}>
        {number ? `${number}. ` : ""}
        {title}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: space.screen,
    paddingTop: space.md,
    paddingBottom: space.xxl,
    gap: space.md,
  },
  clockCard: { alignItems: "center", gap: space.xs },
  clock: { fontSize: 44, fontWeight: "700", color: colors.text, fontVariant: ["tabular-nums"] },
  stepCard: { gap: space.md },
  stepHeader: { flexDirection: "row", alignItems: "center", gap: space.sm },
  stepIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.primarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
  photoRow: { flexDirection: "row", gap: space.md, alignItems: "center" },
  photoBox: {
    width: 96,
    height: 120,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  photo: { width: "100%", height: "100%" },
  inlineRow: { flexDirection: "row", alignItems: "center", gap: space.xs },
});
