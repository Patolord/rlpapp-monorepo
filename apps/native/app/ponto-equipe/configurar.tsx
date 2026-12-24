import { api } from "@rlpapp/backend/convex/_generated/api";
import { formatCurrency } from "@rlpapp/shared";
import { reminderTimeError, weekdaysLabel } from "@upcraft/ponto/timeClockReminders";
import { useMutation, useQuery } from "convex/react";
import { useRouter, type Href } from "expo-router";
import { MapPinned, Users } from "lucide-react-native";
import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";

import { AppButton, Banner, Divider, Field, ListRow, LoadingState, SectionTitle, Surface, Toggle, useToast } from "@/components/ui";
import { getErrorMessage } from "@/lib/errors";
import { usePackedQuery } from "@/lib/use-packed-query";
import { parseCurrencyInput, toCurrencyInput } from "@/lib/format";
import { colors, space, type } from "@/lib/theme";

/** "0800" → "08:00" enquanto digita. */
function maskTime(text: string): string {
  const digits = text.replace(/\D/g, "").slice(0, 4);
  return digits.length > 2 ? `${digits.slice(0, 2)}:${digits.slice(2)}` : digits;
}

/** Configurar ponto: regras da marcação, custo do homem-dia, lembretes, quem bate ponto e cercas. */
export default function ConfigurarPontoScreen() {
  const router = useRouter();
  const toast = useToast();
  const settings = useQuery(api.timeClock.getTimeClockSettings, {});
  const people = usePackedQuery(api.timeClock.listClockPeople, {});
  const worksites = usePackedQuery(api.timeClock.listWorksites, {});
  const update = useMutation(api.timeClock.updateTimeClockSettings);

  const [cost, setCost] = useState("");
  const [windowText, setWindowText] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [entryText, setEntryText] = useState("");
  const [exitText, setExitText] = useState("");
  const [savingReminders, setSavingReminders] = useState(false);

  useEffect(() => {
    if (!settings) return;
    setCost(toCurrencyInput(settings.manDayCostCents));
    setWindowText(String(settings.duplicateWindowMinutes));
    setEntryText(settings.entryReminderTime ?? "");
    setExitText(settings.exitReminderTime ?? "");
  }, [settings]);

  if (settings === undefined) return <LoadingState />;

  const clockingPeople = (people ?? []).filter((p) => p.clocksIn).length;
  const worksitesWithoutFence = (worksites ?? []).filter((w) => !w.geofence).length;

  const costCents = parseCurrencyInput(cost);
  const windowMinutes = Number(windowText);
  const costError = cost && costCents === null ? "Valor inválido" : undefined;
  const windowError = windowText && (!Number.isInteger(windowMinutes) || windowMinutes < 0 || windowMinutes > 60) ? "Entre 0 e 60 minutos" : undefined;
  const dirty = costCents !== settings.manDayCostCents || windowMinutes !== settings.duplicateWindowMinutes;

  const entryError = entryText ? (reminderTimeError(entryText) ?? undefined) : undefined;
  const exitError = exitText
    ? (reminderTimeError(exitText) ??
      (entryText && !entryError && exitText <= entryText ? "Precisa ser depois do lembrete de entrada" : undefined))
    : undefined;
  const remindersDirty =
    (entryText || null) !== settings.entryReminderTime || (exitText || null) !== settings.exitReminderTime;

  async function saveReminders() {
    if (entryError || exitError) return;
    setSavingReminders(true);
    try {
      await update({ entryReminderTime: entryText || null, exitReminderTime: exitText || null });
      toast.success("Lembretes salvos");
    } catch (err) {
      toast.error(getErrorMessage(err, "Não deu para salvar. Tente de novo."));
    } finally {
      setSavingReminders(false);
    }
  }

  async function toggleRule(key: "photoRequired" | "locationRequired", value: boolean) {
    try {
      await update({ [key]: value });
    } catch (err) {
      toast.error(getErrorMessage(err, "Não deu para salvar. Tente de novo."));
    }
  }

  async function save() {
    if (costError || windowError || costCents === null) return;
    setSaving(true);
    setError(null);
    try {
      await update({ manDayCostCents: costCents, duplicateWindowMinutes: windowMinutes });
      toast.success("Configuração salva");
    } catch (err) {
      setError(getErrorMessage(err, "Não deu para salvar. Tente de novo."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.group}>
        <SectionTitle title="Marcação pelo app" />
        <Surface padded={false}>
          <Toggle label="Exigir foto" description="O app pede a foto na hora de marcar. Sem ela, a marcação entra com alerta." value={settings.photoRequired} onChange={(v) => void toggleRule("photoRequired", v)} style={styles.toggle} />
          <Divider inset={space.lg} />
          <Toggle label="Exigir localização" description="O app pede o GPS. Sem ele, a marcação entra com alerta." value={settings.locationRequired} onChange={(v) => void toggleRule("locationRequired", v)} style={styles.toggle} />
        </Surface>
      </View>

      <View style={styles.group}>
        <SectionTitle title="Regras do mês" />
        <Surface style={{ gap: space.lg }}>
          <Field
            label="Janela de marcação repetida (minutos)"
            helper="Uma segunda marcação da mesma pessoa dentro desse tempo entra com alerta de toque repetido."
            value={windowText}
            onChangeText={(v) => setWindowText(v.replace(/\D/g, ""))}
            keyboardType="number-pad"
            error={windowError}
          />
          <Field
            label="Custo do homem-dia (R$)"
            helper={costCents !== null ? `Usado no custo estimado do mês: ${formatCurrency(costCents)} por diária.` : undefined}
            value={cost}
            onChangeText={setCost}
            keyboardType="decimal-pad"
            error={costError}
          />
        </Surface>
        {error ? <Banner tone="danger" title={error} actionLabel="Tentar de novo" onAction={() => void save()} /> : null}
        <AppButton label="Salvar" block disabled={!dirty || Boolean(costError || windowError)} loading={saving} loadingLabel="Salvando…" onPress={() => void save()} />
      </View>

      <View style={styles.group}>
        <SectionTitle title="Lembretes no celular" />
        <Surface style={{ gap: space.lg }}>
          <Field
            label="Lembrete de entrada"
            helper="Avisa quem bate ponto e ainda não marcou a entrada. Vazio desliga."
            placeholder="08:00"
            value={entryText}
            onChangeText={(v) => setEntryText(maskTime(v))}
            keyboardType="number-pad"
            maxLength={5}
            error={entryError}
          />
          <Field
            label="Lembrete de saída"
            helper="Avisa quem marcou o dia mas ainda não marcou a saída. Vazio desliga."
            placeholder="18:00"
            value={exitText}
            onChangeText={(v) => setExitText(maskTime(v))}
            keyboardType="number-pad"
            maxLength={5}
            error={exitError}
          />
        </Surface>
        <Text style={styles.hint}>
          {`Dias: ${weekdaysLabel(settings.reminderWeekdays)}. Os dias mudam no painel web, em RH › Ponto › Configurações.`}
        </Text>
        <AppButton
          label="Salvar lembretes"
          block
          disabled={!remindersDirty || Boolean(entryError || exitError)}
          loading={savingReminders}
          loadingLabel="Salvando…"
          onPress={() => void saveReminders()}
        />
      </View>

      <View style={styles.group}>
        <SectionTitle title="Pessoas e obras" />
        <View style={{ gap: space.sm }}>
          <ListRow
            icon={<Users size={20} color={colors.primary} />}
            title="Quem bate ponto"
            subtitle={people === undefined ? "Carregando…" : clockingPeople === 1 ? "1 pessoa marca pelo app" : `${clockingPeople} pessoas marcam pelo app`}
            onPress={() => router.push("/ponto-equipe/pessoas" as Href)}
            chevron
          />
          <ListRow
            icon={<MapPinned size={20} color={colors.primary} />}
            title="Cercas das obras"
            subtitle={worksites === undefined ? "Carregando…" : worksitesWithoutFence > 0 ? `${worksitesWithoutFence} sem cerca` : "Todas com cerca"}
            onPress={() => router.push("/ponto-equipe/cercas" as Href)}
            chevron
          />
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.screen, paddingBottom: 48, gap: space.xl },
  group: { gap: space.sm },
  toggle: { paddingHorizontal: space.lg, paddingVertical: space.md },
  hint: { ...type.caption, color: colors.textSecondaryOnBg, paddingHorizontal: space.xs },
});
