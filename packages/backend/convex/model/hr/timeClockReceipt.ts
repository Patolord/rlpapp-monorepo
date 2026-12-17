/**
 * Ponto (REP-P): comprovante de registro de ponto do trabalhador (Portaria
 * MTP nº 671/2021, arts. 79 e 80). Os rótulos e o texto ficam em
 * `@rlpapp/shared/rh/punchReceipt`; aqui, os dados de uma marcação.
 *
 * O empregador é o do último registro "2" da ARP antes do NSR da marcação
 * (como estava quando ela foi feita); para as marcações de antes do primeiro
 * registro "2", a identificação atual. O CPF e o hash são os gravados com a
 * marcação. A pessoa vê o comprovante logo depois de marcar e depois, em
 * "Minhas marcações" (art. 80, II e III).
 */

import type { PunchReceiptData } from "@rlpapp/shared/rh/punchReceipt";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { notFound } from "../../lib/domainErrors";
import { latestEmployerEvent } from "./timeClockArp";
import { getRepIdentity } from "./timeClockDb";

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

/** Comprovante de uma marcação da própria pessoa. */
export async function getMyPunchReceipt(
  ctx: QueryCtx,
  user: Doc<"users">,
  punchId: Id<"clockPunches">
): Promise<PunchReceiptData> {
  const punch = await ctx.db.get("clockPunches", punchId);
  if (!punch || punch.userId !== user._id) throw notFound("Marcação não encontrada");
  return await buildPunchReceiptData(ctx, punch);
}
