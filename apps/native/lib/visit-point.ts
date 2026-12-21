import * as Location from "expo-location";

import type { VisitPoint } from "@/lib/service-visits";

const TIMEOUT_MS = 10_000;
/** Uma posição guardada pelo sistema serve de reserva só se for recente. */
const LAST_KNOWN_MAX_AGE_MS = 2 * 60_000;

/**
 * Hora do toque e posição do aparelho para o check-in e o check-out. Sem
 * permissão, sem GPS (casa de máquinas, subsolo) ou com demora, vai só a hora:
 * a posição nunca impede o atendimento.
 */
export async function readVisitPoint(): Promise<VisitPoint> {
  const at = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const permission = await Location.requestForegroundPermissionsAsync();
    if (!permission.granted) return { at };
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), TIMEOUT_MS);
    });
    const position =
      (await Promise.race([
        Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }).catch(() => null),
        timeout,
      ])) ?? (await Location.getLastKnownPositionAsync({ maxAge: LAST_KNOWN_MAX_AGE_MS }));
    if (!position) return { at };
    const { latitude: lat, longitude: lng, accuracy } = position.coords;
    return accuracy === null ? { at, lat, lng } : { at, lat, lng, accuracy };
  } catch {
    return { at };
  } finally {
    clearTimeout(timer);
  }
}
