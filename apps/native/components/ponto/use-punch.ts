import { useAuth } from "@clerk/expo";
import { api } from "@rlpapp/backend/convex/_generated/api";
import {
  brtMinuteOfDay,
  PUNCH_ROLE_LABEL,
  suggestMissed,
  type MissedPunch,
  type PunchPrompt,
  type PunchPromptOption,
  type PunchSlot,
} from "@upcraft/ponto/pontoDay";
import { useMutation } from "convex/react";
import Constants from "expo-constants";
import * as Location from "expo-location";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform } from "react-native";

import type { PunchPhoto } from "@/components/ponto/punch-camera";
import type { Receipt } from "@/components/ponto/punch-receipt";
import { useToast } from "@/components/ui";
import { toBrtDateKey } from "@/lib/brt-date";
import { getErrorMessage } from "@/lib/errors";
import { nearestWorksite } from "@/lib/geo";
import { planPunch, readToday, scheduleOf } from "@/lib/punch-plan";
import { addPendingPunch, newClientPunchId, persistPunchPhoto } from "@/lib/punch-queue";
import { syncPunchReminders } from "@/lib/punch-reminders";
import { captureClock } from "@/lib/server-clock";
import { uploadPhotos } from "@/lib/upload-photos";
import { useCachedQuery } from "@/lib/use-cached-query";
import { useOnline } from "@/lib/use-online";
import { usePendingPunches } from "@/lib/use-pending-punches";
import { useServerClock } from "@/lib/use-server-clock";

/** A foto vale 5 minutos. */
const PHOTO_MAX_AGE_MS = 5 * 60 * 1000;
const LOCATION_TIMEOUT_MS = 15_000;
/** Posição mais velha que isto é lida de novo na hora de registrar. */
const LOCATION_MAX_AGE_MS = 60_000;

type Position = {
  latitude: number;
  longitude: number;
  accuracyMeters?: number;
};

type LocationState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ok"; position: Position; obtainedAt: number }
  | { status: "error"; message: string };

function locationErrorMessage(error: unknown): string {
  // eslint-disable-next-line no-restricted-properties -- erro do expo-location, não do Convex
  const message = error instanceof Error ? error.message : "";
  if (/timeout|tempo/i.test(message)) {
    return "Tempo esgotado ao obter localização. Verifique se o GPS está ligado e tente novamente.";
  }
  return "Não foi possível obter sua localização. Verifique se a localização do aparelho está ativada e tente novamente.";
}

async function readPosition(): Promise<Position> {
  const permission = await Location.requestForegroundPermissionsAsync();
  if (!permission.granted) {
    throw new Error("Permita o acesso à localização para registrar o ponto.");
  }
  const timeout = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error("timeout")), LOCATION_TIMEOUT_MS)
  );
  const result = await Promise.race([
    Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Highest }),
    timeout,
  ]);
  return {
    latitude: result.coords.latitude,
    longitude: result.coords.longitude,
    accuracyMeters: result.coords.accuracy ?? undefined,
  };
}

function deviceInfo() {
  return {
    deviceModel: `${Platform.OS} ${Constants.deviceName ?? ""}`.trim(),
    appVersion: Constants.expoConfig?.version ?? undefined,
  };
}

type PromptState =
  | { mode: "punch"; prompt: PunchPrompt; nowMinute: number }
  | { mode: "forgot"; prompt: PunchPrompt; nowMinute: number };

type RegisterChoice = {
  declaredRole?: PunchPromptOption["declaredRole"];
  missed?: MissedPunch[];
  /** Justificativa dos horários esquecidos. */
  missedReason?: string;
};

/**
 * Marcação de ponto (no modelo de um REP-P), sem a tela: foto (opcional ou
 * obrigatória), localização e um botão que já diz o que vai registrar
 * ("Registrar saída para almoço"). No caminho normal é um toque só; quando
 * algo não bate (marcação esquecida, toque repetido, volta depois da saída) o
 * app pergunta antes, com os horários já sugeridos. A pergunta nunca impede a
 * marcação. Sem internet a marcação entra na fila e sobe sozinha depois.
 * Serve às duas telas: a do escritório e a das áreas do técnico.
 */
export function usePunch() {
  const toast = useToast();
  const online = useOnline();
  const { userId } = useAuth();
  // Relógio da tela: a hora do servidor (o relógio do REP-P), não a do aparelho.
  const serverClock = useServerClock(online);
  const now = serverClock.now;
  const today = toBrtDateKey(now);
  // Sem sinal, a tela abre com o último contexto salvo (decisão 21).
  const cachedContext = useCachedQuery(userId ? `punch-context:${userId}` : null, api.timeClockPunch.getContext, { date: today });
  const context = cachedContext.data;
  const register = useMutation(api.timeClockPunch.register);
  const requestMissed = useMutation(api.timeClockPunch.requestMissed);
  const generateUploadUrl = useMutation(api.timeClockPunch.generatePhotoUploadUrl);

  const [photo, setPhoto] = useState<PunchPhoto | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [location, setLocation] = useState<LocationState>({ status: "idle" });
  const [sending, setSending] = useState(false);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  // Fila offline deste aparelho (só as marcações deste usuário).
  const pending = usePendingPunches(userId);
  const [prompt, setPrompt] = useState<PromptState | null>(null);
  const locationRequested = useRef(false);
  // Pergunta "Registrar mesmo assim?" aberta, com o que fazer se a pessoa confirmar.
  // A confirmação guarda o que fazer como dado: o registro roda com o estado
  // da hora do toque (conexão inclusive), não o da hora da pergunta.
  const [confirm, setConfirm] = useState<
    | { description: string; then: "press"; withoutLocation: boolean }
    | { description: string; then: "register"; choice: RegisterChoice }
    | null
  >(null);
  // A pessoa já aceitou registrar sem localização neste toque.
  const locationWaived = useRef(false);

  // O dia lido no aparelho (marcações de hoje + fila offline) e o próximo toque.
  const todayRead = useMemo(() => readToday(context, pending, now), [context, pending, now]);
  const plan = useMemo(() => planPunch(context, pending, now), [context, pending, now]);

  // Lembretes locais acompanham o dia (volta do almoço, almoço, saída).
  // Assinatura do que os lembretes usam (data, jornada, papéis e horários do
  // dia lido): muda quando o dia muda, não a cada segundo do relógio.
  const schedule = scheduleOf(context, today);
  const reminderKey = [
    today,
    schedule.startMinute,
    schedule.endMinute,
    schedule.lunchMinutes,
    schedule.lunchWindowStartMinute,
    schedule.lunchWindowEndMinute,
    todayRead.items.map((item) => `${item.role}@${item.minute}`).join(","),
  ].join("|");
  useEffect(() => {
    if (!context?.allowed) return;
    void syncPunchReminders(readToday(context, pending, Date.now()), scheduleOf(context, today));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a assinatura cobre o dia e a jornada
  }, [reminderKey, context?.allowed]);

  const obtainLocation = useCallback(async (): Promise<Position> => {
    setLocation({ status: "loading" });
    try {
      const position = await readPosition();
      setLocation({ status: "ok", position, obtainedAt: Date.now() });
      return position;
    } catch (error) {
      setLocation({ status: "error", message: locationErrorMessage(error) });
      throw error;
    }
  }, []);

  const rules = context?.rules;
  useEffect(() => {
    if (!rules || locationRequested.current) return;
    locationRequested.current = true;
    obtainLocation().catch(() => undefined);
  }, [rules, obtainLocation]);

  // A foto guarda a hora do aparelho: a idade conta pelo mesmo relógio.
  const photoAgeMs = photo ? Date.now() - photo.capturedAt : 0;
  const photoExpired = photo !== null && photoAgeMs > PHOTO_MAX_AGE_MS;
  const photoSecondsLeft = photo ? Math.max(0, Math.ceil((PHOTO_MAX_AGE_MS - photoAgeMs) / 1000)) : 0;

  const preview = useMemo(() => {
    if (!context || location.status !== "ok") return null;
    return nearestWorksite(location.position, context.worksites);
  }, [context, location]);

  const locationReady = location.status === "ok";
  const locating = location.status === "loading" || location.status === "idle";
  // Foto e localização são pedidas, mas nunca impedem a marcação: o que faltar
  // vai como alerta para o RH (recusar empurraria o horário para o "horário
  // informado", a prova mais fraca do ponto).
  const canRegister = !!context?.allowed && !sending && !(rules?.locationRequired && locating);

  /** Toque no botão: confere foto e local e, se algo falta, pergunta antes. */
  function handlePress() {
    if (!context?.allowed || !rules || sending || !userId) return;
    if (rules.locationRequired && locating) {
      toast.error("Aguarde a localização ser obtida.");
      return;
    }
    const missing = [
      rules.photoRequired && !photo ? "a foto" : null,
      rules.photoRequired && photoExpired ? "uma foto nova (a atual expirou)" : null,
      rules.locationRequired && !locationReady ? "a localização" : null,
    ].filter((item): item is string => item !== null);
    locationWaived.current = false;
    if (missing.length > 0) {
      const withoutLocation = rules.locationRequired && !locationReady;
      setConfirm({
        description: `Falta ${missing.join(" e ")}. A marcação é registrada no horário de agora e o RH recebe um alerta para conferir.`,
        then: "press",
        withoutLocation,
      });
      return;
    }
    proceedPress();
  }

  function proceedPress() {
    if (!context?.allowed || !rules || sending || !userId) return;
    const at = Date.now();
    const next = planPunch(context, pending, at);
    if (next.prompt) {
      setPrompt({ mode: "punch", prompt: next.prompt, nowMinute: brtMinuteOfDay(at) });
      return;
    }
    void handleRegister({});
  }

  /** "Esqueci" num quadro do dia: só o horário, que vai para o RH. */
  function handleForgot(slot: PunchSlot) {
    const at = Date.now();
    const nowMinute = brtMinuteOfDay(at);
    const missed = suggestMissed(todayRead, scheduleOf(context, today), [slot], nowMinute);
    if (missed.length === 0) {
      toast.error("Não cabe um horário entre as marcações de hoje. Fale com o RH.");
      return;
    }
    setPrompt({
      mode: "forgot",
      nowMinute,
      prompt: {
        title: `Esqueci: ${PUNCH_ROLE_LABEL[slot].toLowerCase()}`,
        message: "Confira o horário. O RH recebe e confere.",
        missed,
        options: [{ key: "send", label: "Enviar para o RH", missed }],
      },
    });
  }

  async function sendForgot(missed: MissedPunch[], reason: string) {
    if (!online) {
      toast.error("Sem conexão. Tente de novo quando o sinal voltar.");
      return;
    }
    try {
      for (const item of missed) {
        await requestMissed({ date: today, role: item.slot, minute: item.minute, reason });
      }
      toast.show("Horário enviado para o RH.");
    } catch (error) {
      toast.error(getErrorMessage(error, "Não foi possível enviar o horário"));
    }
  }

  function handleChoice(option: PunchPromptOption, reason: string) {
    const current = prompt;
    setPrompt(null);
    if (!current || option.cancel) return;
    if (current.mode === "forgot") {
      void sendForgot(option.missed, reason);
      return;
    }
    void handleRegister({
      declaredRole: option.declaredRole,
      missed: option.missed,
      missedReason: reason || undefined,
    });
  }

  async function handleRegister(choice: RegisterChoice) {
    if (!context?.allowed || !rules || sending || !userId) return;
    setSending(true);

    // A posição enviada é a de agora: uma leitura antiga (tela aberta há
    // tempo) é refeita antes de registrar.
    // A confirmação pode ter vindo de uma tentativa com uma posição antiga.
    // Nesse caso, descarte também a posição guardada naquela tentativa.
    const skipLocation = locationWaived.current;
    let position = !skipLocation && location.status === "ok" ? location.position : undefined;
    const stale =
      location.status !== "ok" || Date.now() - location.obtainedAt > LOCATION_MAX_AGE_MS;
    if (!skipLocation && (rules.locationRequired || position) && stale) {
      try {
        position = await obtainLocation();
      } catch {
        // Sem localização a marcação vai assim mesmo (o servidor marca o
        // alerta), mas só depois de a pessoa confirmar.
        position = undefined;
        if (rules.locationRequired) {
          setSending(false);
          setConfirm({
            description:
              "Não deu para ler a localização agora. A marcação é registrada no horário de agora, sem localização, e o RH recebe um alerta para conferir.",
            then: "register",
            choice,
          });
          return;
        }
      }
    }

    const clientPunchId = newClientPunchId();
    const capturedAt = Date.now();
    // Referência para o servidor conferir o relógio do aparelho se a marcação
    // for para a fila (sem internet).
    const capturedClock = captureClock();
    const base = {
      clientPunchId,
      capturedAt,
      latitude: position?.latitude,
      longitude: position?.longitude,
      accuracyMeters: position?.accuracyMeters,
      photoCapturedAt: photo?.capturedAt,
      declaredRole: choice.declaredRole,
      missed: choice.missed?.length
        ? choice.missed.map((item) => ({ role: item.slot, minute: item.minute }))
        : undefined,
      missedReason: choice.missed?.length ? choice.missedReason : undefined,
      ...deviceInfo(),
    };

    const queue = async (reason?: string) => {
      await addPendingPunch({
        ...base,
        userId,
        photoUri: photo ? persistPunchPhoto(photo.uri, clientPunchId) : undefined,
        clock: capturedClock,
      });
      setPhoto(null);
      toast.show(
        reason ??
          "Sem conexão: marcação guardada no aparelho e será enviada automaticamente."
      );
    };

    try {
      if (!online) {
        await queue();
        return;
      }
      let photoStorageId: Awaited<ReturnType<typeof uploadPhotos>>[number] | undefined;
      if (photo) {
        [photoStorageId] = await uploadPhotos(generateUploadUrl, [photo.uri], { original: true });
      }
      const result = await register({ ...base, photoStorageId });
      setReceipt(result);
      setPhoto(null);
    } catch (error) {
      const message = getErrorMessage(error, "Erro ao registrar ponto");
      // Erros de rede: guarda e tenta depois. Erros de regra: mostra na hora.
      if (/network|fetch|conex|timeout|socket/i.test(message) || !online) {
        await queue("Falha de conexão: marcação guardada e será reenviada.");
      } else {
        toast.error(message);
      }
    } finally {
      setSending(false);
    }
  }
  /** Resposta à pergunta "Registrar mesmo assim?". */
  function handleConfirm() {
    const current = confirm;
    setConfirm(null);
    if (!current) return;
    if (current.then === "press") {
      locationWaived.current = current.withoutLocation;
      proceedPress();
    } else {
      locationWaived.current = true;
      void handleRegister(current.choice);
    }
  }

  return {
    context,
    fromCache: cachedContext.fromCache,
    cachedAt: cachedContext.cachedAt,
    online,
    serverClock,
    now,
    today,
    /** O dia lido no aparelho e o que o próximo toque registra. */
    day: todayRead,
    actionLabel: plan.actionLabel,
    nextRole: plan.role,
    /** Um horário esquecido enviado junto com uma marcação ficou de fora. */
    missedNotSent: (context?.punches ?? []).some((punch) => punch.date === today && (punch.missedNotSent ?? 0) > 0),
    pending,
    photo,
    photoExpired,
    photoSecondsLeft,
    location,
    /** Obra com cerca mais perto da posição lida. */
    worksite: preview,
    refreshLocation: () => void obtainLocation().catch(() => undefined),
    sending,
    canRegister,
    press: handlePress,
    forgot: handleForgot,
    openCamera: () => setCameraOpen(true),
    /** O que `PunchDialogs` mostra por cima da tela. */
    dialogs: {
      cameraOpen,
      closeCamera: () => setCameraOpen(false),
      capture: (captured: PunchPhoto) => {
        setPhoto(captured);
        setCameraOpen(false);
      },
      prompt,
      choose: handleChoice,
      closePrompt: () => setPrompt(null),
      confirm,
      acceptConfirm: handleConfirm,
      closeConfirm: () => setConfirm(null),
      receipt,
      closeReceipt: () => setReceipt(null),
    },
  };
}

export type Punch = ReturnType<typeof usePunch>;
