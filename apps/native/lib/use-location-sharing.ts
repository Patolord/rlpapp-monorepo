/**
 * Localização em serviço: mantém o aparelho de acordo com o que deve
 * acontecer agora. Compartilha só quando o RH ligou o recurso para a pessoa,
 * ela deu ciência do aviso e o dia lido no aparelho (marcações + fila
 * offline) diz que ela está em serviço; a palavra final é do servidor
 * (`timeClockLocation.start`). Parar não depende de rede.
 *
 * Nada aqui toca a marcação de ponto: o que falhar deixa o compartilhamento
 * desligado e a tela de ponto como sempre.
 */
import { useAuth } from "@clerk/expo";
import { api } from "@rlpapp/backend/convex/_generated/api";
import { env } from "@rlpapp/env/native";
import { sharesLocationWhen } from "@rlpapp/shared/rh/liveLocation";
import { useAction, useConvexAuth, useMutation, useQuery } from "convex/react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AppState } from "react-native";

import { toBrtDateKey } from "@/lib/brt-date";
import { convexSiteUrl } from "@/lib/field-documents";
import {
  checkLocationSharingDevice,
  getLocationSharingState,
  setLocationSharingOff,
  setLocationSharingStarting,
  startLocationSharing,
  stopLocationSharing,
  subscribeLocationSharing,
  verifyLocationSharing,
  type LocationSharingOffReason,
  type LocationSharingState,
} from "@/lib/location-sharing";
import { readToday, type PunchContext } from "@/lib/punch-plan";
import { useCachedQuery } from "@/lib/use-cached-query";
import { useOnline } from "@/lib/use-online";
import { usePendingPunches } from "@/lib/use-pending-punches";

/** Prazo, permissão do sistema e tarefa são conferidos neste ritmo com o app aberto. */
const TICK_MS = 30_000;
/** Espera a leitura do dia assentar (a fila offline carrega depois do contexto) antes de pedir o início. */
const START_DELAY_MS = 1_500;
/** Depois de uma falha de rede no pedido de início, quando tentar de novo. */
const RETRY_AFTER_FAILURE_MS = 60_000;
/** Logo depois de abrir, a consulta ainda pode mostrar o estado anterior do servidor. */
const SERVER_GRACE_MS = 20_000;

/** O que a tela mostra: compartilhando (desde quando, até quando) ou desligado (por quê). */
export function useLocationSharingState(): LocationSharingState {
  return useSyncExternalStore(
    subscribeLocationSharing,
    getLocationSharingState,
    getLocationSharingState
  );
}

/**
 * Sincroniza o compartilhamento com o estado desejado. Monte uma vez, na raiz
 * do app (`LocationSharingSync`): o compartilhamento segue de pé fora da tela
 * de ponto.
 */
export function useLocationSharingSync(): void {
  const { isLoaded, isSignedIn, userId } = useAuth();
  const { isAuthenticated } = useConvexAuth();
  const online = useOnline();
  const state = useLocationSharingState();
  // As consultas daqui recusam quem ainda não tem cadastro ativo (primeiro
  // login, antes do `ensureUser`): só rodam com o usuário já carregado.
  const me = useQuery(api.users.getCurrentUser, isAuthenticated ? {} : "skip");
  const ready = isAuthenticated && me != null && me.isActive;
  const mine = useQuery(api.timeClockLocation.getMine, ready ? {} : "skip");
  const startOnServer = useAction(api.timeClockLocation.start);
  const stopOnServer = useMutation(api.timeClockLocation.stop);
  const [now, setNow] = useState(() => Date.now());
  // Voltas do app para a tela: a pessoa pode ter mudado uma permissão nos ajustes.
  const [wakes, setWakes] = useState(0);

  const sharing = state.status === "sharing" ? state : null;
  const sharingSince = sharing?.startedAt ?? null;
  const sharingStopAt = sharing?.stopAt ?? null;
  const sharingUserId = sharing?.userId ?? null;
  const enabled = mine?.enabled === true;
  // Quem não tem o recurso ligado nem compartilha neste aparelho não lê o dia.
  const watching = Boolean(userId) && (enabled || sharing !== null);

  // O dia lido no aparelho, igual ao da tela de ponto (mesma cópia offline).
  const cachedContext = useCachedQuery(
    watching && userId ? `punch-context:${userId}` : null,
    api.timeClockPunch.getContext,
    watching && ready ? { date: toBrtDateKey(now) } : "skip"
  );
  const pending = usePendingPunches(userId);
  // A cópia do aparelho é lida uma vez, na abertura: se a consulta ao vivo
  // falhar por um instante (reconexão), vale a última resposta dela, e não uma
  // cópia de antes da entrada, que faria o compartilhamento parar à toa.
  const [lastLive, setLastLive] = useState<{ userId: string; context: PunchContext } | null>(null);
  const liveContext = cachedContext.fromCache ? undefined : cachedContext.data;
  useEffect(() => {
    if (liveContext !== undefined && userId) setLastLive({ userId, context: liveContext });
  }, [liveContext, userId]);
  const context =
    liveContext ?? (lastLive && lastLive.userId === userId ? lastLive.context : cachedContext.data);
  const day = watching && context !== undefined ? readToday(context, pending, now) : null;
  // `null`: ainda não dá para saber (contexto carregando). Não liga nem desliga.
  const inService = day ? sharesLocationWhen(day.status) : null;

  useEffect(() => {
    if (!watching) return;
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    const subscription = AppState.addEventListener("change", (next) => {
      if (next !== "active") return;
      setNow(Date.now());
      setWakes((count) => count + 1);
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [watching]);

  const end = useCallback(
    async (reason: LocationSharingOffReason | null, tellServer: boolean) => {
      await stopLocationSharing(reason);
      // Sem sinal, o pedido fica na fila do Convex e sobe quando a conexão volta.
      if (tellServer) await stopOnServer({}).catch(() => undefined);
    },
    [stopOnServer]
  );

  // Hora (do aparelho) em que este app abriu o compartilhamento atual.
  const openedAt = useRef(0);

  // Parar: decidido no aparelho, na hora, com ou sem rede.
  const acknowledged = mine ? mine.acknowledgedAt !== null : null;
  const serverSharingSince = mine ? (mine.sharing?.startedAt ?? null) : undefined;
  useEffect(() => {
    if (sharingSince === null || sharingStopAt === null) return;
    // Saiu da conta ou entrou outra pessoa.
    if (isLoaded && (!isSignedIn || userId !== sharingUserId)) {
      void stopLocationSharing(null);
      return;
    }
    if (now >= sharingStopAt) {
      void stopLocationSharing("limit_reached");
      return;
    }
    // Almoço ou saída, inclusive a marcação que ainda está na fila offline.
    if (inService === false) {
      void end("not_in_service", true);
      return;
    }
    if (mine === undefined) return;
    if (!enabled) {
      void stopLocationSharing("not_enabled");
      return;
    }
    if (acknowledged === false) {
      void end("notice_pending", true);
      return;
    }
    // O servidor encerrou ou outro aparelho abriu no lugar: o token daqui morreu.
    // Sem sinal a consulta está parada no tempo e não prova nada.
    const settled = online && now - openedAt.current >= SERVER_GRACE_MS;
    if (settled && serverSharingSince !== sharingSince) void stopLocationSharing("ended");
  }, [
    sharingSince,
    sharingStopAt,
    sharingUserId,
    isLoaded,
    isSignedIn,
    userId,
    now,
    online,
    inService,
    mine,
    enabled,
    acknowledged,
    serverSharingSince,
    end,
  ]);

  // Permissão retirada, localização do aparelho desligada ou tarefa caída.
  // Só com o dia já lido e em serviço: religar a leitura antes de saber disso
  // poderia ler a posição de quem já marcou a saída em outro aparelho.
  useEffect(() => {
    if (sharingSince === null || inService !== true) return;
    let alive = true;
    void verifyLocationSharing().then((problem) => {
      if (alive && problem) void end(problem, true);
    });
    return () => {
      alive = false;
    };
  }, [sharingSince, inService, now, wakes, end]);

  // Ligar: uma tentativa por situação (trecho de trabalho, volta do app para a
  // tela, "Tentar de novo"), para dois aparelhos da mesma pessoa não ficarem
  // tomando o compartilhamento um do outro.
  const want = ready && Boolean(userId) && enabled && acknowledged === true && inService === true;
  const stretch = day?.last ? `${day.last.id}@${day.last.minute}` : "";
  const signature = want ? [userId, stretch, wakes, state.retry].join("|") : null;
  const lastAttempt = useRef<{ signature: string; failedAt: number | null } | null>(null);
  const idle = state.status === "off" && !state.starting;
  // O pedido ao servidor demora: na volta, confere se ainda é para ligar.
  const stillWanted = useRef(want);
  useEffect(() => {
    stillWanted.current = want;
  }, [want]);

  useEffect(() => {
    if (!signature || !userId) {
      // Deixou de valer (almoço, saída, recurso desligado): quando voltar a
      // valer é outra situação, com direito a nova tentativa.
      lastAttempt.current = null;
      return;
    }
    if (!online || !idle) return;
    const last = lastAttempt.current;
    const retryDue = last?.failedAt != null && now - last.failedAt >= RETRY_AFTER_FAILURE_MS;
    if (last?.signature === signature && !retryDue) return;

    const attempt = async () => {
      lastAttempt.current = { signature, failedAt: null };
      setLocationSharingStarting(true);
      try {
        // Antes de abrir no servidor: sem permissão no aparelho não há o que abrir.
        const blocked = await checkLocationSharingDevice();
        if (blocked) {
          setLocationSharingOff(blocked);
          return;
        }
        const result = await startOnServer({});
        if (result.status === "off") {
          setLocationSharingOff(result.reason);
          return;
        }
        // A pessoa marcou o almoço ou a saída enquanto o servidor respondia.
        if (!stillWanted.current) {
          setLocationSharingOff(null);
          await stopOnServer({}).catch(() => undefined);
          return;
        }
        // Marcado antes de o estado virar "compartilhando": a consulta do
        // servidor ainda pode mostrar o compartilhamento anterior por um instante.
        openedAt.current = Date.now();
        const outcome = await startLocationSharing({
          token: result.token,
          userId,
          endpoint: `${convexSiteUrl(env.EXPO_PUBLIC_CONVEX_URL)}/time-clock/location`,
          startedAt: result.startedAt,
          expiresAt: result.expiresAt,
        });
        // O servidor abriu, mas o aparelho não conseguiu ler: apaga lá também.
        if (outcome !== "sharing") await stopOnServer({}).catch(() => undefined);
      } catch {
        // Falha de rede: fica desligado e tenta de novo mais tarde.
        lastAttempt.current = { signature, failedAt: Date.now() };
        setLocationSharingStarting(false);
      }
    };
    const timer = setTimeout(() => void attempt(), START_DELAY_MS);
    return () => clearTimeout(timer);
  }, [signature, userId, online, idle, now, startOnServer, stopOnServer]);
}
