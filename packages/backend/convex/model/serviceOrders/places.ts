import { v, type Infer } from "convex/values";
import { distanceKm } from "@rlpapp/shared/manutencao/route";
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { type AddressLookupResult, GEOCODER_SPACING_MS } from "../engineering/addressGeocoder";
import type { VisitPoint } from "./input";
import { startOfDay } from "./recurringVisits";

// Onde fica cada endereço visitado. O check-in do técnico diz a posição de
// graça; antes da primeira visita, ela sai da busca do endereço (o mesmo serviço
// das obras). Uma busca por vez: quem grava o resultado agenda a próxima.

export const placeValidator = v.object({ lat: v.number(), lng: v.number() });
export type Place = Infer<typeof placeValidator>;

const DAY_MS = 24 * 60 * 60 * 1000;
/** Precisão do GPS a partir da qual o check-in não diz onde é o cliente. */
const MAX_ACCURACY_M = 150;
/** Check-in mais longe que isto do número achado no mapa foi feito fora do cliente. */
const MAX_DRIFT_KM = 3;
const RETRY_NOT_FOUND_MS = 7 * DAY_MS;
/** O serviço de busca é um só: enquanto a fila das obras anda, esta espera. */
const BUSY_RETRY_MS = 60_000;
const DAYS_AHEAD = 7;
const ORDER_LIMIT = 1000;

const placeKey = (address: string) => address.trim().replace(/\s+/g, " ").toLowerCase();

async function findPlace(ctx: QueryCtx, address: string): Promise<Doc<"visitPlaces"> | null> {
  return await ctx.db
    .query("visitPlaces")
    .withIndex("by_key", (q) => q.eq("key", placeKey(address)))
    .first();
}

/** A posição de cada OS, na mesma ordem; `null` quando ainda não se sabe. */
export async function placesOf(
  ctx: QueryCtx,
  orders: Pick<Doc<"serviceOrders">, "address">[]
): Promise<Array<Place | null>> {
  const known = new Map<string, Place | null>();
  const places: Array<Place | null> = [];
  for (const { address } of orders) {
    if (!address) {
      places.push(null);
      continue;
    }
    const key = placeKey(address);
    if (!known.has(key)) {
      const place = await findPlace(ctx, address);
      known.set(
        key,
        place?.lat !== undefined && place.lng !== undefined
          ? { lat: place.lat, lng: place.lng }
          : null
      );
    }
    places.push(known.get(key) ?? null);
  }
  return places;
}

/**
 * A hora foi combinada com o cliente? A visita que se agenda sozinha nasce às 9h
 * (ou na hora em que foi criada, quando o dia já passou): essa a rota encaixa
 * onde for melhor. Remarcada para outra hora, passa a valer a hora.
 */
export function hasFixedTime(order: Doc<"serviceOrders">): boolean {
  const { scheduledFor, createdAt } = order;
  if (scheduledFor === undefined) return false;
  if (!order.planId && !order.routineId && !order.repairQuoteId) return true;
  return scheduledFor !== createdAt && scheduledFor - startOfDay(scheduledFor) !== 9 * 60 * 60 * 1000;
}

/** O check-in diz onde fica o cliente e vale mais que a busca do endereço. */
export async function rememberVisitPlace(
  ctx: MutationCtx,
  address: string | undefined,
  { lat, lng, accuracy }: VisitPoint
): Promise<void> {
  if (!address || lat === undefined || lng === undefined) return;
  if (accuracy !== undefined && accuracy > MAX_ACCURACY_M) return;
  const place = await findPlace(ctx, address);
  if (place?.source === "address" && !place.approximate && place.lat !== undefined && place.lng !== undefined) {
    if (distanceKm({ lat: place.lat, lng: place.lng }, { lat, lng }) > MAX_DRIFT_KM) return;
  }
  const found = {
    status: "found" as const,
    source: "visit" as const,
    lat,
    lng,
    approximate: undefined,
    checkedAt: Date.now(),
  };
  if (place) await ctx.db.patch("visitPlaces", place._id, found);
  else await ctx.db.insert("visitPlaces", { key: placeKey(address), address, ...found });
}

async function nextQueued(ctx: QueryCtx): Promise<Doc<"visitPlaces"> | null> {
  return await ctx.db
    .query("visitPlaces")
    .withIndex("by_status", (q) => q.eq("status", "queued"))
    .first();
}

/** Põe o endereço na fila, se ainda não se sabe onde fica. Devolve se entrou agora. */
async function enqueue(ctx: MutationCtx, address: string): Promise<boolean> {
  const place = await findPlace(ctx, address);
  const now = Date.now();
  if (!place) {
    const key = placeKey(address);
    await ctx.db.insert("visitPlaces", { key, address, status: "queued", checkedAt: now });
    return true;
  }
  const retry =
    place.status === "failed" ||
    (place.status === "not_found" && now - place.checkedAt >= RETRY_NOT_FOUND_MS);
  if (retry) await ctx.db.patch("visitPlaces", place._id, { status: "queued", checkedAt: now });
  return retry;
}

/** Busca já o endereço de uma visita aberta ou alterada pelo escritório. */
export async function wantPlace(ctx: MutationCtx, address: string | undefined): Promise<void> {
  if (!address?.trim()) return;
  // Havendo fila, há quem a atenda.
  const running = (await nextQueued(ctx)) !== null;
  if ((await enqueue(ctx, address)) && !running) {
    await ctx.scheduler.runAfter(0, internal.visitRoutes.drain, {});
  }
}

/** Todo dia: os endereços das visitas da semana. Retoma também uma fila que parou. */
export async function requestMissingPlaces(ctx: MutationCtx): Promise<void> {
  const today = startOfDay(Date.now());
  const orders = await ctx.db
    .query("serviceOrders")
    .withIndex("by_date", (q) => q.gte("date", today).lt("date", today + DAYS_AHEAD * DAY_MS))
    .take(ORDER_LIMIT);
  for (const order of orders) {
    if (order.status === "scheduled" && order.address) await enqueue(ctx, order.address);
  }
  if (await nextQueued(ctx)) await ctx.scheduler.runAfter(0, internal.visitRoutes.drain, {});
}

/** O próximo endereço a buscar; `null` quando não há ou quando a vez é das obras. */
export async function claimNextPlace(
  ctx: MutationCtx
): Promise<{ placeId: Id<"visitPlaces">; address: string } | null> {
  const next = await nextQueued(ctx);
  if (!next) return null;
  const projects = await ctx.db.query("addressLookupQueue").first();
  if (projects && projects.leaseUntil > Date.now()) {
    await ctx.scheduler.runAfter(BUSY_RETRY_MS, internal.visitRoutes.drain, {});
    return null;
  }
  return { placeId: next._id, address: next.address };
}

export async function savePlace(
  ctx: MutationCtx,
  { placeId, result }: { placeId: Id<"visitPlaces">; result: AddressLookupResult }
): Promise<void> {
  const place = await ctx.db.get("visitPlaces", placeId);
  // Um check-in no meio da busca já respondeu.
  if (place?.status === "queued") {
    await ctx.db.patch("visitPlaces", placeId, {
      status: result.status,
      checkedAt: Date.now(),
      ...(result.status === "found"
        ? {
            source: "address" as const,
            lat: result.latitude,
            lng: result.longitude,
            approximate: result.approximate || undefined,
          }
        : {}),
    });
  }
  if (await nextQueued(ctx)) {
    await ctx.scheduler.runAfter(GEOCODER_SPACING_MS, internal.visitRoutes.drain, {});
  }
}
