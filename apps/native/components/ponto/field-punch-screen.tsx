import { sharesLocationWhen } from "@rlpapp/shared/rh/liveLocation";
import { dueMissingSlots, formatMinute, PUNCH_SLOTS, type PunchSlot } from "@upcraft/ponto/pontoDay";
import { useRouter, type Href } from "expo-router";
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { BigAction, StepMark, type FieldIcon } from "@/components/campo/field-ui";
import { LocationSharingCard } from "@/components/ponto/location-sharing-card";
import { PunchDialogs } from "@/components/ponto/punch-dialogs";
import { PendingPunchList, TodayPunchList } from "@/components/ponto/punch-lists";
import { PunchUnavailable } from "@/components/ponto/punch-unavailable";
import { ServerClockCaption } from "@/components/ponto/server-clock-caption";
import { SHORT_LABEL } from "@/components/ponto/today-slots";
import { usePunch, type Punch } from "@/components/ponto/use-punch";
import { Banner, Surface } from "@/components/ui";
import { formatDateKey, toBrtTimeLabel } from "@/lib/brt-date";
import { colors, fieldContent, fonts, radius, space, type } from "@/lib/field-theme";
import { CameraIcon, ForkKnifeIcon, MapPinIcon, SignInIcon, SignOutIcon, WifiSlashIcon } from "@/lib/icons";
import { cacheTimeLabel } from "@/lib/use-cached-query";

/** Ponto nas áreas do técnico: a hora, um botão que diz o que registra e o dia em quatro linhas. */
export function FieldPunchScreen() {
  const router = useRouter();
  const punch = usePunch();
  const { context, online, now, today, day } = punch;

  if (!context?.allowed) return <PunchUnavailable context={context} online={online} />;

  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={fieldContent} showsVerticalScrollIndicator={false}>
        {online ? null : (
          <Banner
            tone="warning"
            icon={<WifiSlashIcon size={24} color={colors.warning} weight="fill" />}
            title="Sem conexão"
            detail={
              punch.fromCache && punch.cachedAt
                ? `Dados de ${cacheTimeLabel(punch.cachedAt)}. A marcação fica no aparelho e sobe quando o sinal voltar.`
                : "A marcação fica no aparelho e sobe quando o sinal voltar."
            }
          />
        )}

        <Surface style={styles.card}>
          <View style={styles.clockWrap}>
            <Text style={styles.clock} maxFontSizeMultiplier={1.1} adjustsFontSizeToFit numberOfLines={1}>
              {toBrtTimeLabel(now)}
            </Text>
            <Text style={[type.bodySm, { color: colors.textSecondary }]}>{formatDateKey(today)} · Horário de Brasília</Text>
            <ServerClockCaption state={punch.serverClock} />
          </View>
          <PhotoRow punch={punch} />
          {context.rules.locationRequired ? <LocationRow punch={punch} /> : null}
          <BigAction
            size="hero"
            icon={roleIcon(punch.nextRole)}
            label={punch.sending ? "Registrando…" : punch.actionLabel}
            disabled={!punch.canRegister}
            onPress={punch.press}
          />
        </Surface>

        <DaySlots punch={punch} />

        {/* Só informa (e só para quem o RH ligou o recurso): não entra na marcação. */}
        <LocationSharingCard inService={sharesLocationWhen(day.status)} />
        <PendingPunchList pending={punch.pending} online={online} />
        <TodayPunchList punches={context.punches} onOpenHistory={() => router.push("/minhas-marcacoes" as Href)} />
      </ScrollView>

      <PunchDialogs dialogs={punch.dialogs} />
    </View>
  );
}

function roleIcon(role: Punch["nextRole"]): FieldIcon {
  if (role === "almoco_saida") return ForkKnifeIcon;
  return role === "saida" || role === "saida_extra" ? SignOutIcon : SignInIcon;
}

/** Foto da marcação: opcional ou pedida pelo RH, e válida por alguns minutos. */
function PhotoRow({ punch }: { punch: Punch }) {
  const { photo, photoExpired, photoSecondsLeft } = punch;
  const required = punch.context?.rules?.photoRequired;
  const title = photo ? (photoExpired ? "Tirar outra foto" : "Foto pronta") : "Tirar foto";
  const detail = photo
    ? photoExpired
      ? "A anterior expirou"
      : `Vale por ${Math.floor(photoSecondsLeft / 60)}:${String(photoSecondsLeft % 60).padStart(2, "0")}`
    : required
      ? null
      : "Opcional";
  return (
    <CheckRow
      art={photo ? <Image source={{ uri: photo.uri }} style={styles.photo} /> : undefined}
      icon={CameraIcon}
      title={title}
      detail={detail}
      tone={photoExpired ? "danger" : photo ? "success" : "info"}
      onPress={punch.openCamera}
    />
  );
}

function LocationRow({ punch }: { punch: Punch }) {
  const { location, worksite } = punch;
  if (location.status === "error") {
    return (
      <CheckRow icon={MapPinIcon} title="Tentar localizar de novo" detail={location.message} tone="danger" onPress={punch.refreshLocation} />
    );
  }
  if (location.status !== "ok") {
    return <CheckRow icon={MapPinIcon} title="Localizando…" detail={null} tone="info" onPress={punch.refreshLocation} />;
  }
  const accuracy = location.position.accuracyMeters;
  return (
    <CheckRow
      icon={MapPinIcon}
      title={
        !worksite
          ? "Localização obtida"
          : worksite.inside
            ? `Na obra ${worksite.worksite.name}`
            : `A ${worksite.distanceMeters} m de ${worksite.worksite.name}`
      }
      detail={accuracy ? `Precisão de ${Math.round(accuracy)} m` : null}
      tone={worksite && !worksite.inside ? "warning" : "success"}
      onPress={punch.refreshLocation}
    />
  );
}

const CHECK_TONE = {
  info: { bg: colors.primarySoft, fg: colors.primary },
  success: { bg: colors.successSoft, fg: colors.success },
  warning: { bg: colors.warningSoft, fg: colors.warning },
  danger: { bg: colors.dangerSoft, fg: colors.danger },
} as const;

function CheckRow({
  icon: Icon,
  art,
  title,
  detail,
  tone,
  onPress,
}: {
  icon: FieldIcon;
  /** Substitui o ícone (a miniatura da foto). */
  art?: React.ReactNode;
  title: string;
  detail: string | null;
  tone: keyof typeof CHECK_TONE;
  onPress: () => void;
}) {
  const { bg, fg } = CHECK_TONE[tone];
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [styles.check, { backgroundColor: bg }, pressed && { opacity: 0.85 }]}
    >
      {art ?? <Icon size={28} color={fg} weight="fill" />}
      <View style={styles.checkText}>
        <Text style={[type.bodyStrong, { color: fg }]} numberOfLines={2}>
          {title}
        </Text>
        {detail ? <Text style={[type.caption, { color: fg }]}>{detail}</Text> : null}
      </View>
    </Pressable>
  );
}

/** Entrada, almoço, volta e saída. O que passou sem marcação ganha o botão "Esqueci". */
function DaySlots({ punch }: { punch: Punch }) {
  const { day, online } = punch;
  const due = new Set<PunchSlot>(dueMissingSlots(day));
  const extras = day.items.filter((item) => item.role === "entrada_extra" || item.role === "saida_extra");
  return (
    <View style={styles.slots}>
      {punch.missedNotSent && due.size > 0 ? (
        // Fica até a pessoa informar o horário (o aviso no celular pode não chegar).
        <Banner
          tone="warning"
          title="Um horário esquecido não foi aceito"
          detail="Ele foi enviado com uma marcação. Toque em Esqueci para informar de novo."
        />
      ) : null}
      {PUNCH_SLOTS.map((slot) => {
        const item = day.slots[slot];
        const note = item?.basis === "pending" ? "Aguarda RH" : item?.basis === "approved" ? "Pelo RH" : null;
        return (
          <View key={slot} style={styles.slot}>
            <StepMark state={item ? "done" : "todo"} />
            <Text style={[styles.slotLabel, { color: item ? colors.text : colors.textSecondary }]}>{SHORT_LABEL[slot]}</Text>
            {note ? <Text style={[type.caption, { color: colors.warning }]}>{note}</Text> : null}
            {item ? (
              <Text style={styles.slotTime}>{formatMinute(item.minute)}</Text>
            ) : due.has(slot) && online ? (
              <Pressable
                onPress={() => punch.forgot(slot)}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={`Esqueci de marcar: ${SHORT_LABEL[slot]}`}
                style={styles.forgot}
              >
                <Text style={[type.label, { color: colors.primary }]}>Esqueci</Text>
              </Pressable>
            ) : null}
          </View>
        );
      })}
      {extras.length > 0 ? (
        <Text style={[type.bodySm, { color: colors.textSecondary }]}>
          Extras: {extras.map((item) => formatMinute(item.minute)).join(" · ")}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  card: { gap: space.md, padding: 18, borderRadius: radius.lg },
  clockWrap: { alignItems: "center", gap: 2, paddingTop: space.sm, paddingBottom: space.sm },
  clock: { fontSize: 92, lineHeight: 106, fontFamily: fonts.heavy, letterSpacing: -3, fontVariant: ["tabular-nums"], color: colors.text },
  check: {
    minHeight: 60,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderRadius: radius.sm,
  },
  checkText: { flex: 1, minWidth: 0 },
  photo: { width: 44, height: 44, borderRadius: 14 },
  slots: { gap: 10 },
  slot: {
    minHeight: 60,
    flexDirection: "row",
    alignItems: "center",
    gap: space.lg,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
  },
  slotLabel: { flex: 1, minWidth: 0, fontSize: 20, lineHeight: 26, fontFamily: fonts.heavy },
  slotTime: { fontSize: 24, lineHeight: 30, fontFamily: fonts.heavy, fontVariant: ["tabular-nums"], color: colors.success },
  forgot: { minHeight: 44, justifyContent: "center", paddingHorizontal: space.lg, borderRadius: 14, backgroundColor: colors.primarySoft },
});
