/**
 * Ponto (REP-P): comprovante de registro de ponto do trabalhador (Portaria
 * MTP nº 671/2021, arts. 79 e 80). Os rótulos e o texto ficam em
 * `@upcraft/ponto/punchReceipt`; aqui, os dados de uma marcação.
 *
 * O empregador é o do último registro "2" da ARP antes do NSR da marcação
 * (como estava quando ela foi feita); para as marcações de antes do primeiro
 * registro "2", a identificação atual. O CPF e o hash são os gravados com a
 * marcação. A pessoa vê o comprovante logo depois de marcar e depois, em
 * "Minhas marcações" (art. 80, II e III).
 */

import type { PunchReceiptData } from "../../logic/punchReceipt";
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import type { MutationCtx, UserId } from "../lib/effects";
import { notFound } from "../lib/errors";
import { latestEmployerEvent } from "./timeClockArp";
import { getRepIdentity } from "./timeClockDb";
import { findPunch } from "./timeClockIds";

/** Quem pede: a pessoa e se ela vê as marcações de todos (o RH, no app). */
export type ReceiptViewer = { userId: UserId; canReadAll: boolean };

type Ctx = QueryCtx | MutationCtx;

export async function buildPunchReceiptData(
  ctx: Ctx,
  punch: Doc<"clockPunches">
): Promise<PunchReceiptData> {
  const identity = await getRepIdentity(ctx);
  const event = await latestEmployerEvent(ctx, punch.nsr);
  const employer = event
    ? {
        name: event.employerName,
        document: event.employerDocument,
        cnoOrCaepf: event.cnoOrCaepf ?? null,
        serviceLocation: event.serviceLocation ?? null,
      }
    : {
        name: identity?.employerName ?? null,
        document: identity?.employerDocument ?? null,
        cnoOrCaepf: identity?.cnoOrCaepf ?? null,
        serviceLocation: identity?.serviceLocation ?? null,
      };
  // Local: a obra da cerca em que a marcação foi feita; fora de uma cerca,
  // o local do estabelecimento.
  const worksite = punch.geofenceStatus === "inside" ? (punch.projectName ?? null) : null;
  return {
    nsr: punch.nsr,
    employerName: employer.name,
    employerDocument: employer.document,
    employerCnoOrCaepf: employer.cnoOrCaepf,
    serviceLocation: worksite ? `Obra ${worksite}` : employer.serviceLocation,
    employeeName: punch.personName,
    employeeCpf: punch.cpf ?? null,
    punchedAt: punch.punchedAt,
    inpiNumber: identity?.inpiNumber ?? null,
    hash: punch.afdHash ?? null,
  };
}

/**
 * Dados do PDF do comprovante: a própria pessoa vê só as suas marcações; quem
 * vê as de todos (`canReadAll`, o RH) vê o de qualquer marcação. Vai junto a desenvolvedora do
 * REP-P (configurada em Arquivos fiscais), para o rodapé do PDF.
 */
export async function getPunchReceiptForPdf(
  ctx: QueryCtx,
  viewer: ReceiptViewer,
  punchId: string
): Promise<{
  receipt: PunchReceiptData;
  developer: { name: string; document: string | null } | null;
}> {
  const punch = await findPunch(ctx, punchId);
  if (!punch || (punch.userId !== viewer.userId && !viewer.canReadAll)) {
    throw notFound("Marcação não encontrada");
  }
  const identity = await getRepIdentity(ctx);
  const developerName = identity?.developerName?.trim() || identity?.employerName?.trim() || null;
  const developerDocument = identity?.developerDocument || identity?.employerDocument || null;
  return {
    receipt: await buildPunchReceiptData(ctx, punch),
    developer: developerName ? { name: developerName, document: developerDocument } : null,
  };
}

/** Comprovante de uma marcação da própria pessoa. */
export async function getMyPunchReceipt(
  ctx: QueryCtx,
  userId: UserId,
  punchId: string
): Promise<PunchReceiptData> {
  const punch = await findPunch(ctx, punchId);
  if (!punch || punch.userId !== userId) throw notFound("Marcação não encontrada");
  return await buildPunchReceiptData(ctx, punch);
}
