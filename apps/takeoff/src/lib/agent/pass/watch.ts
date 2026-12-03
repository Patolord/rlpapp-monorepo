/**
 * Following the backend's pass through a subscription instead of asking for it again and again.
 *
 * On the web the editor runs inside the dashboard, which holds a reactive Convex client: the
 * host hands the editor a plain function that follows a pass (`WebHostConfig.watchAgentPass`),
 * so the editor does not depend on that client. The pass comes the moment the backend changes
 * it, with no query per wait.
 *
 * The subscription is the fast way, not the only one: while it stays silent the pass is still
 * read once in a while over HTTP, and at once (then every second) when the subscription fails,
 * so a connection that is coming back does not hold a pass that the backend already answered.
 */
import type { ServerPass } from "./serverDriver";

/**
 * Follow one pass (`takeoffAgentPass.get`): `onChange` gets the pass as the client knows it now,
 * when there is one, and again each time the backend changes it. Returns what ends it.
 */
export type WatchPass = (
  passId: string,
  onChange: (pass: ServerPass) => void,
  onError?: (error: unknown) => void,
) => () => void;

/**
 * Follow the pass under way for a takeoff (`takeoffAgentPass.active`), null while there is
 * none. Returns what ends it.
 */
export type WatchActivePass = (
  takeoffExternalId: string,
  onChange: (pass: ServerPass | null) => void,
  onError?: (error: unknown) => void,
) => () => void;

/** How long the subscription may stay silent before the pass is read over HTTP, in ms. */
export const SAFETY_READ_MS = 5000;
/** How often the pass is read once the subscription failed, in ms. */
export const FAILED_READ_MS = 1000;

export interface PassWait<T> {
  /** Start following the pass; returns what ends the subscription. */
  subscribe: (
    onChange: (pass: ServerPass) => void,
    onError: (error: unknown) => void,
  ) => () => void;
  /** One read of the pass over HTTP. */
  read: () => Promise<ServerPass>;
  /** What a pass means for the wait: a result ends it, null keeps it, a throw fails it. */
  settle: (pass: ServerPass) => T | null;
  /** How long the wait may last, in ms. */
  timeoutMs: number;
  /** The user stopped: the wait ends at once. */
  signal?: AbortSignal;
  aborted: () => Error;
  timedOut: () => Error;
}

/**
 * Wait until a pass delivered by the subscription settles the wait. However it ends (a result,
 * a failure, the user's Stop, the timeout), the subscription and the timers end with it.
 */
export function waitOnPass<T>(wait: PassWait<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let done = false;
    let subscriptionFailed = false;
    let reading = false;
    let unsubscribe: (() => void) | null = null;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let safety: ReturnType<typeof setTimeout> | undefined;

    const finish = (end: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      clearTimeout(safety);
      wait.signal?.removeEventListener("abort", onAbort);
      const stop = unsubscribe;
      unsubscribe = null;
      try {
        stop?.();
      } catch {
        // a subscription that fails to end has nothing left to deliver to this wait
      }
      end();
    };
    const fail = (error: unknown) => finish(() => reject(error));
    const onAbort = () => fail(wait.aborted());

    const take = (pass: ServerPass) => {
      if (done) return;
      let result: T | null;
      try {
        result = wait.settle(pass);
      } catch (error) {
        fail(error);
        return;
      }
      if (result !== null) finish(() => resolve(result));
    };

    const readLater = () => {
      // with the subscription gone the reads are all there is: as often as without one
      safety = setTimeout(readNow, subscriptionFailed ? FAILED_READ_MS : SAFETY_READ_MS);
    };
    const readNow = () => {
      clearTimeout(safety);
      if (done || reading) return;
      reading = true;
      wait.read().then(
        (pass) => {
          reading = false;
          take(pass);
          if (!done) readLater();
        },
        (error) => {
          reading = false;
          if (done) return;
          // with the subscription gone this read was the only way left to follow the pass
          if (subscriptionFailed) fail(error);
          else readLater();
        },
      );
    };

    const onSubscriptionChange = (pass: ServerPass) => {
      subscriptionFailed = false;
      take(pass);
    };
    const onSubscriptionError = () => {
      if (done || subscriptionFailed) return;
      subscriptionFailed = true;
      readNow();
    };

    if (wait.signal?.aborted) {
      fail(wait.aborted());
      return;
    }
    wait.signal?.addEventListener("abort", onAbort, { once: true });
    timeout = setTimeout(() => fail(wait.timedOut()), wait.timeoutMs);
    safety = setTimeout(readNow, SAFETY_READ_MS);
    try {
      const stop = wait.subscribe(onSubscriptionChange, onSubscriptionError);
      // the pass the client already had may have settled the wait before subscribe returned
      if (done) stop();
      else unsubscribe = stop;
    } catch {
      onSubscriptionError();
    }
  });
}
