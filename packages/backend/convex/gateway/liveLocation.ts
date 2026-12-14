import type { HttpRouter } from "convex/server";
import { internal } from "../_generated/api";
import { httpAction } from "../_generated/server";
import { hashAgentToken } from "../lib/agentTokens";

// Envio de posição do app em segundo plano (localização em serviço).
//
// Com o app fora da tela não há sessão do Clerk, então o envio se identifica
// pelo token que `timeClockLocation.start` devolveu
// (`Authorization: Bearer <token>`). O token só serve para gravar a última
// posição do próprio compartilhamento e morre com ele.
//
// Respostas: 204 gravado; 410 o compartilhamento acabou (o app para de
// enviar); 400 corpo inválido; 401 sem token.

const LIVE_LOCATION_PATH = "/time-clock/location";
const MAX_BODY_BYTES = 2048;

function finiteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

const handleLiveLocationPing = httpAction(async (ctx, request) => {
  const headers = { "Cache-Control": "no-store" };
  const authorization = request.headers.get("Authorization") ?? "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
  if (!token) return new Response(null, { status: 401, headers });

  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return new Response(null, { status: 400, headers });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return new Response(null, { status: 400, headers });
  }
  if (typeof body !== "object" || body === null) {
    return new Response(null, { status: 400, headers });
  }
  const { latitude, longitude, accuracyMeters, capturedAt, sentAt } = body as Record<
    string,
    unknown
  >;
  if (!finiteNumber(latitude) || !finiteNumber(longitude) || !finiteNumber(capturedAt)) {
    return new Response(null, { status: 400, headers });
  }

  const result = await ctx.runMutation(internal.timeClockLocation.recordPing, {
    tokenHash: await hashAgentToken(token),
    latitude,
    longitude,
    accuracyMeters: finiteNumber(accuracyMeters) ? accuracyMeters : undefined,
    capturedAt,
    sentAt: finiteNumber(sentAt) ? sentAt : undefined,
  });
  const status = result === "ok" ? 204 : result === "ended" ? 410 : 400;
  return new Response(null, { status, headers });
});

export function registerLiveLocationRoutes(http: HttpRouter): void {
  http.route({ path: LIVE_LOCATION_PATH, method: "POST", handler: handleLiveLocationPing });
}
