import {
  REPAIR_QUOTE_STATUS_LABELS,
  repairQuoteStatus,
  type RepairQuoteFacts,
} from "@rlpapp/shared/manutencao/repairQuotes";

import { Badge } from "@/components/ui/badge";
import { REPAIR_QUOTE_STATUS_VARIANT } from "@/lib/engenharia/repair-quotes";

export function QuoteBadge({ quote, now }: { quote: RepairQuoteFacts; now: number }) {
  const status = repairQuoteStatus(quote, now);
  return (
    <Badge variant={REPAIR_QUOTE_STATUS_VARIANT[status]}>
      {REPAIR_QUOTE_STATUS_LABELS[status]}
    </Badge>
  );
}
