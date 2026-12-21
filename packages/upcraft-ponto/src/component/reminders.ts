/**
 * Lembretes de entrada e saída (API do componente). O app chama `takeDue`
 * no cron dele e envia os avisos para quem vier na lista.
 */

import { v } from "convex/values";
import { mutation } from "./_generated/server";
import { assertWritable } from "./lib/functions";
import { withEffects } from "./lib/effects";
import { takeDueReminders } from "./model/timeClockReminders";
import { timeClockPunchRole } from "./validators";

/** Os lembretes vencidos agora (já marcados como enviados hoje). */
export const takeDue = mutation({
  args: { now: v.number() },
  returns: v.array(
    v.union(
      v.object({ kind: v.literal("entrada"), userIds: v.array(v.string()) }),
      v.object({
        kind: v.literal("saida"),
        people: v.array(
          v.object({ userId: v.string(), lastKind: timeClockPunchRole, lastPunchAt: v.number() })
        ),
      })
    )
  ),
  handler: async (ctx, args) => {
    await assertWritable(ctx);
    return await takeDueReminders(withEffects(ctx), args.now);
  },
});
