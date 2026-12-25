import { SERVICE_ORDER_STATUS_LABELS } from "@rlpapp/shared/manutencao/serviceOrders";
import { visitTitle } from "@rlpapp/shared/manutencao/sites";
import { Link } from "@tanstack/react-router";

import {
  clockTime,
  monthWeeks,
  SERVICE_ORDER_STATUS_COLOR,
  type CalendarMonth,
  type ServiceOrderRow,
} from "@/lib/engenharia/service-orders";
import { cn } from "@/lib/utils";

const WEEKDAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

/** O mês em grade: cada dia com as OS dele, na ordem do horário. */
export function ServiceOrdersCalendar({
  month,
  orders,
}: {
  month: CalendarMonth;
  orders: ServiceOrderRow[];
}) {
  const byDay = new Map<number, ServiceOrderRow[]>();
  for (const order of [...orders].sort((a, b) => a.date - b.date)) {
    const day = new Date(order.date).getDate();
    byDay.set(day, [...(byDay.get(day) ?? []), order]);
  }
  const today = new Date();
  const isToday = (day: number) =>
    today.getFullYear() === month.year &&
    today.getMonth() === month.month &&
    today.getDate() === day;

  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <div className="min-w-[56rem]">
        <div className="grid grid-cols-7 border-b text-xs font-medium text-muted-foreground">
          {WEEKDAYS.map((weekday) => (
            <div key={weekday} className="px-2 py-2">
              {weekday}
            </div>
          ))}
        </div>
        {monthWeeks(month).map((week, index) => (
          <div key={index} className="grid grid-cols-7 border-b last:border-b-0">
            {week.map((day, weekday) => (
              <div
                key={weekday}
                className={cn(
                  "min-h-28 min-w-0 space-y-1 border-r p-1.5 last:border-r-0",
                  day === null && "bg-muted/50"
                )}
              >
                {day === null ? null : (
                  <>
                    <span
                      className={cn(
                        "inline-flex size-6 items-center justify-center rounded-full text-xs tabular-nums",
                        isToday(day)
                          ? "bg-primary font-semibold text-primary-foreground"
                          : "text-muted-foreground"
                      )}
                    >
                      {day}
                    </span>
                    {(byDay.get(day) ?? []).map((order) => (
                      <Link
                        key={order._id}
                        to="/engenharia/ordens-servico/$orderId"
                        params={{ orderId: order._id }}
                        title={`${clockTime(order.date)} ${visitTitle(order)} · ${order.technicianName ?? "Sem técnico"} · ${SERVICE_ORDER_STATUS_LABELS[order.status]}`}
                        className="flex items-center gap-1.5 rounded px-1 py-0.5 text-xs hover:bg-muted"
                      >
                        <span
                          className="size-2 shrink-0 rounded-full"
                          style={{ backgroundColor: SERVICE_ORDER_STATUS_COLOR[order.status] }}
                        />
                        <span
                          className={cn(
                            "truncate",
                            order.status === "canceled" && "text-muted-foreground line-through"
                          )}
                        >
                          {visitTitle(order)}
                        </span>
                      </Link>
                    ))}
                  </>
                )}
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
