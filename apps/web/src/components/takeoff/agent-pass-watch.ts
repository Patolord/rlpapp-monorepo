import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import type { ConvexReactClient, Watch } from "convex/react";
import type { WebHostConfig } from "takeoff/web";

/**
 * The AI agent's passes followed through the dashboard's reactive Convex
 * client, in the shape the RLP Takeoff editor takes from its host
 * (`WebHostConfig.watchAgentPass` and `watchActiveAgentPass`): plain functions,
 * so the editor does not depend on the React client. With them the editor gets
 * the pass's next instruction the moment the backend writes it, instead of
 * asking again and again, and a second tab learns of the pass the first one is
 * driving.
 */

type PassClient = Pick<ConvexReactClient, "watchQuery">;

type WatchAgentPass = NonNullable<WebHostConfig["watchAgentPass"]>;
type WatchActiveAgentPass = NonNullable<WebHostConfig["watchActiveAgentPass"]>;

/**
 * Hand over the result the client already has, and each change of it.
 * `onUpdate` only tells when the result changes: a query the client was
 * already subscribed to would not tell again, so the current value is read
 * right after subscribing.
 */
function follow<T>(
  watch: Watch<T>,
  onChange: (value: T) => void,
  onError?: (error: unknown) => void
): () => void {
  let ended = false;
  const deliver = () => {
    if (ended) return;
    let value: T | undefined;
    try {
      value = watch.localQueryResult();
    } catch (error) {
      // the query failed on the server (someone else's pass, no permission, signed out)
      onError?.(error);
      return;
    }
    if (value !== undefined) onChange(value);
  };
  const unsubscribe = watch.onUpdate(deliver);
  deliver();
  return () => {
    ended = true;
    unsubscribe();
  };
}

/** Follow one pass (`takeoffAgentPass.get`). Returns what ends the subscription. */
export function watchAgentPass(
  client: PassClient,
  ...[passId, onChange, onError]: Parameters<WatchAgentPass>
): () => void {
  return follow(
    client.watchQuery(api.takeoffAgentPass.get, {
      passId: passId as Id<"takeoffAgentPasses">,
    }),
    onChange,
    onError
  );
}

/**
 * Follow the user's pass under way for a takeoff (`takeoffAgentPass.active`),
 * null while there is none.
 */
export function watchActiveAgentPass(
  client: PassClient,
  ...[takeoffExternalId, onChange, onError]: Parameters<WatchActiveAgentPass>
): () => void {
  return follow(
    client.watchQuery(api.takeoffAgentPass.active, { takeoffExternalId }),
    onChange,
    onError
  );
}
