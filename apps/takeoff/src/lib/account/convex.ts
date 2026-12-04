import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { errorMessage } from "@rlpapp/shared/errors";
import type {
  TakeoffPassPhaseId,
  TakeoffPassPhaseReport,
  TakeoffPassPlanSnapshot,
  TakeoffPassState,
} from "@rlpapp/shared/takeoff/agentPass";
import type { TakeoffAgentRunPurpose } from "@rlpapp/shared/takeoff/agentRunPurpose";
import { ConvexHttpClient } from "convex/browser";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import type { RemoteCatalog } from "../catalog";
import { parseRemoteCatalogResponse } from "../catalog";
import type { ProposalBody, SendOutcome, SignedInProposal } from "../catalogRemote";
import { getConvexUrl } from "./config";
import { getJwt, SignedOutError } from "./session";

/**
 * Typed calls to the company backend as the signed-in user: the backend's own function
 * references and types (`api.*` from @rlpapp/backend), authenticated with the account's JWT.
 * Access follows the user's permissions there (engineering or purchasing).
 */

let client: ConvexHttpClient | null = null;
let clientUrl: string | null = null;
const getClient = (): ConvexHttpClient => {
  const url = getConvexUrl();
  if (!client || clientUrl !== url) {
    client = new ConvexHttpClient(url);
    clientUrl = url;
  }
  return client;
};

/**
 * Run a call with the current JWT. A refusal that is not a domain error (ConvexError) may be an
 * expired or rotated JWT: renew it and try once more. A revoked device token surfaces as
 * SignedOutError from the renewal.
 */
async function asUser<T>(call: (c: ConvexHttpClient) => Promise<T>): Promise<T> {
  const c = getClient();
  c.setAuth(await getJwt());
  try {
    return await call(c);
  } catch (e) {
    if (e instanceof ConvexError) throw e;
    c.setAuth(await getJwt(true));
    return await call(c);
  }
}

/** The company catalog (`takeoffCatalog.current`), parsed like the token route's JSON. */
export async function fetchCatalogAsUser(): Promise<RemoteCatalog> {
  const snapshot = await asUser((c) => c.query(api.takeoffCatalog.current, {}));
  return parseRemoteCatalogResponse(snapshot);
}

export type FamilyPriceHistory = FunctionReturnType<typeof api.priceEvents.familyHistory>;

/**
 * Price history of the comparable item a company material belongs to (its family): every
 * variant with its reference and every supplier's quotes of the last twelve months.
 */
export function fetchFamilyHistoryAsUser(materialId: string): Promise<FamilyPriceHistory> {
  return asUser((c) =>
    c.query(api.priceEvents.familyHistory, {
      materialId: materialId as Id<"materials">,
      now: Date.now(),
    }),
  );
}

/** Only the fields the mutation accepts: queued bodies of older versions may carry others. */
export function signedInProposalArgs(body: ProposalBody): SignedInProposal {
  return {
    clientId: body.clientId,
    materialId: body.materialId,
    name: body.name,
    variantLabel: body.variantLabel,
    spec: body.spec,
    category: body.category,
    unit: body.unit,
    dimensions: body.dimensions,
    unitPrice: body.unitPrice,
    priceDate: body.priceDate,
    takeoffName: body.takeoffName,
  };
}

export const PROPOSAL_FORBIDDEN_MESSAGE =
  "sua conta não tem permissão para enviar materiais a compras (é preciso engenharia ou " +
  "compras); peça o acesso a um administrador";

/**
 * What a failed `proposeAsUser` call means for the queued proposal. Domain refusals (ConvexError:
 * invalid proposal, unknown material) are final. Access refusals (FORBIDDEN: an account with
 * only the takeoff access, or deactivated; UNAUTHENTICATED) are about the account, not the
 * proposal: it stays queued for when the account gets the access or another one signs in.
 * Anything else is retried later too.
 */
export function proposalFailure(e: unknown): Exclude<SendOutcome, { kind: "sent" }> {
  if (e instanceof ConvexError) {
    const data = e.data as { code?: unknown; message?: unknown } | string;
    if (typeof data === "string") return { kind: "rejected", message: data };
    if (data?.code === "FORBIDDEN") {
      return {
        kind: "retry",
        message: /desativado/i.test(String(data.message ?? ""))
          ? "sua conta está desativada no app da empresa"
          : PROPOSAL_FORBIDDEN_MESSAGE,
      };
    }
    if (data?.code === "UNAUTHENTICATED") {
      return { kind: "retry", message: "entre de novo com a conta da empresa" };
    }
    const message =
      typeof data?.message === "string" ? data.message : String(data?.code ?? "recusado");
    return { kind: "rejected", message };
  }
  return { kind: "retry", message: errorMessage(e, String(e)) };
}

/**
 * `takeoffMaterials.proposeAsUser`: the requester is the signed-in user. Failures are classified
 * by `proposalFailure`. SignedOutError propagates: the caller drops the session and keeps the
 * proposal queued.
 */
export async function sendProposalAsUser(body: ProposalBody): Promise<SendOutcome> {
  try {
    const result = await asUser((c) =>
      c.mutation(api.takeoffMaterials.proposeAsUser, signedInProposalArgs(body)),
    );
    return { kind: "sent", result };
  } catch (e) {
    if (e instanceof SignedOutError) throw e;
    return proposalFailure(e);
  }
}

// ---------------------------------------------------------------------------
// Approved budget → company app (takeoffs.desktopPublishOptions / publishFromDesktop /
// removeFromDesktop)
// ---------------------------------------------------------------------------

/** Whether the user may send, the obras to choose from and where this takeoff already went. */
export type PublishOptions = FunctionReturnType<typeof api.takeoffs.desktopPublishOptions>;
export type PublishObra = PublishOptions["projects"][number];
export type PublishArgs = FunctionArgs<typeof api.takeoffs.publishFromDesktop>;
export type PublishResult = FunctionReturnType<typeof api.takeoffs.publishFromDesktop>;

export function fetchPublishOptionsAsUser(externalId?: string): Promise<PublishOptions> {
  return asUser((c) => c.query(api.takeoffs.desktopPublishOptions, { externalId }));
}

/**
 * `takeoffs.publishFromDesktop`: creates or updates the approved budget of `externalId`. A retry
 * after a refused JWT (see `asUser`) is safe: publishing the same budget twice is idempotent.
 */
export function publishBudgetAsUser(args: PublishArgs): Promise<PublishResult> {
  return asUser((c) => c.mutation(api.takeoffs.publishFromDesktop, args));
}

export type RemoveArgs = FunctionArgs<typeof api.takeoffs.removeFromDesktop>;
export type RemoveResult = FunctionReturnType<typeof api.takeoffs.removeFromDesktop>;

/**
 * `takeoffs.removeFromDesktop`: deletes the approved budget of `externalId` from the app, with
 * its lines. A retry after a refused JWT (see `asUser`) that finds the budget already gone comes
 * back as a `BUDGET_NOT_FOUND` ConvexError, which the flow treats as done.
 */
export function removeBudgetAsUser(args: RemoveArgs): Promise<RemoveResult> {
  return asUser((c) => c.mutation(api.takeoffs.removeFromDesktop, args));
}

// ---------------------------------------------------------------------------
// Memory of the AI agent, shared by the company (takeoffAgentMemory.*)
// ---------------------------------------------------------------------------

export type AgentMemoryRows = FunctionReturnType<typeof api.takeoffAgentMemory.list>;
export type AgentMemoryAddArgs = FunctionArgs<typeof api.takeoffAgentMemory.add>;
export type AgentMemoryAddResult = FunctionReturnType<typeof api.takeoffAgentMemory.add>;

/** Every entry of the company's memory, in use and proposed. */
export function fetchAgentMemoryAsUser(): Promise<AgentMemoryRows> {
  return asUser((c) => c.query(api.takeoffAgentMemory.list, {}));
}

/**
 * `takeoffAgentMemory.add`. A retry after a refused JWT (see `asUser`) is safe for notes and
 * terms (the same lesson is not stored twice); a symbol could be stored twice, which shows in
 * the list and is removed there.
 */
export function addAgentMemoryAsUser(args: AgentMemoryAddArgs): Promise<AgentMemoryAddResult> {
  return asUser((c) => c.mutation(api.takeoffAgentMemory.add, args));
}

export function approveAgentMemoryAsUser(id: string): Promise<null> {
  return asUser((c) =>
    c.mutation(api.takeoffAgentMemory.approve, { id: id as Id<"takeoffAgentMemory"> }),
  );
}

export function removeAgentMemoryAsUser(id: string): Promise<null> {
  return asUser((c) =>
    c.mutation(api.takeoffAgentMemory.remove, { id: id as Id<"takeoffAgentMemory"> }),
  );
}

// ---------------------------------------------------------------------------
// Built-in AI agent (takeoffAgent.*)
// ---------------------------------------------------------------------------

export type AgentStatus = FunctionReturnType<typeof api.takeoffAgent.getStatus>;
export type AgentRunStartResult = FunctionReturnType<typeof api.takeoffAgent.startRun>;
export type AgentReviewStatsInput = {
  pending: number;
  accepted: number;
  edited: number;
  rejected: number;
};

/** Company AI settings, user permission, and current-month budget meters. */
export function fetchAgentStatusAsUser(): Promise<AgentStatus> {
  return asUser((c) => c.query(api.takeoffAgent.getStatus, { now: Date.now() }));
}

export function startAgentRunAsUser(args: {
  takeoffName?: string;
  takeoffExternalId?: string;
  /** The pass (`takeoffAgentPass`) and phase this run belongs to, when the backend drives one. */
  passId?: string;
  passPhase?: TakeoffPassPhaseId;
  /** What the run is for, when it is neither the chat nor a phase (the lessons of a review). */
  purpose?: TakeoffAgentRunPurpose;
  /** The unit of the marking the run is for, by the name the app shows (a discipline). */
  passUnit?: string;
}): Promise<AgentRunStartResult> {
  return asUser((c) =>
    c.mutation(api.takeoffAgent.startRun, {
      takeoffName: args.takeoffName,
      takeoffExternalId: args.takeoffExternalId,
      ...(args.passId
        ? {
            passId: args.passId as Id<"takeoffAgentPasses">,
            passPhase: args.passPhase,
            ...(args.passUnit ? { passUnit: args.passUnit } : {}),
          }
        : {}),
      ...(args.purpose ? { purpose: args.purpose } : {}),
    }),
  );
}

// The agent's pass as the backend's workflow drives it (see lib/agent/pass/serverDriver.ts)

export type AgentPassView = FunctionReturnType<typeof api.takeoffAgentPass.get>;

export function startAgentPassAsUser(args: {
  takeoffName?: string;
  takeoffExternalId?: string;
  workspaceId?: string;
  /** Ask for the reading on the server; the backend only grants it with the setting on. */
  serverReading?: boolean;
}): Promise<{ passId: string }> {
  return asUser((c) =>
    c.mutation(api.takeoffAgentPass.startPass, {
      takeoffName: args.takeoffName,
      takeoffExternalId: args.takeoffExternalId,
      ...(args.workspaceId ? { workspaceId: args.workspaceId as Id<"takeoffWorkspaces"> } : {}),
      ...(args.serverReading ? { serverReading: true } : {}),
    }),
  );
}

export function getAgentPassAsUser(passId: string): Promise<AgentPassView> {
  return asUser((c) =>
    c.query(api.takeoffAgentPass.get, { passId: passId as Id<"takeoffAgentPasses"> }),
  );
}

/** The pass under way for this takeoff, to go on with it after the page was reloaded. */
export function activeAgentPassAsUser(takeoffExternalId: string): Promise<AgentPassView | null> {
  return asUser((c) => c.query(api.takeoffAgentPass.active, { takeoffExternalId }));
}

export function reportAgentPassStateAsUser(passId: string, state: TakeoffPassState): Promise<null> {
  return asUser((c) =>
    c.mutation(api.takeoffAgentPass.reportState, {
      passId: passId as Id<"takeoffAgentPasses">,
      state,
    }),
  );
}

export function reportAgentPassPhaseAsUser(
  passId: string,
  seq: number,
  report: TakeoffPassPhaseReport,
): Promise<null> {
  return asUser((c) =>
    c.mutation(api.takeoffAgentPass.reportPhase, {
      passId: passId as Id<"takeoffAgentPasses">,
      seq,
      status: report.status,
      unfinished: report.unfinished ?? false,
      tools: [...report.tools],
    }),
  );
}

export function approveAgentPassPlanAsUser(
  passId: string,
  plan?: TakeoffPassPlanSnapshot,
): Promise<null> {
  return asUser((c) =>
    c.mutation(api.takeoffAgentPass.approvePlan, {
      passId: passId as Id<"takeoffAgentPasses">,
      ...(plan ? { plan } : {}),
    }),
  );
}

/** The user sent the plan back with adjustments: the same pass goes back to planning. */
export function requestAgentPassPlanRevisionAsUser(
  passId: string,
  feedback: string,
): Promise<null> {
  return asUser((c) =>
    c.mutation(api.takeoffAgentPass.requestPlanRevision, {
      passId: passId as Id<"takeoffAgentPasses">,
      feedback,
    }),
  );
}

export function cancelAgentPassAsUser(passId: string): Promise<null> {
  return asUser((c) =>
    c.mutation(api.takeoffAgentPass.cancelPass, {
      passId: passId as Id<"takeoffAgentPasses">,
    }),
  );
}

// The reading phase of a pass run on the server (see lib/agent/pass/serverReading.ts)

type AgentReadingPageArgs = FunctionArgs<typeof api.takeoffAgentReading.registerPage>;

/** Upload URLs for the pictures of one page of a pass that waits for its pages. */
export function agentReadingUploadUrlsAsUser(passId: string, count: number): Promise<string[]> {
  return asUser((c) =>
    c.mutation(api.takeoffAgentReading.uploadUrls, {
      passId: passId as Id<"takeoffAgentPasses">,
      count,
    }),
  );
}

export function registerAgentReadingPageAsUser(
  page: Omit<AgentReadingPageArgs, "passId" | "tiles"> & {
    passId: string;
    tiles: (Omit<AgentReadingPageArgs["tiles"][number], "storageId"> & { storageId: string })[];
  },
): Promise<FunctionReturnType<typeof api.takeoffAgentReading.registerPage>> {
  return asUser((c) =>
    c.mutation(api.takeoffAgentReading.registerPage, {
      ...page,
      passId: page.passId as Id<"takeoffAgentPasses">,
      tiles: page.tiles.map((t) => ({ ...t, storageId: t.storageId as Id<"_storage"> })),
    }),
  );
}

/** Every page is registered: the pass's workflow reads them. */
export function reportAgentReadingPagesAsUser(passId: string): Promise<null> {
  return asUser((c) =>
    c.mutation(api.takeoffAgentReading.reportPages, {
      passId: passId as Id<"takeoffAgentPasses">,
    }),
  );
}

/** The pages will not be sent: the pass reads in the browser. */
export function skipAgentReadingAsUser(passId: string, reason: string): Promise<null> {
  return asUser((c) =>
    c.mutation(api.takeoffAgentReading.skip, {
      passId: passId as Id<"takeoffAgentPasses">,
      reason,
    }),
  );
}

export type AgentReadingResult = FunctionReturnType<typeof api.takeoffAgentReading.result>;

export function fetchAgentReadingResultAsUser(passId: string): Promise<AgentReadingResult> {
  return asUser((c) =>
    c.query(api.takeoffAgentReading.result, { passId: passId as Id<"takeoffAgentPasses"> }),
  );
}

export function finishAgentRunAsUser(args: {
  runId: string;
  status: "completed" | "aborted" | "error";
  errorMessage?: string;
}): Promise<null> {
  return asUser((c) =>
    c.mutation(api.takeoffAgent.finishRun, {
      runId: args.runId as Id<"takeoffAgentRuns">,
      status: args.status,
      errorMessage: args.errorMessage,
    }),
  );
}

export function reportAgentReviewStatsAsUser(args: {
  runId: string;
  reviewStats: AgentReviewStatsInput;
}): Promise<null> {
  return asUser((c) =>
    c.mutation(api.takeoffAgent.reportReviewStats, {
      runId: args.runId as Id<"takeoffAgentRuns">,
      ...args.reviewStats,
    }),
  );
}

// ---------------------------------------------------------------------------
// Cloud takeoff workspaces for the web app (`takeoffWorkspaces.*`)
// ---------------------------------------------------------------------------

export type WorkspaceSummary = FunctionReturnType<typeof api.takeoffWorkspaces.list>[number];
export type WorkspaceDetail = FunctionReturnType<typeof api.takeoffWorkspaces.get>;
export type WorkspaceCreateArgs = FunctionArgs<typeof api.takeoffWorkspaces.create>;
export type WorkspaceSaveArgs = FunctionArgs<typeof api.takeoffWorkspaces.save>;
export type WorkspaceRegisterPdfArgs = FunctionArgs<typeof api.takeoffWorkspaces.registerPdf>;

export function listWorkspacesAsUser(includeArchived = false): Promise<WorkspaceSummary[]> {
  return asUser((c) => c.query(api.takeoffWorkspaces.list, { includeArchived }));
}

export function getWorkspaceAsUser(id: string): Promise<WorkspaceDetail> {
  return asUser((c) => c.query(api.takeoffWorkspaces.get, { id: id as Id<"takeoffWorkspaces"> }));
}

export function createWorkspaceAsUser(
  args: WorkspaceCreateArgs,
): Promise<{ id: Id<"takeoffWorkspaces">; revision: number }> {
  return asUser((c) => c.mutation(api.takeoffWorkspaces.create, args));
}

export function generateWorkspaceUploadUrlAsUser(): Promise<string> {
  return asUser((c) => c.mutation(api.takeoffWorkspaces.generateUploadUrl, {}));
}

export function registerWorkspacePdfAsUser(args: {
  workspaceId: string;
  storageId: string;
  fileName: string;
  contentType?: string;
}): Promise<{
  storageId: Id<"_storage">;
  fileName: string;
  sizeBytes: number;
  url: string | null;
}> {
  return asUser((c) =>
    c.mutation(api.takeoffWorkspaces.registerPdf, {
      workspaceId: args.workspaceId as Id<"takeoffWorkspaces">,
      storageId: args.storageId as Id<"_storage">,
      fileName: args.fileName,
      contentType: args.contentType,
    }),
  );
}

export function getWorkspaceFileUrlAsUser(
  workspaceId: string,
  storageId: string,
): Promise<string | null> {
  return asUser((c) =>
    c.query(api.takeoffWorkspaces.getFileUrl, {
      workspaceId: workspaceId as Id<"takeoffWorkspaces">,
      storageId: storageId as Id<"_storage">,
    }),
  );
}

export function saveWorkspaceAsUser(args: {
  id: string;
  projectStorageId: string;
  expectedRevision?: number;
  name: string;
  client: string;
  site: string;
  proposalNumber: string;
  estimator: string;
  system: string;
  externalId: string;
  drawingCount: number;
  itemCount: number;
}): Promise<{ revision: number; updatedAt: number }> {
  return asUser((c) =>
    c.mutation(api.takeoffWorkspaces.save, {
      ...args,
      id: args.id as Id<"takeoffWorkspaces">,
      projectStorageId: args.projectStorageId as Id<"_storage">,
    }),
  );
}

export function setWorkspaceArchivedAsUser(id: string, archived: boolean): Promise<null> {
  return asUser((c) =>
    c.mutation(api.takeoffWorkspaces.setArchived, {
      id: id as Id<"takeoffWorkspaces">,
      archived,
    }),
  );
}

export function deleteWorkspaceAsUser(id: string): Promise<null> {
  return asUser((c) =>
    c.mutation(api.takeoffWorkspaces.remove, { id: id as Id<"takeoffWorkspaces"> }),
  );
}

/** The reason the backend gave for refusing a call (`ConvexError` data), else the error's own. */
export function refusalMessage(e: unknown): string {
  if (e instanceof ConvexError) {
    const data = e.data as { code?: unknown; message?: unknown } | string;
    if (typeof data === "string") return data;
    if (typeof data?.message === "string") return data.message;
    return String(data?.code ?? "recusado");
  }
  return errorMessage(e, String(e));
}

/** The backend refused the call because the account may not make it (not what was sent). */
export function isForbiddenRefusal(e: unknown): boolean {
  if (!(e instanceof ConvexError)) return false;
  const data = e.data as { code?: unknown } | string;
  return typeof data !== "string" && data?.code === "FORBIDDEN";
}
