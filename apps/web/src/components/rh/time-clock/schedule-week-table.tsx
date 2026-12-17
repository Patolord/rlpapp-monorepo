import {
  dayWorkMinutes,
  formatDuration,
  WEEK_DISPLAY_ORDER,
  WEEKDAY_LONG_LABELS,
} from "@rlpapp/shared/rh/workSchedules";

import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { parseDayDraft, type DayDraft, type WeekDraft } from "@/lib/work-schedule-draft";
import { cn } from "@/lib/utils";

const TIME_FIELDS = [
  { key: "entry1", label: "Entrada 1" },
  { key: "exit1", label: "Saída 1" },
  { key: "entry2", label: "Entrada 2" },
  { key: "exit2", label: "Saída 2" },
] as const;

/**
 * Tabela da semana do horário: uma linha por dia (segunda primeiro), com os
 * dois períodos, o total do dia e o almoço livre, e o total da semana. Dia sem
 * horário é folga.
 */
export function ScheduleWeekTable({
  week,
  errors,
  disabled,
  onChange,
}: {
  week: WeekDraft;
  errors: Array<string | null>;
  disabled?: boolean;
  onChange: (week: WeekDraft) => void;
}) {
  const setDay = (weekday: number, day: DayDraft) =>
    onChange(week.map((current, index) => (index === weekday ? day : current)));
  const totals = week.map((day) => {
    const parsed = parseDayDraft(day);
    return parsed.error ? null : dayWorkMinutes(parsed.day);
  });
  const weekTotal = totals.every((total) => total !== null)
    ? totals.reduce<number>((sum, total) => sum + (total ?? 0), 0)
    : null;

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="w-28">Dia</TableHead>
          {TIME_FIELDS.map((field) => (
            <TableHead key={field.key}>{field.label}</TableHead>
          ))}
          <TableHead className="text-right">Total</TableHead>
          <TableHead>Almoço livre</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {WEEK_DISPLAY_ORDER.map((weekday) => {
          const day = week[weekday]!;
          const label = WEEKDAY_LONG_LABELS[weekday]!;
          const error = errors[weekday];
          const total = totals[weekday];
          const hasBreak = day.entry2.trim() !== "" || day.exit2.trim() !== "";
          return (
            <TableRow key={weekday} className={cn(error && "bg-destructive/5")}>
              <TableCell className="font-medium">{label}</TableCell>
              {TIME_FIELDS.map((field) => (
                <TableCell key={field.key} className="py-1.5">
                  <Input
                    type="time"
                    step={60}
                    aria-label={`${label}: ${field.label}`}
                    aria-invalid={error ? true : undefined}
                    disabled={disabled}
                    value={day[field.key]}
                    onChange={(event) => setDay(weekday, { ...day, [field.key]: event.target.value })}
                    className="w-28 tabular-nums"
                  />
                </TableCell>
              ))}
              <TableCell className="text-right tabular-nums">
                {total === null ? (
                  <span className="text-destructive" title={error ?? undefined}>
                    —
                  </span>
                ) : total === 0 ? (
                  <span className="text-muted-foreground">Folga</span>
                ) : (
                  formatDuration(total)
                )}
              </TableCell>
              <TableCell>
                <Checkbox
                  aria-label={`${label}: almoço livre`}
                  checked={hasBreak && day.freeLunch}
                  disabled={disabled || !hasBreak}
                  onCheckedChange={(checked) => setDay(weekday, { ...day, freeLunch: checked === true })}
                />
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
      <TableFooter>
        <TableRow>
          <TableCell colSpan={5} className="font-medium">
            Total da semana
          </TableCell>
          <TableCell className="text-right font-medium tabular-nums">
            {weekTotal === null ? "—" : formatDuration(weekTotal)}
          </TableCell>
          <TableCell />
        </TableRow>
      </TableFooter>
    </Table>
  );
}
