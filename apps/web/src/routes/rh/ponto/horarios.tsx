import { createFileRoute } from "@tanstack/react-router";

import { TimeClockSchedulesView } from "@/components/rh/time-clock/schedules-view";

export const Route = createFileRoute("/rh/ponto/horarios")({
  component: TimeClockSchedulesView,
});
