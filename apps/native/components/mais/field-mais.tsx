import { useRouter, type Href } from "expo-router";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { BigRow, IconBox, type FieldIcon } from "@/components/campo/field-ui";
import { AREA_ROWS, PURCHASING_CONSULT } from "@/components/mais/mais-screen";
import { FIELD_AREA_LABEL, FIELD_AREA_PATH, type FieldArea } from "@/lib/field-area";
import { colors, fieldContent, fonts, space } from "@/lib/field-theme";
import {
  BellIcon,
  BuildingsIcon,
  CalendarCheckIcon,
  CheckCircleIcon,
  ClipboardTextIcon,
  CloudArrowUpIcon,
  FolderOpenIcon,
  UserIcon,
  WifiSlashIcon,
} from "@/lib/icons";
import type { CurrentUser, Profile } from "@/lib/profile";
import { areaPath, consultsPurchasing, otherAreas } from "@/lib/screen-access";
import { useFieldArea } from "@/lib/use-field-area";
import { useOnline } from "@/lib/use-online";
import { usePendingCount, usePendingPunches } from "@/lib/use-pending-records";

const AREA_ICON: Record<FieldArea, FieldIcon> = { obra: BuildingsIcon, manutencao: CalendarCheckIcon };
/** Ordem dos dois blocos, que não muda com a área em que a pessoa está. */
const AREA_ORDER: FieldArea[] = ["obra", "manutencao"];

/** Aba Mais das áreas do técnico: trocar de área, a fila de envio e o que não tem aba. */
export function FieldMais({ user, profile }: { user: CurrentUser; profile: Profile }) {
  const router = useRouter();
  const field = useFieldArea();
  const online = useOnline();
  const punches = usePendingPunches(user.clerkId)?.length ?? 0;
  const pending = usePendingCount(user.clerkId) + punches;
  const go = (path: string) => () => router.push(path as Href);

  return (
    <ScrollView contentContainerStyle={fieldContent} showsVerticalScrollIndicator={false}>
      {field && field.areas.length > 1 ? (
        <View style={styles.areas} accessibilityRole="radiogroup" accessibilityLabel="Área">
          {AREA_ORDER.filter((area) => field.areas.includes(area)).map((area) => (
            <AreaCard
              key={area}
              area={area}
              selected={area === field.area}
              onPress={() => {
                field.choose(area);
                router.navigate(FIELD_AREA_PATH[area] as Href);
              }}
            />
          ))}
        </View>
      ) : null}

      {pending > 0 || !online ? (
        <BigRow
          tall
          style={styles.queue}
          leading={<IconBox icon={online ? CloudArrowUpIcon : WifiSlashIcon} size={56} tone="warning" onSurface />}
          title={online ? "Enviando" : "Sem sinal"}
          subtitle={pending > 0 ? "Envia sozinho" : "Nada na fila"}
          subtitleTone="warning"
          trailing={pending > 0 ? <Text style={styles.queueCount}>{pending}</Text> : undefined}
          onPress={go("/campo/pendentes")}
        />
      ) : null}

      <MenuRow icon={ClipboardTextIcon} title="Meus registros" onPress={go("/campo/meus-registros")} />
      {field?.area === "obra" ? (
        <MenuRow icon={BuildingsIcon} title="Outras obras" onPress={go("/campo/outras-obras")} />
      ) : null}
      {/* Áreas do escritório liberadas para a pessoa. */}
      {otherAreas(user, profile).map((area) => {
        const consult = area === "compras" && consultsPurchasing(user);
        const { title } = consult ? PURCHASING_CONSULT : AREA_ROWS[area];
        return <MenuRow key={area} icon={FolderOpenIcon} title={title} onPress={go(areaPath(user, area))} />;
      })}
      <MenuRow icon={BellIcon} title="Notificações" onPress={go("/notificacoes/preferencias")} />
      <MenuRow icon={UserIcon} title="Minha conta" onPress={go("/campo/conta")} />
    </ScrollView>
  );
}

function AreaCard({ area, selected, onPress }: { area: FieldArea; selected: boolean; onPress: () => void }) {
  const Icon = AREA_ICON[area];
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      accessibilityLabel={FIELD_AREA_LABEL[area]}
      style={({ pressed }) => [
        styles.area,
        { backgroundColor: selected ? colors.primary : pressed ? colors.surfacePressed : colors.surface },
      ]}
    >
      <View style={styles.areaTop}>
        <Icon size={60} color={selected ? colors.onPrimary : colors.primary} weight="fill" />
        {selected ? <CheckCircleIcon size={34} color={colors.onPrimary} weight="fill" /> : null}
      </View>
      <Text
        style={[styles.areaLabel, { color: selected ? colors.onPrimary : colors.text }]}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.8}
      >
        {FIELD_AREA_LABEL[area]}
      </Text>
    </Pressable>
  );
}

export function MenuRow({ icon, title, danger, onPress }: { icon: FieldIcon; title: string; danger?: boolean; onPress: () => void }) {
  return (
    <BigRow
      leading={<IconBox icon={icon} size={52} tone={danger ? "danger" : "info"} />}
      title={title}
      onPress={onPress}
      style={styles.menu}
    />
  );
}

const styles = StyleSheet.create({
  areas: { flexDirection: "row", gap: space.md },
  area: { flex: 1, minWidth: 0, minHeight: 176, justifyContent: "space-between", padding: 18, borderRadius: 26 },
  areaTop: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between" },
  areaLabel: { fontSize: 22, lineHeight: 28, fontFamily: fonts.heavy },
  queue: { minHeight: 84, backgroundColor: colors.warningSoft },
  queueCount: { fontSize: 30, lineHeight: 36, fontFamily: fonts.heavy, color: colors.warning },
  menu: { minHeight: 76, paddingLeft: space.md },
});
