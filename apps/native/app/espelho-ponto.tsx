import { api } from "@rlpapp/backend/convex/_generated/api";
import { WEEKDAY_SHORT_LABELS } from "@rlpapp/shared/rh/timeClockReminders";
import {
  describeContractual,
  describeTreatedPairs,
  TIME_SHEET_STATUS_LABEL,
  timeSheetMonthLabel,
  treatmentNotes,
  type TimeSheetDay,
} from "@rlpapp/shared/rh/timeSheet";
import { formatDuration } from "@rlpapp/shared/rh/workSchedules";
import { useAction, useQuery } from "convex/react";
import { Stack } from "expo-router";
import { ChevronLeft, ChevronRight, Share2 } from "lucide-react-native";
import { useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";

import {
  AppButton,
  Banner,
  Divider,
  IconButton,
  LoadingState,
  MetricStrip,
  Surface,
  useToast,
} from "@/components/ui";
import { toBrtDateKey } from "@/lib/brt-date";
import { getErrorMessage } from "@/lib/errors";
import { useNativeHeaderOptions } from "@/lib/native-header";
import { colors, space, type } from "@/lib/theme";
import { shareTimeSheetPdf } from "@/lib/time-sheet-pdf";

type YearMonth = { year: number; month: number };

function shiftMonth({ year, month }: YearMonth, delta: number): YearMonth {
  const index = year * 12 + (month - 1) + delta;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

/**
 * Espelho do mês (Portaria 671, art. 84): as marcações registradas, as
 * tratadas pelo RH e a jornada de cada dia. O PDF sai do servidor, igual ao
 * que o RH imprime, e abre no "Compartilhar" do celular.
 */
export default function EspelhoPontoScreen() {
  const header = useNativeHeaderOptions();
  const toast = useToast();
  const [today] = useState(() => toBrtDateKey(Date.now()));
  const current = { year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) };
  const [period, setPeriod] = useState<YearMonth>(current);
  const isCurrent = period.year === current.year && period.month === current.month;
  const view = useQuery(api.timeClockSheet.mySheet, { ...period, today });
  const renderPdf = useAction(api.timeClockSheet.sheetPdf);
  const [sharing, setSharing] = useState(false);

  async function share() {
    setSharing(true);
    try {
      const { fileName, bytes, warning } = await renderPdf(period);
      await shareTimeSheetPdf(bytes, fileName);
      if (warning) toast.show(warning);
    } catch (error) {
      toast.error(getErrorMessage(error, "Não foi possível gerar o PDF"));
    } finally {
      setSharing(false);
    }
  }

  const days = view?.sheet.days.filter((day) => day.status !== "future") ?? [];

  return (
    <>
      <Stack.Screen options={{ ...header, title: "Espelho do mês" }} />
      <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={styles.content}>
        <View style={styles.monthRow}>
          <IconButton
            icon={<ChevronLeft size={22} color={colors.text} />}
            label="Mês anterior"
            onPress={() => setPeriod((value) => shiftMonth(value, -1))}
          />
          <Text style={[type.heading, styles.monthLabel]}>
            {timeSheetMonthLabel(period.year, period.month)}
          </Text>
          <IconButton
            icon={<ChevronRight size={22} color={isCurrent ? colors.controlDisabledText : colors.text} />}
            label="Próximo mês"
            disabled={isCurrent}
            onPress={() => setPeriod((value) => shiftMonth(value, 1))}
          />
        </View>

        {view === undefined ? (
          <LoadingState />
        ) : (
          <>
            <MetricStrip
              items={[
                { label: "Jornada no mês", value: formatDuration(view.sheet.totals.workedMinutes) },
                { label: "Dias trabalhados", value: view.sheet.totals.workedDays },
                { label: "Pendentes", value: view.sheet.totals.pendingDays },
              ]}
            />
            {view.sheet.totals.pendingDays > 0 ? (
              <Banner
                title="Dias com pendência"
                detail="Falta marcação ou um horário aguarda o RH. Confira em Minhas marcações."
              />
            ) : null}
            <AppButton
              label="Compartilhar PDF"
              variant="secondary"
              icon={<Share2 size={18} color={colors.text} />}
              loading={sharing}
              loadingLabel="Gerando PDF…"
              onPress={() => void share()}
            />
            {days.length === 0 ? (
              <Text style={styles.foot}>Nenhum dia neste mês ainda.</Text>
            ) : (
              <Surface padded={false}>
                {days.map((day, index) => (
                  <View key={day.date}>
                    {index > 0 ? <Divider /> : null}
                    <DayRow day={day} />
                  </View>
                ))}
              </Surface>
            )}
            <Text style={styles.foot}>
              * horário incluído (informado por você e aprovado, ou incluído pelo RH). A jornada soma
              os pares completos de entrada e saída.
            </Text>
          </>
        )}
      </ScrollView>
    </>
  );
}

function DayRow({ day }: { day: TimeSheetDay }) {
  const notes = [...treatmentNotes(day), ...day.flags];
  const status = TIME_SHEET_STATUS_LABEL[day.status];
  const pending = day.status === "pending";
  return (
    <View style={styles.day}>
      <View style={styles.dayHead}>
        <Text style={[type.label, { color: colors.text }]}>
          {day.date.slice(8, 10)}/{day.date.slice(5, 7)} {WEEKDAY_SHORT_LABELS[day.weekday]}
        </Text>
        <Text style={[type.label, { color: colors.text }]}>
          {day.workedMinutes > 0 ? formatDuration(day.workedMinutes) : ""}
        </Text>
      </View>
      <Text style={[type.bodySm, { color: colors.text }]}>
        {day.marks.length > 0 ? describeTreatedPairs(day.marks) : describeContractual(day.contractual)}
      </Text>
      {status ? (
        <Text style={[type.caption, { color: pending ? colors.warning : colors.textSecondary }]}>
          {status}
        </Text>
      ) : null}
      {notes.map((note) => (
        <Text key={note} style={styles.foot}>
          {note}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.screen, paddingBottom: 48, gap: space.lg },
  monthRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  monthLabel: { color: colors.text, flex: 1, textAlign: "center" },
  day: { paddingHorizontal: space.lg, paddingVertical: space.md, gap: 2 },
  dayHead: { flexDirection: "row", justifyContent: "space-between" },
  foot: { ...type.caption, color: colors.textSecondary },
});
